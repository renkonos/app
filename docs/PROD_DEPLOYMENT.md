# RenkonOS Production Deployment Guide
## Fedora + NVIDIA RTX 5090 32GB + 96GB DDR5 6000

### Hardware Profile
- **CPU:** 96 cores (assume 2×48, DDR5 6000 suggests Threadripper/EPYC)
- **RAM:** 96GB DDR5 6000
- **GPU:** NVIDIA RTX 5090 (32GB GDDR7)
- **Storage:** Multiple volumes recommended for data isolation

### Architecture Overview
```
┌─────────────────────────────────────────────────────────────┐
│ Fedora Desktop + systemd (OS)                               │
├──────────────────────────────────┬──────────────────────────┤
│ Docker Daemon (dockerd)          │ NVIDIA Container Runtime │
├─────────────────────────────────────────────────────────────┤
│                    RenkonOS Stack (compose)                 │
├────────────────────┬──────────────┬──────────────────────────┤
│ postgres:17        │ Ollama+GPU   │ TEI Reranker (CPU)      │
│ (24GB buffer)      │ (32GB VRAM)  │ GLiNER (CPU)            │
│ Web-extractor      │ Full offload │ Splink (CPU)            │
│ MCP Server         │              │ pocket-tts (CPU)         │
│ Dashboard          │              │ whisper.cpp (CPU)        │
│ Ingestion Worker   │              │                          │
└────────────────────┴──────────────┴──────────────────────────┘
```

---

## 1. System Preparation (One-time)

### 1.1 Install NVIDIA Driver + Container Runtime

```bash
# Add NVIDIA repo (Fedora)
sudo dnf install -y https://developer.download.nvidia.com/compute/cuda/repos/fedora38/x86_64/cuda-repo-fedora38-12.3.1_545.23.06-1.x86_64.rpm

# Install NVIDIA driver
sudo dnf install -y nvidia-driver-open kernel-devel

# Install NVIDIA Container Runtime
sudo dnf install -y nvidia-container-runtime nvidia-docker

# Verify
nvidia-smi
docker run --rm --runtime=nvidia nvidia/cuda:12.3.1-base-ubuntu22.04 nvidia-smi
```

### 1.2 Prepare Storage & Directories

Pick the filesystem with room for the model caches and a dump per day, and set
`RENKONOS_BACKUP_DIR` in `.env.prod` to match — the systemd units take the
backup location from there rather than a path baked into their `ExecStart`. On
the current GPU host that is `/mnt/nvme_storage`; substitute your own below.

```bash
DATA=/mnt/nvme_storage   # must match RENKONOS_BACKUP_DIR's parent in .env.prod

# Create dedicated volumes for data isolation
sudo mkdir -p "$DATA/renkonos-pg-wal"
sudo mkdir -p "$DATA/ollama-cache"
sudo mkdir -p "$DATA/renkonos-backups"
sudo mkdir -p /var/log/renkonos

# Mount with appropriate performance settings (if separate disks)
# For NVMe: no special mount options needed
# For spinning HDD: noatime,data=writeback for Postgres WAL

sudo chown -R $(id -u):$(id -g) "$DATA" /var/log/renkonos

# A dump holds the api_keys and auth tables — keep it off-limits to other
# users, group docker so the timers (User=renkonos Group=docker) can write.
sudo chgrp docker "$DATA/renkonos-backups" && sudo chmod 2770 "$DATA/renkonos-backups"
```

### 1.3 Create RenkonOS User & Service Directory

```bash
# Create user for service (no login)
sudo useradd -r -s /bin/false -d /opt/renkonos renkonos

# Create deployment directory
sudo mkdir -p /opt/renkonos
sudo chown renkonos:docker /opt/renkonos

# Add to docker group (alternative: use systemd with User=renkonos + group=docker)
sudo usermod -aG docker renkonos
```

### 1.4 Tune Linux Kernel for Databases + GPU

