// Starts two fake agents: one healthy on 4101, one down on 4102 (DB-022/023 testing).
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const server = join(here, "..", "test", "fake-agent", "server.mjs");
const procs = [
  spawn(process.execPath, [server, "--port", "4101", "--id", "riverside-main", "--name", "Riverside Main"], { stdio: "inherit" }),
  spawn(process.execPath, [server, "--port", "4102", "--id", "riverside-south", "--name", "Riverside South", "--down"], { stdio: "inherit" }),
];
const stop = () => {
  for (const p of procs) p.kill();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
