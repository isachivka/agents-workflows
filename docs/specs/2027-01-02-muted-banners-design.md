# A banner macOS muted goes to the messenger

Follows [2026-12-30-computer-first-design.md](2026-12-30-computer-first-design.md), which left Focus modes out: "flowd cannot see it".

## Problem

With Do Not Disturb or another Focus mode on, macOS takes a banner and shows nothing. agterm answers that it posted it, flowd
counts the person as called, and while they use the computer the messenger stays silent. The call reaches nobody until they leave.

## Goals

- A banner macOS muted: the messenger gets the call within seconds, once, even with the person at the computer.
- The same when it cannot be told whether the banner was shown: a message too many is better than a lost call.
- The repeat is checked too, and its sound plays only with a banner that was shown.
- No new setting, no new macOS permission.

## Non-goals

Switching or changing the person's Focus modes; windows of flowd's own that get around them.

## Approaches

1. **Read Do Not Disturb's state file** (`~/Library/DoNotDisturb`). macOS refuses it to a launchd job without Full Disk Access
   for the whole of node.
2. **A Shortcut that returns the current Focus.** The person would have to make it by hand.
3. **Ask the system log what became of the banner.** Chosen. Notification Center writes a line per notification with its
   app, agterm's session id and `isMuted`. It is readable from launchd without a permission and covers every Focus mode.
   The wording is undocumented: if it changes, every call goes to the messenger at once, which is noticed, and nothing is lost.

## Design

`bannerShown` in `src/presence.ts` runs `/usr/bin/log show` from the moment the banner was sent and looks for the session's line: shown,
muted, or unknown. The line may come late, so it looks again, for 5 s in all, a hanging `log` included: `callsNow` waits
for it, and other runs' calls wait behind. `notify` in `src/agterm.ts` returns true only for a shown banner and throws the
reason otherwise, which flowd already logs and answers with the messenger.

## Testing

The reader against fake `log` commands (shown, muted, another session's line, late, none, failing, hanging); `notify` with each
of the three answers and their sound; the daemon: a muted first banner, a muted repeat, an answer during the check, a second run's
call after a failed check. By hand: a real call with Do Not Disturb on and another session in front.
