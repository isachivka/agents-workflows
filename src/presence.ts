import { run } from "./agterm.ts";

/** Whether somebody is at this Mac: time since the last keyboard or mouse input, and the lock screen. */
export interface Presence { idleMs: number; locked: boolean }

/** From `ioreg`'s output; null when either is missing. */
export function parsePresence(hid: string, root: string): Presence | null {
  const idle = /"HIDIdleTime"\s*=\s*(\d+)/.exec(hid);
  const lock = /<key>IOConsoleLocked<\/key>\s*<(true|false)\/>/.exec(root);
  return idle && lock ? { idleMs: Math.floor(Number(idle[1]) / 1e6), locked: lock[1] === "true" } : null;
}

/** null: cannot be told (another system, no answer). Reading it needs no macOS permission. */
export async function readPresence(
  exec: (bin: string, args: string[]) => Promise<string> = (bin, args) => run(bin, args, undefined, { timeout: 2_000 }),
  platform: string = process.platform,
): Promise<Presence | null> {
  if (platform !== "darwin") return null;
  try {
    const [hid, root] = await Promise.all([
      exec("/usr/sbin/ioreg", ["-c", "IOHIDSystem", "-d", "4"]),
      exec("/usr/sbin/ioreg", ["-n", "Root", "-d1", "-a"]),
    ]);
    return parsePresence(hid, root);
  } catch {
    return null;
  }
}

const VERDICT = /^(\S+) (\S+) .*app:"com\.umputun\.agterm".* req:"[^"]*?:([^":]+):[^":]*".*isMuted: (true|false)/;

/**
 * What became of the banner agterm posted on `session` at `since` (ms): shown, or muted by a Focus mode such as Do Not
 * Disturb; null: it cannot be told. macOS refuses the mode itself to a launchd job, but Notification Center logs a line
 * per banner, a moment after it came. `limitMs` bounds the whole search, a hanging `log` included.
 */
export async function bannerShown(session: string, since: number, o: { bin?: string; limitMs?: number; pauseMs?: number } = {}): Promise<boolean | null> {
  const until = Date.now() + (o.limitMs ?? 5_000);
  const args = ["show", "--start", `@${Math.floor(since / 1000)}`, "--timezone", "UTC", "--style", "compact", "--predicate",
    'process == "NotificationCenter" AND subsystem == "com.apple.unc" AND category == "dnd" AND eventMessage CONTAINS "isMuted"'];
  for (let left = until - Date.now(); left > 0; left = until - Date.now()) {
    const out = await run(o.bin ?? "/usr/bin/log", args, undefined, { timeout: left }).catch(() => "");
    // `--start` takes whole seconds: an earlier banner of this session may be among the lines
    const line = out.split("\n").map((l) => VERDICT.exec(l)).filter((m) => m?.[3] === session && Date.parse(`${m[1]}T${m[2]}Z`) >= since).at(-1);
    if (line) return line[4] === "false";
    await new Promise((r) => setTimeout(r, Math.min(o.pauseMs ?? 300, Math.max(0, until - Date.now()))));
  }
  return null;
}