```bash
# Add to /etc/sysctl.d/99-renkonos.conf
cat << 'EOF' | sudo tee /etc/sysctl.d/99-renkonos.conf
# PostgreSQL + GPU workload tuning

# Memory: increase dirty page threshold (GPU pushes memory pressure)
vm.dirty_ratio = 25
vm.dirty_background_ratio = 5

# Kernel scheduler: prioritize container/GPU tasks
kernel.sched_migration_cost_ns = 5000000
kernel.sched_autogroup_enabled = 0

# File descriptors (many DB connections + web requests)
fs.file-max = 2097152
fs.nr_open = 2097152

# Network: larger buffers for bulk inference
net.core.rmem_max = 134217728
net.core.wmem_max = 134217728
net.ipv4.tcp_rmem = 4096 87380 134217728
net.ipv4.tcp_wmem = 4096 65536 134217728

# IOMMU (if using vt-d/AMD-Vi for passthrough GPU, usually not needed for direct bind)
iommu.passthrough=1

# Hugepages (optional, for large ML models)
vm.nr_hugepages = 1024
EOF

sudo sysctl -p /etc/sysctl.d/99-renkonos.conf
```

### 1.5 Docker Daemon Configuration

```bash
# Edit /etc/docker/daemon.json
cat << 'EOF' | sudo tee /etc/docker/daemon.json
{
  "runtimes": {
    "nvidia": {
      "path": "nvidia-container-runtime",
      "runtimeArgs": []
    }
  },
  "default-runtime": "runc",
  "storage-driver": "overlay2",
  "storage-opts": ["overlay2.override_kernel_check=true"],
  "live-restore": true,
  "max-concurrent-downloads": 8,
  "max-concurrent-uploads": 4,
  "insecure-registries": [],
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "100m",
    "max-file": "5",
    "labels": "service=renkonos"
  }
}
EOF

sudo systemctl restart docker
```

---

## 2. Deploy RenkonOS

### 2.1 Clone & Setup

```bash
cd /opt/renkonos

# Clone (or pull if already there)
sudo -u renkonos git clone https://github.com/renkonos/renkonos.git . || true

# Copy config template
sudo -u renkonos cp .env.prod.example .env.prod

# Edit with production credentials
sudo -u renkonos vi .env.prod
```

### 2.2 Build & Pre-warm

Builds go through the Dagger module in `dagger/` (see `scripts/prod-deploy.sh`),
not a raw `docker build` — install the `dagger` CLI first if it isn't already
on the host: `curl -fsSL https://dl.dagger.io/dagger/install.sh | BIN_DIR=/usr/local/bin sh`.

```bash
# Build production image (takes 2-5 min)
cd /opt/renkonos
sudo -u renkonos ./scripts/prod-deploy.sh build

# Build the Dagger-owned sidecar images once on a clean host, or after
# sidecar code/dependency changes. App-only deploys leave running sidecars
# untouched.
sudo -u renkonos ./scripts/prod-deploy.sh build-sidecars

# Pre-pull Ollama model (first run can be slow)
# This runs a one-off pull; model stays in renkonos-ollama volume
sudo -u renkonos docker compose -f iac/docker-compose.prod-gpu.yml run --rm ollama ollama pull mistral:7b-instruct

# Or with any model you prefer:
# sudo docker compose ... run --rm ollama ollama pull llama2:13b
```

### 2.3 Verify with Dry Run

```bash
# Check compose config
sudo -u renkonos docker compose -f iac/docker-compose.prod-gpu.yml config | less

# Bring up without systemd (manual check)
sudo -u renkonos docker compose -f iac/docker-compose.prod-gpu.yml up -d

# Verify all services
sudo -u renkonos docker compose -f iac/docker-compose.prod-gpu.yml ps

# Check logs
sudo -u renkonos docker compose -f iac/docker-compose.prod-gpu.yml logs

# Stop for systemd takeover
sudo -u renkonos docker compose -f iac/docker-compose.prod-gpu.yml down
```

### 2.4 Install systemd Services

