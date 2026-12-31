import { spawn } from "node:child_process";
import { resolve } from "node:path";

const game = spawn(resolve(process.argv[2]), { stdio: ["ignore", "pipe", "inherit"] });
let stopping = false;
let ready;

const deadline = setTimeout(() => {
  console.error("No terminal output within 30 seconds");
  process.exitCode = 1;
  stopping = game.kill("SIGKILL");
}, 30_000);

game.stdout.once("data", () => {
  clearTimeout(deadline);
  // A crash can print terminal setup codes before exiting.
  ready = setTimeout(() => {
    stopping = game.kill("SIGKILL");
  }, 500);
});

game.once("exit", (code, signal) => {
  clearTimeout(deadline);
  clearTimeout(ready);
  if (!stopping) {
    console.error(`Game exited before startup completed (${signal ?? code})`);
    process.exitCode = 1;
  }
});
