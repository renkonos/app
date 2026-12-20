/**
 * `renkonos uninstall`: undo what `renkonos init` set up on this machine.
 * Default keeps data (Postgres volume, ~/.renkonos); `--purge` removes it too.
 */
import { realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import * as p from "@clack/prompts";
import { exec } from "../exec.ts";
import {
  caddyAdminUp,
  renkonosHome,
  repoRoot,
  resolveCaddyfilePath,
} from "../lib.ts";
import {
  bunGlobalBin,
  hostsContainsHostname,
  removeCaddyBlock,
} from "./init-helpers.ts";
import { installCommand, type StackReport } from "./stack.ts";

export type UninstallOptions = {
  /** Also delete the Postgres container + volume and ~/.renkonos. */
  readonly purge?: boolean;
  /** Skip the purge confirmation. */
  readonly yes?: boolean;
};

const readText = (path: string): Promise<string> =>
  Bun.file(path)
    .text()
    .catch(() => "");

async function removeCaddySites(): Promise<void> {
  const path = resolveCaddyfilePath();
  const rest = removeCaddyBlock(await readText(path));
  if (rest === null) return;
  await Bun.write(path, rest);
  console.log(`removed the renkonos sites from ${path}`);
  if (await caddyAdminUp()) {
    await exec(
      ["caddy", "reload", "--config", path, "--adapter", "caddyfile"],
      {
        capture: true,
      },
    );
  }
}

/** `/etc/hosts` needs sudo, so only say which entries to remove. */
async function reportHostsEntries(): Promise<void> {
  const hosts = (process.env.RENKONOS_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  const content = await readText("/etc/hosts");
  const found = hosts.filter((h) => hostsContainsHostname(content, h));
  if (found.length > 0) {
    console.log(`remove ${found.join(", ")} from /etc/hosts (needs sudo)`);
  }
}

/** True when `bin` resolves into this checkout (not another one's link). */
const linksHere = (bin: string): boolean => {
  try {
    return realpathSync(bin).startsWith(repoRoot);
  } catch {
    return false;
  }
};

async function unlinkCli(): Promise<void> {
  const bin = resolve(
    bunGlobalBin(process.env.BUN_INSTALL, homedir()),
    "renkonos",
  );
  if (!linksHere(bin)) return;
  await exec(["bun", "unlink"], {
    cwd: resolve(repoRoot, "packages/cli"),
    capture: true,
  });
  rmSync(bin, { force: true });
  console.log(`unlinked the renkonos CLI (${bin})`);
}

async function confirmPurge(yes: boolean): Promise<boolean> {
  if (yes) return true;
  if (!process.stdin.isTTY) {
    console.error(
      "--purge deletes data; pass --yes to confirm without a prompt",
    );
    return false;
  }
  const answer = await p.confirm({
    message: `Delete the Postgres volume and ${renkonosHome()}? This cannot be undone.`,
    initialValue: false,
  });
  return answer === true;
}

async function purgeData(): Promise<StackReport> {
  const down = await exec(
    ["docker", "compose", "down", "--volumes", "--remove-orphans"],
    { cwd: repoRoot },
  );
  if (!down.ok) return { ok: false, error: "docker compose down failed" };
  rmSync(renkonosHome(), { recursive: true, force: true });
  console.log(`removed ${renkonosHome()}`);
  return { ok: true };
}

export async function uninstallCommand(
  opts: UninstallOptions,
): Promise<StackReport> {
  // Ask first, so a declined purge leaves everything as it was.
  if (opts.purge && !(await confirmPurge(opts.yes ?? false))) {
    return { ok: false, error: "purge not confirmed; nothing removed" };
  }
  const services = await installCommand({ action: "remove", services: [] });
  if (!services.ok) return services;
  await removeCaddySites();
  await reportHostsEntries();
  if (opts.purge) {
    const purged = await purgeData();
    if (!purged.ok) return purged;
  } else {
    console.log(
      `kept data: the Postgres volume and ${renkonosHome()} (renkonos uninstall --purge removes them)`,
    );
  }
  await unlinkCli();
  console.log(`the checkout stays at ${repoRoot}; delete it to finish`);
  return { ok: true };
}
