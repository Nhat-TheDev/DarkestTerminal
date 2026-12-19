import { parentPort } from "node:worker_threads";
import { evaluate, type Task } from "./pool";

parentPort!.on("message", (task: Task) => parentPort!.postMessage(evaluate(task)));