```bash
# Copy systemd units
sudo cp iac/systemd/renkonos.service /etc/systemd/system/
sudo cp iac/systemd/renkonos-health.service iac/systemd/renkonos-health.timer /etc/systemd/system/
sudo cp iac/systemd/renkonos-backup.service iac/systemd/renkonos-backup.timer /etc/systemd/system/
sudo cp iac/systemd/renkonos-restore-check.service iac/systemd/renkonos-restore-check.timer /etc/systemd/system/
sudo cp iac/systemd/renkonos-prune.service iac/systemd/renkonos-prune.timer /etc/systemd/system/
sudo cp iac/systemd/renkonos-alert@.service /etc/systemd/system/

# Make executable
sudo chmod 644 /etc/systemd/system/renkonos*.service /etc/systemd/system/renkonos*.timer

# Reload systemd
sudo systemctl daemon-reload

# Enable on boot (renkonos-alert@ is a template, instantiated on demand by
# OnFailure= — it needs no enable of its own)
sudo systemctl enable renkonos.service renkonos-health.timer renkonos-backup.timer renkonos-restore-check.timer renkonos-prune.timer

# Start
sudo systemctl start renkonos.service

# Monitor startup
sudo journalctl -u renkonos -u renkonos-health -f
```

### 2.5 Verify Deployment

```bash
# Check service status
sudo systemctl status renkonos.service

# See logs
sudo journalctl -u renkonos -n 100

# Verify all containers running
docker ps

# Test endpoints
curl http://localhost:4860      # Dashboard
curl http://localhost:4861/mcp  # MCP Server
curl http://localhost:4862/health # Web Extractor
curl http://localhost:11434/api/tags # Ollama

# Check GPU utilization
nvidia-smi

# Check DB
docker compose -f /opt/renkonos/iac/docker-compose.prod-gpu.yml exec postgres psql -U postgres -d postgres -c "SELECT version();"
```

---

## 3. Ongoing Operations

### 3.1 Health Monitoring

The `renkonos-health.timer` runs the one-shot `renkonos-health.service` every minute; results go to journalctl. Monitor via:

```bash
# Watch health checks
sudo journalctl -u renkonos-health -f

# Prometheus metrics (optional, add to docker-compose):
# docker run -d -p 9090:9090 --name prometheus ...
```

### 3.2 Scheduled Backups

`renkonos-backup.timer` runs `renkonos-backup.service` nightly at 02:00 (±15m jitter), dumping to `RENKONOS_BACKUP_DIR` from `.env.prod` — no crontab needed:

```bash
sudo systemctl enable --now renkonos-backup.timer

# Verify backups
ls -lah "$RENKONOS_BACKUP_DIR"/
sudo journalctl -u renkonos-backup -f

# Or run one on demand
just prod-backup
```

`renkonos-restore-check.timer` runs `renkonos-restore-check.service` monthly: it restores the newest backup into a throwaway, unpublished container and asserts `artifacts`/`chunks` have rows and the `vector` extension is present, then tears the container and its volume down. A backup nobody has ever restored is a hope, not a backup.

```bash
sudo systemctl enable --now renkonos-restore-check.timer

# Or run one on demand
just prod-restore-check
```

### 3.3 Disk Reclaim & Disk-Space Alerting

