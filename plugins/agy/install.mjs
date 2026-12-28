import { createHash } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import releases from "./releases.json" with { type: "json" };

const limit = 512 << 20;

export async function install(release, dir) {
  if (!release) throw Error("Unsupported Antigravity platform");
  const { url, version, sha512 } = release;
  if (
    !url.startsWith(
      "https://storage.googleapis.com/antigravity-public/antigravity-cli/",
    )
  )
    throw Error("Invalid Antigravity release URL");
  const res = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(8 * 60 * 1000),
  });
  const size = Number(res.headers.get("content-length"));
  if (res.status !== 200 || !size || size > limit)
    throw Error("Invalid Antigravity download (HTTP " + res.status + ")");
  const bytes = await res.bytes();
  if (
    bytes.length !== size ||
    createHash("sha512").update(bytes).digest("hex") !== sha512
  )
    throw Error("Antigravity download failed SHA-512 verification");

  const file = process.platform === "win32" ? "agy.exe" : "agy";
  let binary = bytes;
  if (url.endsWith(".tar.gz")) {
    const entry = (await new Bun.Archive(bytes).files(["antigravity"])).get(
      "antigravity",
    );
    if (!entry || !entry.size || entry.size > 1 << 30)
      throw Error("Missing Antigravity executable");
    binary = await entry.bytes();
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = join(dir, "pending-" + crypto.randomUUID() + "-" + file);
  try {
    writeFileSync(tmp, binary, { flag: "wx", mode: 0o700 });
    const result = Bun.spawnSync([tmp, "--version"], {
      env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: "1" },
      timeout: 15000,
    });
    if (result.exitCode !== 0 || result.stdout.toString().trim() !== version)
      throw Error("Antigravity executable version mismatch");
    renameSync(tmp, join(dir, file));
  } finally {
    rmSync(tmp, { force: true });
  }
}

if (import.meta.main)
  await install(
    releases[process.platform + "-" + process.arch],
    join(import.meta.dir, "vendor"),
  );
