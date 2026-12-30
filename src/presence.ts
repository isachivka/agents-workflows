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
