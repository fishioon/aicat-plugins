import { test, expect } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { install } from "./install.mjs";
import releases from "./releases.json" with { type: "json" };

test("invalid downloads cannot create an executable", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agy-install-"));
  const original = globalThis.fetch;
  const release = releases["darwin-arm64"];
  try {
    await expect(install(undefined, dir)).rejects.toThrow("Unsupported");
    await expect(
      install({ ...release, url: "https://example.org/file" }, dir),
    ).rejects.toThrow("URL");
    globalThis.fetch = async () =>
      new Response("invalid", { headers: { "content-length": "7" } });
    await expect(install(release, dir)).rejects.toThrow("SHA-512");
    expect(readdirSync(dir)).toEqual([]);
  } finally {
    globalThis.fetch = original;
    rmSync(dir, { recursive: true });
  }
});
