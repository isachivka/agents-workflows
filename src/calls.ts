import type { Presence } from "./presence.ts";

/** What was done about a call so far (ms); null: not yet. */
export interface CallState { created: number; bannered: number | null; repeated: number | null }

/** At the computer all along, the banner missed: when it comes again. */
const REPEAT_MS = 15 * 60_000;

/**
 * What to do now about a call the messenger has not got: the computer first, the messenger once nobody
 * is there. While there is input the messenger stays silent, however old the call is.
 */
export function decide(c: CallState, p: Presence | null, now: number, awayMs: number): "wait" | "banner" | "repeat" | "send" {
  if (!p || p.locked || p.idleMs >= awayMs) return "send";
  if (c.bannered === null) return "banner";
  if (c.repeated !== null) return "wait";
  // a banner that itself came late in the quiet stretch is not followed by another at once
  const leaving = p.idleMs >= awayMs * 0.8 && now - c.bannered >= awayMs * 0.2;
  return leaving || now - c.created >= REPEAT_MS ? "repeat" : "wait";
}
