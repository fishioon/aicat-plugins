#!/usr/bin/env bun
import { createInterface } from "node:readline";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

// Spawn the optional dependency directly so cancellation reaches the CLI
// even when the wrapper's postinstall script has been disabled.
function executable() {
  const root = dirname(
    Bun.resolveSync("@anthropic-ai/claude-code/package.json", import.meta.dir),
  );
  const wrapper = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const platform = process.platform + "-" + process.arch;
  const musl =
    process.platform === "linux" &&
    !process.report.getReport().header.glibcVersionRuntime;
  const name = wrapper.name + "-" + platform + (musl ? "-musl" : "");
  if (wrapper.optionalDependencies?.[name] !== wrapper.version)
    throw Error("Unsupported Claude Code platform");
  const manifest = Bun.resolveSync(name + "/package.json", root);
  const pkg = JSON.parse(readFileSync(manifest, "utf8"));
  if (pkg.name !== name || pkg.version !== wrapper.version)
    throw Error("Claude Code version mismatch");
  return join(
    dirname(manifest),
    process.platform === "win32" ? "claude.exe" : "claude",
  );
}

const {
  HOME,
  AICAT_MODEL: model,
  AICAT_MODEL_BASE_URL: base,
  AICAT_MODEL_API: api,
} = process.env;
const validID = (id) =>
  typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
const send = (data) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...data }) + "\n");
let session, child, cli;
let cancelled = false;
function cancel() {
  if (!child) return;
  cancelled = true;
  child.kill();
}

function begin(params, resume) {
  if (!cli || session || !HOME || !model || !base || api !== "anthropic")
    throw Error();
  const server = params.mcpServers.find(
    (s) => s.name === "aicat" && s.type === "http",
  );
  const headers = Object.fromEntries(
    server.headers.map(({ name, value }) => [name, value]),
  );
  if (!headers.Authorization?.startsWith("Bearer ") || !headers["X-Aicat-Room"])
    throw Error();
  const id = resume ? params.sessionId : crypto.randomUUID();
  if (!validID(id)) throw Error();
  const home = join(HOME, id, "home");
  const cwd = join(HOME, id, "room");
  for (const dir of [cwd, join(home, "tmp")])
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  session = {
    id,
    home,
    cwd,
    mcp: { mcpServers: { aicat: { type: "http", url: server.url, headers } } },
  };
  return {
    sessionId: id,
    models: {
      currentModelId: model,
      availableModels: [{ modelId: model, name: model }],
    },
  };
}

async function prompt(params) {
  if (child || !session || params.sessionId !== session.id) throw Error();
  const { home, cwd, mcp } = session;
  const text = params.prompt
    .map((part) => {
      if (part.type !== "text") throw Error();
      return part.text;
    })
    .join("\n");
  const resume = join(home, "resume");
  const file = join(home, "mcp.json");
  const args = [
    "--bare",
    "--model",
    model,
    "--strict-mcp-config",
    "--mcp-config",
    file,
    "--tools",
    "",
    "--allowedTools",
    "mcp__aicat",
    "--permission-mode",
    "dontAsk",
    "--output-format",
    "json",
    "-p",
  ];
  if (existsSync(resume)) {
    const previous = readFileSync(resume, "utf8");
    if (!validID(previous)) throw Error();
    args.push("--resume", previous);
  }
  const env = {
    HOME: home,
    TMPDIR: join(home, "tmp"),
    PATH: process.env.PATH,
    LANG: "en_US.UTF-8",
    ANTHROPIC_BASE_URL: base.replace(/\/v1\/?$/, ""),
    ANTHROPIC_AUTH_TOKEN: "aicat",
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    ENABLE_CLAUDEAI_MCP_SERVERS: "0",
  };
  if (process.platform === "win32") {
    Object.assign(env, {
      USERPROFILE: home,
      TEMP: env.TMPDIR,
      TMP: env.TMPDIR,
      APPDATA: join(home, "AppData/Roaming"),
      LOCALAPPDATA: join(home, "AppData/Local"),
    });
    for (const k of ["SystemRoot", "SystemDrive", "WINDIR", "PATHEXT"])
      env[k] = process.env[k];
  }
  try {
    writeFileSync(file, JSON.stringify(mcp), { mode: 0o600 });
    cancelled = false;
    child = Bun.spawn([cli, ...args], {
      env,
      cwd,
      stdin: new Blob([text]),
      stdout: "pipe",
      stderr: "ignore",
    });
    const output = await new Response(child.stdout).text();
    const code = await child.exited;
    if (cancelled) return { stopReason: "cancelled" };
    const result = JSON.parse(output);
    if (
      code !== 0 ||
      result?.subtype !== "success" ||
      result.is_error ||
      !validID(result.session_id)
    )
      throw Error();
    writeFileSync(resume + ".new", result.session_id, { mode: 0o600 });
    renameSync(resume + ".new", resume);
    return { stopReason: "end_turn" };
  } finally {
    child?.kill();
    child = undefined;
    rmSync(file, { force: true });
  }
}

async function dispatch({ method, params, id }) {
  try {
    let result;
    switch (method) {
      case "initialize":
        cli = executable();
        result = {
          protocolVersion: 1,
          agentCapabilities: {
            mcpCapabilities: { http: true },
            sessionCapabilities: { resume: {} },
          },
        };
        break;
      case "session/new":
      case "session/resume":
        result = begin(params, method === "session/resume");
        break;
      case "session/prompt":
        result = await prompt(params);
        break;
      case "session/cancel":
        if (params.sessionId === session?.id) cancel();
        return;
      default:
        if (id != null)
          send({ id, error: { code: -32601, message: "Unknown method" } });
        return;
    }
    if (id != null) send({ id, result });
  } catch {
    if (id != null)
      send({
        id,
        error: { code: -32000, message: "Claude Code command failed" },
      });
  }
}
if (process.argv[2] === "--version") {
  const check = Bun.spawnSync([executable(), "--version"], {
    env: { ...process.env, DISABLE_AUTOUPDATER: "1" },
    stdout: "inherit",
    stderr: "inherit",
    timeout: 15000,
  });
  process.exit(check.exitCode ?? 1);
}

const input = createInterface({ input: process.stdin });
input.on("line", (line) => dispatch(JSON.parse(line)));
input.on("close", cancel);
process.on("SIGTERM", () => input.close());
