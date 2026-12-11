# RenkonOS Dagger Pipeline

Programmable CI/CD using Dagger (TypeScript SDK). Replaces hand-written Dockerfiles with type-safe, composable build logic.

## Quick Start

```bash
# Install Dagger
brew install dagger/tap/dagger

# Or on Linux:
curl -sSfL https://install.dagger.io | sudo sh

# Build dev image (full source + devDependencies)
dagger call -m ./dagger dev-image --source=. export-image --name="renkonos-app:dev"

# Build prod image (3-stage, minimal runtime)
dagger call -m ./dagger prod-image --source=. export-image --name="renkonos-app:prod"

# Build extraction sidecar
dagger call -m ./dagger sidecar-image --source=. --name=EXTRACTION export-image --name="renkonos-extraction-sidecar:latest"

# Build all sidecars
for sidecar in EXTRACTION RESOLUTION TTS STT; do
  dagger call -m ./dagger sidecar-image --source=. --name="$sidecar" export-image --name="renkonos-$sidecar:latest"
done
```

## Architecture

### Files

```
dagger/
├── dagger.json              # Dagger module config (version, SDK)
├── package.json             # TypeScript dependencies
├── tsconfig.json            # TypeScript compiler options
├── src/
│   ├── index.ts             # Main pipeline (devImage, prodImage, sidecarImage, runnerImage)
│   ├── sidecars.ts          # Sidecar build logic + config
│   ├── versions.ts          # Extract Bun/Python versions from project
│   ├── runner.ts            # GitHub Actions runner image
│   ├── workspaces.ts        # Workspace validation
│   └── tests.ts             # (Future) Build-time tests
└── README.md                # This file
```

### Pipeline Functions

#### `devImage(source: Directory): Container`

Full development image: shared Bun base + all source + devDependencies.

Used by:
- Tilt via `scripts/dagger-dev-build.sh`
- `just build-app` for local containerized development

**Build stages:**
1. Base: `oven/bun:<.bun-version>` + git, ca-certificates
2. Install deps: `bun install --frozen-lockfile`
3. Copy source

**Size:** ~3.5GB (includes Vite, tsc, drizzle-kit)

#### `prodImage(source: Directory, gitSha?: string): Container`

Production image: 3-stage build with aggressive toolchain pruning.

Used by:
- CI/CD: `dagger call ... export-image`
- Manual: `dagger call ... prod-image --source=.`

**Build stages:**
1. **deps stage** — `oven/bun:<.bun-version>` + install only lockfile + manifests (cached)
2. **builder stage** — Full source + deps + compile dashboard SSR bundle
3. **runtime stage** — `oven/bun:<.bun-version>-slim` + built apps + node_modules, minus build-only packages (esbuild, vite, typescript, etc.)

**Build-only pruning:**
```typescript
// Removed from node_modules/.bun:
const BUILD_ONLY_STORE_GLOBS = [
  "esbuild@*",      // 3 prebuilt Go binaries = 106 CVEs
  "@esbuild+*",
  "@esbuild-kit+*",
  "drizzle-kit@*",  // DB migration CLI
  "vite@*",         // Bundler
  "tsx@*",          // Runtime transpiler
  "typescript@*",   // Compiler
  "@typescript+*",
];
```

**Size:** ~1.8GB (48% smaller than dev)  
**Time:** ~2 min (cold), ~30s (cached)

#### `sidecarImage(source: Directory, name: SidecarName, hfToken?: Secret): Container`

One of 4 Python sidecar images: TTS, STT, Resolution, Extraction.

Type-safe enum prevents config typos:
```typescript
enum SidecarName {
  Tts = "tts-sidecar",
  Stt = "stt-sidecar",
  Resolution = "resolution-sidecar",
  Extraction = "extraction-sidecar",
}
```

**Config per sidecar (sidecars.ts):**

| Sidecar | Type | Builder Deps | Runtime Deps | Model | HF Token |
|---------|------|--------------|--------------|-------|----------|
| Extraction | minimal | build-essential | dumb-init | N/A | ✗ |
| Resolution | minimal | build-essential | dumb-init | N/A | ✗ |
| TTS | gated-model | build-essential | dumb-init | pocket-tts (gated) | ✓ |
| STT | compiled-model | build-essential, cmake | ffmpeg, dumb-init | whisper-cpp | ✗ |

**Build stages (per sidecar):**
1. **builder stage** — `python:3.12-slim` + uv + deps (pyproject.toml, uv.lock)
2. **runtime stage** — `python:3.12-slim` + .venv + app.py + (conditional) model bake + (conditional) HF token

**Gated model handling (TTS):**
```typescript
if (hfToken) {
  runtime = runtime
    .withSecretVariable("HF_TOKEN", hfToken)  // Never logged
    .withExec(substitute(config.bakeScript, config.buildArgs));
}
```

**Size:** ~1.1-1.2GB each (minimal overhead from base python:3.12-slim)

#### `runnerImage(source?: Directory, arch?: RunnerArch): Container`

GitHub Actions self-hosted runner image (bonus).

Used for:
- On-premises runners (for private repos)
- Cost optimization (vs GitHub-hosted runners)

**Archs:** X64 (default), ARM64

---

## Usage Patterns

### Local Development

```bash
# Watch local changes + rebuild dev image
dagger call -m ./dagger dev-image --source=. export-image --name="renkonos-app:dev"
docker run -it renkonos-app:dev /bin/bash
```

### CI/CD (GitHub Actions)

See `.github/workflows/build-with-dagger.yml`:

```yaml
- name: Build prod image
  run: |
    dagger call -m ./dagger prod-image \
      --source=. \
      --git-sha="${{ github.sha }}" \
      export-image --name="ghcr.io/myorg/renkonos-app:latest"
```

