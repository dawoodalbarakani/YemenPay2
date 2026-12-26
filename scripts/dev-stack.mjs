import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const ROOT = process.cwd();
const API_PORT = process.env.API_PORT || "4000";
const API_HOST = process.env.API_HOST || "127.0.0.1";
const ADMIN_PORT = process.env.ADMIN_PORT || "3001";
const ADMIN_HOST = process.env.ADMIN_HOST || "127.0.0.1";
const WEB_PORT = process.env.WEB_PORT || "3000";
const WEB_HOST = process.env.WEB_HOST || "0.0.0.0";

const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;
const ADMIN_ORIGIN = `http://127.0.0.1:${ADMIN_PORT}`;

const NEXT_BIN = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");

function runBuild(workspace) {
  console.log(`[stack] Building ${workspace}...`);
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(
    npmCmd,
    ["run", "build", `--workspace=${workspace}`],
    {
      cwd: ROOT,
      stdio: "inherit",
      shell: false,
      env: {
        ...process.env,
        NODE_ENV: "production",
        INTERNAL_API_ORIGIN: API_ORIGIN,
        INTERNAL_ADMIN_ORIGIN: ADMIN_ORIGIN,
      },
    },
  );
  if (result.status !== 0) {
    console.error(
      `[stack] Build failed for ${workspace} (exit ${result.status ?? "unknown"})`,
    );
    process.exit(result.status ?? 1);
  }
}

function ensureBuilt(artifactRelPath, workspace) {
  const fullPath = path.join(ROOT, artifactRelPath);
  if (!existsSync(fullPath)) {
    runBuild(workspace);
  }
}

async function waitForUrl(url, label, timeoutMs = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status >= 200 && res.status < 500) {
        console.log(`[stack] ${label} ready (${res.status}) at ${url}`);
        return;
      }
    } catch {
      // keep polling
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  console.warn(`[stack] Timed out waiting for ${label} at ${url}; continuing.`);
}

const children = [];
let shuttingDown = false;

function stopAll(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) {
      child.kill("SIGTERM");
    }
  }
  setTimeout(() => {
    for (const child of children) {
      if (child.exitCode === null && !child.killed) {
        child.kill("SIGKILL");
      }
    }
    process.exit(exitCode);
  }, 3000).unref();
}

function startProcess(name, cmd, args, options = {}) {
  console.log(`[stack] Starting ${name}: ${cmd} ${args.join(" ")}`);
  const child = spawn(cmd, args, {
    cwd: options.cwd || ROOT,
    stdio: "inherit",
    shell: false,
    env: {
      ...process.env,
      ...options.env,
    },
  });

  child.on("exit", (code, signal) => {
    if (!shuttingDown) {
      console.error(
        `[stack] ${name} exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "null"})`,
      );
      stopAll(code ?? 1);
    }
  });

  children.push(child);
  return child;
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

async function main() {
  if (!existsSync(NEXT_BIN)) {
    console.error(`[stack] Next.js binary not found at ${NEXT_BIN}`);
    process.exit(1);
  }

  ensureBuilt("packages/contracts/dist/index.js", "packages/contracts");
  ensureBuilt("apps/api/dist/main.js", "apps/api");
  ensureBuilt("apps/admin/.next/BUILD_ID", "apps/admin");
  ensureBuilt("apps/web/.next/BUILD_ID", "apps/web");

  startProcess(
    "api",
    process.execPath,
    [path.join(ROOT, "apps", "api", "dist", "main.js")],
    {
      cwd: ROOT,
      env: {
        API_PORT,
        API_HOST,
      },
    },
  );

  await waitForUrl(`${API_ORIGIN}/api/v1/health`, "API backend");

  startProcess(
    "admin",
    process.execPath,
    [NEXT_BIN, "start", "-p", ADMIN_PORT, "-H", ADMIN_HOST],
    {
      cwd: path.join(ROOT, "apps", "admin"),
      env: {
        NODE_ENV: "production",
        INTERNAL_API_ORIGIN: API_ORIGIN,
      },
    },
  );

  await waitForUrl(`${ADMIN_ORIGIN}/admin`, "Super Admin app");

  startProcess(
    "web",
    process.execPath,
    [NEXT_BIN, "start", "-p", WEB_PORT, "-H", WEB_HOST],
    {
      cwd: path.join(ROOT, "apps", "web"),
      env: {
        NODE_ENV: "production",
        INTERNAL_API_ORIGIN: API_ORIGIN,
        INTERNAL_ADMIN_ORIGIN: ADMIN_ORIGIN,
      },
    },
  );

  await waitForUrl(`http://127.0.0.1:${WEB_PORT}/`, "Client Web app");
  console.log(
    `[stack] YemenPay dev stack running: client=${WEB_HOST}:${WEB_PORT} admin=/admin (${ADMIN_ORIGIN}) api=/api/v1 (${API_ORIGIN})`,
  );
}

main().catch((err) => {
  console.error("[stack] Fatal startup error:", err);
  stopAll(1);
});
