import { spawn, type ChildProcess } from "node:child_process";

/**
 * Starts the worker's local_server.py and waits for /health. Keeps the last part of the worker's stderr/stdout so
 * that when it does not start (a missing Python package, ffmpeg, a crash at import) the error says why — in CI logs
 * too. Fails as soon as the process exits instead of waiting out the whole timeout.
 */
export async function startLocalWorker(opts: {
  python: string;
  cwd: string;
  port: number;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
}): Promise<ChildProcess> {
  const worker = spawn(opts.python, ["local_server.py"], { cwd: opts.cwd, env: opts.env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  const keep = (b: Buffer) => {
    log = (log + b.toString("utf8")).slice(-6000);
  };
  worker.stdout?.on("data", keep);
  worker.stderr?.on("data", keep);
  let exited: string | null = null;
  worker.on("exit", (code, signal) => {
    exited = `exited with ${code ?? signal}`;
  });
  worker.on("error", (e) => {
    exited = `could not run ${opts.python}: ${e.message}`;
  });
  const until = Date.now() + opts.timeoutMs;
  for (;;) {
    if (await fetch(`http://127.0.0.1:${opts.port}/health`).then((r) => r.ok).catch(() => false)) break;
    if (exited || Date.now() > until) {
      worker.kill();
      throw new Error(`local worker did not start (${exited ?? `no answer in ${opts.timeoutMs / 1000} s`}). Worker output:\n${log.trim() || "(none)"}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  // Once up, stop buffering but keep draining the pipes so the worker never blocks on a full pipe.
  worker.stdout?.off("data", keep);
  worker.stderr?.off("data", keep);
  worker.stdout?.resume();
  worker.stderr?.resume();
  return worker;
}