### Local builds (Dagger SoT)

Preferred wrappers — same scripts Tilt uses:

```bash
just build-app                          # → renkonos-app:latest
just build-sidecar tts                  # → renkonos-tts-sidecar:latest
./scripts/dagger-dev-build.sh           # EXPECTED_REF overrides tag
```

Daily dashboard loop without Tilt: `just dev-up` then `just dashboard`.

### With Tilt

Tilt `custom_build()` still calls the same scripts (sets `$EXPECTED_REF`):

```bash
# Tiltfile calls:
dagger call -m ./dagger dev-image --source=. export-image --name="$EXPECTED_REF"
dagger call -m ./dagger sidecar-image --source=. --name=TTS export-image --name="$EXPECTED_REF"
```

---

## Secrets

### Build-Time Secrets (Dagger)

Only applies to gated models (TTS sidecar's pocket-tts).

```bash
# With HF token (required for gated models):
export HF_TOKEN="hf_xxxxx"

dagger call -m ./dagger sidecar-image \
  --source=. \
  --name=TTS \
  --hf-token=env:HF_TOKEN \
  export-image --name="renkonos-tts-sidecar:latest"

# Without HF token (model bake skipped; downloads at runtime):
dagger call -m ./dagger sidecar-image \
  --source=. \
  --name=TTS \
  export-image --name="renkonos-tts-sidecar:latest"
```

**Secret handling in Dagger:**
- Passed via `--hf-token=env:HF_TOKEN` (never embedded in image)
- Mounted as tmpfs file during build (not ENV var)
- Never logged to stdout/stderr
- Burned after build step

### Runtime Secrets (Not Dagger)

Runtime secrets (postgres password, API keys) are managed separately:
- `.env.prod` file in systemd service (mode 600, owner-only read)
- Passed to containers via `EnvironmentFile=` (not baked into image)

See `docs/PROD_DEPLOYMENT.md` § 6.2 for details.

---

## Performance

### Build Time

| Scenario | Time | Notes |
|----------|------|-------|
| **Cold build** (fresh dependencies) | ~2-3 min | Bun downloads packages, builds dashboard |
| **Warm build** (unchanged lockfile) | ~30-60s | Bun reuses cache, skips unchanged packages |
| **Layer cache hit** (unchanged source) | ~1-2s | Dagger skips all stages; exports cached image |

### Image Size

| Image | Size | Includes |
|-------|------|----------|
| dev | ~3.5GB | Full source, devDependencies, Vite, tsc, drizzle-kit |
| prod | ~1.8GB | Source, production deps, built dashboard, NO build tools |
| extraction-sidecar | ~1.1GB | Python 3.12, GLiNER, GLiREL |
| resolution-sidecar | ~1.1GB | Python 3.12, Splink, DuckDB |
| tts-sidecar | ~1.2GB | Python 3.12, pocket-tts (gated model, HF) |
| stt-sidecar | ~1.3GB | Python 3.12, whisper.cpp, ffmpeg |

---

## Advanced: Customization

### Add Build-Time Checks

```typescript
// dagger/src/tests.ts
@func()
async checkImage(source: Directory): Promise<string> {
  const image = await this.prodImage(source);
  
  // Run Trivy vulnerability scan
  return await dag
    .container()
    .from("aquasec/trivy:latest")
    .withExec(["image", "--severity", "HIGH,CRITICAL", image.id()])
    .stdout();
}

// Usage:
// dagger call -m ./dagger check-image --source=.
```

### Export SLSA Provenance

```typescript
// dagger/src/provenance.ts
@func()
async provenance(source: Directory): Promise<string> {
  // Export build DAG as JSON for supply chain security
}

// Usage:
// dagger call -m ./dagger provenance --source=. > provenance.json
```

### Extend for Custom Sidecars

To add a new sidecar (e.g., reranker-sidecar):

1. Add to `SidecarName` enum in `sidecars.ts`:
   ```typescript
   enum SidecarName {
     // ...
     Reranker = "reranker-sidecar",
   }
   ```

2. Add config in `SIDECAR_CONFIG`:
   ```typescript
   "reranker-sidecar": {
     kind: "minimal",
     runtimeEnv: { HF_HOME: "/data" },
   },
   ```

3. Build:
   ```bash
   dagger call -m ./dagger sidecar-image --source=. --name=RERANKER export-image --name="renkonos-reranker-sidecar:latest"
   ```

---

## Troubleshooting

### "cannot find module: @dagger.io/dagger"

Install dependencies:
```bash
cd dagger
bun install
dagger run -m ./dagger dev-image --source=.. export-image --name="test"
```

### Dagger doesn't see source changes

Specify `--source=.` explicitly:
```bash
dagger call -m ./dagger dev-image --source=/full/path/to/renkonos export-image --name="test"
```

### HF token not working (TTS sidecar)

Ensure token is valid and has access to gated model:
```bash
export HF_TOKEN="hf_xxxxx"
dagger call -m ./dagger sidecar-image --source=. --name=TTS --hf-token=env:HF_TOKEN export-image --name="test"

# If still fails, check HF token:
curl -H "Authorization: Bearer $HF_TOKEN" https://huggingface.co/api/user
```

---

## References

- **Dagger Docs:** https://docs.dagger.io
- **TypeScript SDK:** https://docs.dagger.io/sdk/typescript
- **DAG Model:** https://docs.dagger.io/features
- **Secrets:** https://docs.dagger.io/features/secrets

---

## Related Files

- `docker-compose.yml` / `iac/docker-compose.prod*.yml` — runtime-only Compose definitions
- `scripts/dagger-dev-build.sh` — Tilt integration
- `scripts/dagger-sidecar-build.sh` — Tilt sidecar integration
- `.github/workflows/build-with-dagger.yml` — CI/CD