`renkonos-prune.timer` runs `renkonos-prune.service` weekly (±30m jitter): prunes dangling images older than `RENKONOS_PRUNE_UNTIL_HOURS` (default 168h/1 week) — the previous `renkonos-app:prod` image is orphaned dangling on every `build` since the tag is re-pointed, not versioned. Never runs `docker system prune -a`: both prod compose files profile-gate services that are legitimately stopped, and `-a` would delete images those still need, forcing a multi-GB re-pull of the torch sidecars. The Dagger engine's own build-cache volume isn't covered by any `docker image prune`, so the same run also calls `dagger core engine local-cache prune --use-default-policy` (`--use-default-policy` honours the engine's configured GC policy; a bare prune ignores it). That step is non-fatal and is skipped when `dagger` isn't on PATH — a transient engine-startup failure shouldn't page weekly over a partial reclaim.

```bash
sudo systemctl enable --now renkonos-prune.timer

# Or run one on demand
just prod-prune
```

`renkonos-health.service` also checks free space on docker's data root and the backup directory before checking the compose table, paging (same `health` alert key) when usage crosses `RENKONOS_DISK_WARN_PCT` (default 85%) and clearing on recovery.

### 3.4 Self-Hosted CI Runner (optional)

`iac/systemd/renkonos-runner.service` + `scripts/runner.sh` run a containerised GitHub Actions runner that serves only the image-build jobs, so Dagger's layer cache survives between CI runs instead of rebuilding the torch sidecars from scratch every time. It is **not** part of the stack — nothing here depends on it, and CI stays on GitHub-hosted runners until the repo variable `RENKONOS_BUILD_RUNNER` is set. It does mount the docker socket, which makes it root-equivalent on this box; read `docs/SELF_HOSTED_RUNNER.md` before adopting it, and size `RENKONOS_RUNNER_MEMORY`/`RENKONOS_RUNNER_CPUS` to fit inside the headroom `renkonos.service` leaves. `renkonos-health.service` pages if the unit is enabled but the container isn't running.

### 3.5 Updates & Deployments

```bash
# Rebuild the image from the current checkout
/opt/renkonos/scripts/prod-deploy.sh build

# Restart the stack on the new image (downtime ~30s)
/opt/renkonos/scripts/prod-deploy.sh up

# Check deployment status
/opt/renkonos/scripts/prod-deploy.sh status
```

### 3.6 Local push-button deployment

From the development checkout, deploy `origin/main` to the dedicated host with
the local check gate and the host's own Dagger cache:

```bash
just prod-deploy-remote
```

The default host is `ai.local`; override it with
`RENKONOS_PROD_HOST=<ssh-host>`. A service can be scoped when only the
dashboard changed:

```bash
just prod-deploy-remote dashboard
```

The remote wrapper fast-forwards `/opt/renkonos` and invokes `bun cli deploy
--host-mode`, which retains the production Compose-file and post-deploy health
guards. It does not restart Postgres, Ollama, or the sidecars.

### 3.7 Emergency Rollback

```bash
# List available backups (RENKONOS_BACKUP_DIR comes from .env.prod)
set -a && . /opt/renkonos/.env.prod && set +a
ls -lt "$RENKONOS_BACKUP_DIR"/

# Restore a specific backup (custom-format dump from prod-deploy.sh backup)
docker compose -f iac/docker-compose.prod-gpu.yml --env-file .env.prod \
  exec -T postgres pg_restore -U postgres --clean --if-exists -d postgres \
  < "$RENKONOS_BACKUP_DIR/renkonos-20240115T143022Z.dump"

# Verify
curl http://localhost:4860
```

---

## 4. Performance Tuning

### 4.1 GPU Memory Management

Edit `.env.prod`:
```bash
# Keep models in VRAM longer (10 min idle before unload)
OLLAMA_KEEP_ALIVE=10m

# Or disable unload (uses all 32GB):
OLLAMA_KEEP_ALIVE=-1

# Recommended: 10m for multi-tenant, -1 for single-user
```

### 4.2 Database Tuning

Current `postgres` settings in `iac/docker-compose.prod.yml`:
- `shared_buffers=24GB` (25% of 96GB RAM)
- `effective_cache_size=72GB` (75% of total)
- `work_mem=96MB` (96GB / 1024 cores)
- `max_parallel_workers=16`

Adjust if:
- Slow queries: increase `work_mem` → `256MB`
- Memory pressure: reduce `shared_buffers` → `16GB`

### 4.3 CPU Pinning (Optional)

For deterministic performance, pin services to CPU cores:

```yaml
# In iac/docker-compose.prod.yml
services:
  ollama:
    cpuset: "0-15"  # Pins to cores 0-15
  
  extraction-sidecar:
    cpuset: "16-35" # Pins to cores 16-35
```

### 4.4 Extraction Sidecar Readiness and Memory

The GLiNER + GLiREL extraction sidecar peaks around 4 GB while loading its
models. The GPU Compose profile limits it to 8 GB and reserves 4 GB; retain
similar headroom when changing those limits or co-locating other CPU services.
An OOM during model load exits with code 137 and causes ingestion to fall back
to the slower LLM extractor.

`/health` is a liveness check and can return 200 before model loading starts.
Use `/ready` for deployment verification and warm-up:

```bash
curl -f http://localhost:8086/ready
```

The first readiness request loads both models; subsequent extraction requests
should be measured only after it succeeds. Inside Compose, the application URL
is `http://extraction-sidecar:80`; `localhost:8086` is the host-published URL.

### 4.5 GPU Utilization Monitoring

```bash
# Real-time GPU memory + utilization
nvidia-smi dmon -s puco

# From Ollama logs
docker compose -f iac/docker-compose.prod-gpu.yml logs ollama | grep -i "gpu\|memory"
```

---

## 5. Scaling Considerations

### Single-Host Ceiling
- **Concurrent users:** ~100 (bound by dashboard + inference latency)
- **Ingestion throughput:** ~10k docs/hour (limited by extraction sidecar + GPU inference)
- **QPS:** ~50 search queries/sec

### When to Scale
- Multi-node: Use Kubernetes (helm chart recommended)
- High availability: Docker Swarm or K8s with replicas + load balancer
- Dedicated GPU: Move Ollama to separate machine

### Helm Chart (Future)
```bash
# Quick K8s deployment (when ready)
helm repo add renkonos https://charts.renkonos.io
helm install renkonos renkonos/renkonos \
  --set ingress.enabled=true \
  --set gpu.enabled=true \
  --set postgres.persistence.size=100Gi
```

---

## 6. Security Hardening

### 6.1 Firewall

```bash
# Allow only necessary ports
sudo firewall-cmd --permanent --add-port=4860/tcp # Dashboard (restrict by IP if possible)
sudo firewall-cmd --permanent --add-port=4861/tcp # MCP
sudo firewall-cmd --permanent --add-port=4862/tcp # Web Extractor
sudo firewall-cmd --permanent --add-port=22/tcp   # SSH

# Restrict to specific subnet
sudo firewall-cmd --permanent --add-rich-rule='rule family="ipv4" source address="10.0.0.0/8" port protocol="tcp" port="4860" accept'

sudo firewall-cmd --reload
```

### 6.2 Secrets Management

```bash
# Never commit .env.prod to git
echo ".env.prod" >> .gitignore

# Use HashiCorp Vault or 1Password for secrets
# Example: 1Password CLI
eval $(op signin)
op run -- systemctl restart renkonos

# Or use Docker Secrets (Swarm mode)
```

### 6.3 TLS/SSL

```bash
# Add to iac/docker-compose.prod.yml for dashboard:
services:
  dashboard:
    environment:
      HTTPS_CERT: /run/secrets/cert.pem
      HTTPS_KEY: /run/secrets/key.pem
    # Use Let's Encrypt + certbot for auto-renewal
```

### 6.4 API Rate Limiting

```bash
# Consider Nginx reverse proxy for dashboard (limit by IP)
# docker run -d -p 80:80 -p 443:443 -v /etc/nginx/conf.d:/etc/nginx/conf.d nginx
```

---

## 7. Troubleshooting

### Service Won't Start
```bash
# Check systemd logs
journalctl -u renkonos -n 50

# Manual startup
sudo -u renkonos docker compose -f iac/docker-compose.prod-gpu.yml up

# Check .env.prod variables
cat /opt/renkonos/.env.prod
```

### GPU Not Being Used
```bash
# Verify runtime is available
docker run --rm --runtime=nvidia nvidia/cuda:12.3.1-base-ubuntu22.04 nvidia-smi

# Check Ollama is using GPU
docker compose logs ollama | grep -i "gpu\|cuda"

# Manually test
docker compose ... run --rm --runtime=nvidia ollama ollama run mistral
```

### Database Corruption (PostgreSQL)
```bash
# Stop services
sudo systemctl stop renkonos

# Rebuild DB from backup (see "Emergency Rollback" above for pg_restore)

# Or full rebuild
docker compose ... exec postgres psql -U postgres -d postgres -c "REINDEX DATABASE postgres;"
```

### Slow Inference
```bash
# Check GPU memory
nvidia-smi

# Check model is loaded
curl http://localhost:11434/api/tags

# Pre-warm with a request
curl -X POST http://localhost:11434/api/generate -d '{"model":"mistral:7b-instruct","prompt":"test"}'

# Increase OLLAMA_KEEP_ALIVE
```

---

## 8. Monitoring & Alerting (Optional)

### Failure Alerting (webhook)

`renkonos.service`, `renkonos-health.service`, `renkonos-backup.service`, and `renkonos-restore-check.service` all page on failure via `scripts/notify.sh`. To enable it, set in `.env.prod`:

```bash
RENKONOS_ALERT_WEBHOOK=https://ntfy.sh/your-topic-here
RENKONOS_ALERT_REPEAT_SEC=1800  # re-page every 30min while still broken (default)
```

Any endpoint that accepts a plain POST body works — ntfy is just the zero-setup default. Unset, `notify.sh` logs to stderr and exits 0; nothing pages, nothing breaks.

`iac/systemd/renkonos-alert@.service` is a template unit (the `@`) instantiated on demand by each service's `OnFailure=renkonos-alert@%n.service` — it needs no `systemctl enable` of its own.

### Prometheus + Grafana

```bash
# Add to iac/docker-compose.prod.yml
prometheus:
  image: prom/prometheus:latest
  ports:
    - "9090:9090"
  volumes:
    - ./monitoring/prometheus.yml:/etc/prometheus/prometheus.yml
    - renkonos-prometheus:/prometheus

grafana:
  image: grafana/grafana:latest
  ports:
    - "3000:3000"
  environment:
    GF_SECURITY_ADMIN_PASSWORD: ${GRAFANA_PASSWORD}
  volumes:
    - renkonos-grafana:/var/lib/grafana
```

### Node Exporter (System Metrics)

```bash
sudo dnf install -y node_exporter
sudo systemctl enable --now node_exporter
# Scrape from :9100/metrics in Prometheus
```

---

## 9. Quick Reference

| Task | Command |
|------|---------|
| Start | `sudo systemctl start renkonos` |
| Stop | `sudo systemctl stop renkonos` |
| Restart | `sudo systemctl restart renkonos` |
| Logs | `sudo journalctl -u renkonos -f` |
| Status | `sudo systemctl status renkonos` |
| Health Check | `/opt/renkonos/scripts/health-check.sh` |
| Deploy | `/opt/renkonos/scripts/prod-deploy.sh build && /opt/renkonos/scripts/prod-deploy.sh up` |
| Backup | `just prod-backup` |
| Restore drill | `just prod-restore-check` |
| Prune disk | `just prod-prune` |
| Rollback | `pg_restore` a dump (see Emergency Rollback) |
| GPU Stats | `nvidia-smi dmon -s puco` |
| Container Logs | `docker compose -f /opt/renkonos/iac/docker-compose.prod-gpu.yml logs <svc>` |

---

## Support & Further Reading

- RenkonOS Issues: https://github.com/renkonos/renkonos/issues
- Docker Compose: https://docs.docker.com/compose/
- NVIDIA Container Runtime: https://github.com/NVIDIA/nvidia-container-runtime
- PostgreSQL Tuning: https://wiki.postgresql.org/wiki/Performance_Optimization
- Ollama: https://github.com/ollama/ollama
