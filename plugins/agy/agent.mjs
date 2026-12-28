#!/usr/bin/env bun
import { join } from "node:path";

const windows = process.platform === "win32";
const cli = join(import.meta.dir, "vendor", windows ? "agy.exe" : "agy");
const argv = [cli, "acp", "--process-per-session"];
const env = { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: "1" };

// Leave ACP, login, model selection and session state to the official CLI.
if (!windows) process.execve(cli, argv, env);
const child = Bun.spawn(argv, {
  env,
  stdio: ["inherit", "inherit", "inherit"],
});
process.exitCode = await child.exited;
