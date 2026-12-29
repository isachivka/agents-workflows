import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Ends a detached child and everything it started; it may have exited already. */
export function killGroup(c: ChildProcess, signal: NodeJS.Signals = "SIGTERM"): void {
  try {
    if (c.pid) process.kill(-c.pid, signal);
  } catch {
    c.kill(signal);
  }
}

/** SIGTERM now, SIGKILL after a grace: something in the group may ignore SIGTERM. */
function stopGroup(c: ChildProcess): void {
  killGroup(c);
  setTimeout(() => killGroup(c, "SIGKILL"), 1000).unref();
}

export interface PoolOptions {
  /** what the command is, for its error messages: "the translator" */
  name: string;
  timeoutMs: number;
  /** how many may run at once; the rest wait in line */
  max: number;
}

/** Runs a local model command, text in on stdin and text out, a few at a time, each in an empty directory. */
export class CommandPool {
  private o: PoolOptions;
  private running = 0;
  private waiting: (() => void)[] = [];
  // each running child with the function that settles its request at once
  private children = new Map<ChildProcess, () => void>();
  private closed = false;

  constructor(o: PoolOptions) {
    this.o = o;
  }

  /** One runs or waits for its turn. */
  get busy(): boolean {
    return this.running > 0 || this.waiting.length > 0;
  }

  close(): void {
    this.closed = true;
    for (const [c, settle] of [...this.children]) {
      killGroup(c, "SIGKILL"); // the process exits right after close(): no grace timer would ever fire
      settle(); // do not wait for stdio to close: a stubborn grandchild may hold it open
    }
    for (const wake of this.waiting.splice(0)) wake();
  }

  async run(argv: string[], body: string): Promise<string> {
    while (!this.closed && this.running >= this.o.max) await new Promise<void>((r) => this.waiting.push(r));
    if (this.closed) throw new Error("flows is shutting down");
    this.running++;
    try {
      return await this.start(argv, body);
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }

  private start(argv: string[], body: string): Promise<string> {
    const [bin, ...args] = argv;
    const cwd = mkdtempSync(join(tmpdir(), "flows-command-"));
    return new Promise((resolve, reject) => {
      let timedOut = false;
      // its own process group: a timeout or a shutdown ends what the command started too
      const child = spawn(bin, args, { cwd, detached: true, stdio: ["pipe", "pipe", "pipe"] });
      const out: Buffer[] = [], err: Buffer[] = [];
      child.stdout!.on("data", (b: Buffer) => out.push(b));
      child.stderr!.on("data", (b: Buffer) => err.push(b));
      child.stdin!.on("error", () => {}); // a command that exits before reading: its exit says why
      child.stdin!.end(body);
      const timer = setTimeout(() => { timedOut = true; stopGroup(child); end(null); }, this.o.timeoutMs);
      let ended = false;
      const end = (code: number | null, error?: Error) => {
        if (ended) return; // a spawn error may be followed by close
        ended = true;
        clearTimeout(timer);
        this.children.delete(child);
        rmSync(cwd, { recursive: true, force: true });
        const text = Buffer.concat(out).toString().trim();
        const tail = Buffer.concat(err).toString().trim().split("\n").slice(-5).join("\n");
        const limit = this.o.timeoutMs < 1000 ? `${this.o.timeoutMs} ms` : `${Math.round(this.o.timeoutMs / 1000)} s`;
        const fail = (why: string) => reject(new Error(tail ? `${why}:\n${tail}` : why));
        if (error) return fail(`${this.o.name} could not start (${error.message})`);
        if (timedOut) return fail(`${this.o.name} took longer than ${limit} and was stopped`);
        if (this.closed) return fail("flows is shutting down");
        if (code !== 0) return fail(`${this.o.name} failed (exit ${code})`);
        if (!text) return fail(`${this.o.name} printed nothing`);
        resolve(text);
      };
      this.children.set(child, () => end(null));
      child.on("error", (e) => end(null, e));
      child.on("close", (code) => end(code));
    });
  }
}
