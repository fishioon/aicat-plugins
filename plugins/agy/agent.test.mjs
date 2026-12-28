import { test, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";

test("official ACP advertises login, Room tools and session resumption", async () => {
  const home = mkdtempSync(join(tmpdir(), "agy-acp-"));
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-install",
      "--no-env-file",
      join(import.meta.dir, "agent.mjs"),
    ],
    {
      cwd: home,
      env: {
        HOME: home,
        USERPROFILE: home,
        APPDATA: home,
        LOCALAPPDATA: home,
        TEMP: home,
        TMPDIR: home,
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  const timer = setTimeout(() => child.kill(), 15000);
  try {
    const lines = createInterface({ input: Readable.fromWeb(child.stdout) });
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: 1, clientCapabilities: {} },
      }) + "\n",
    );
    child.stdin.flush();
    let info;
    for await (const line of lines) {
      const reply = JSON.parse(line);
      if (reply.id !== 1) continue;
      info = reply.result;
      break;
    }
    expect(info?.protocolVersion).toBe(1);
    expect(info.authMethods.some((m) => m.id === "oauth-personal")).toBe(true);
    expect(info.agentCapabilities.mcpCapabilities.http).toBe(true);
    expect(info.agentCapabilities.sessionCapabilities.resume).toBeDefined();
  } finally {
    child.stdin.end();
    await child.exited;
    clearTimeout(timer);
    rmSync(home, { recursive: true, force: true });
  }
}, 20000);
