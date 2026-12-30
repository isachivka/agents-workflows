# The computer first, then the messenger

## Problem

flowd tells the person that a run needs them in one place, the messenger, at once. At the computer nothing calls
them, and the messenger repeats what they are already looking at. `flow ask` and `flow review` can even post twice
about one question: the wait's notice, then their own message.

## Goals

- A run that comes to need the person calls them with a desktop banner first; a click opens its session.
- The messenger stays silent while the person is at the computer, and gets the call once they are away.
- A call survives a restart, and is never lost: whatever goes wrong ends in the messenger.
- Without the new setting nothing changes.

## Non-goals

- News (`flow say`, "done", a run's end) is not held: it goes to the messenger at once, as today.
- No setting per process or step, no window that stays on the screen, no taking back what was sent.
- No banner without a messenger set up.

## Decisions

- **The setting.** `away_after` in the active chat adapter's section of `plugins.yaml`: a duration of at least `1m`.
  Absent or `0`: off. A value that is neither is an error in Settings → Plugins, and the feature stays off. It is
  read at flowd's start, like the rest of the file.
- **A call** is what `needsYou` means today: a human step, `flow wait --human` (`flow ask` and `flow review` among
  them), a run stopped for the person, a bare `inner`. It is known by entry, iteration, run status and the time the
  wait began, so a new question on the same step, or a human step right after another, is a new call.
- **Content travels with the wait.** `flow wait --human` takes `--link URL` (repeatable) and `--file PATH`. An HTML
  file becomes a link where reports are served, as in `flow say`; any other file is copied under the state directory and removed once
  the call is sent or over. `flow ask` and `flow review` hand over their text and link the same way instead of
  calling `say` afterwards. Links a custom `waits_text` does not hold are added under it. The run's page shows the
  links and the file's path while the run waits.
- **Switches.** `notify: false` on the process: no banner, no message. `waits: false` on the entry: a plain wait calls
  nobody; one with content (`ask`, `review`, `--link`, `--file`) still does, as its `flow say` does today.
- **Storage.** Table `calls`, one row per run, written, replaced and deleted in the transaction that saves the run. A
  sent call keeps its row until the run stops waiting, so it is not made again.
- **Presence** (`src/presence.ts`): seconds since the last keyboard or mouse input and whether the screen is locked, from
  `ioreg`. Not macOS, a failure or an odd answer: unknown.
- **When** (`src/calls.ts`, pure), with A = `away_after`:

  | State | What happens |
  |---|---|
  | presence unknown, screen locked, or no input for A | the messenger |
  | no banner yet | a banner |
  | one banner, 80% of A without input, and the banner is at least 20% of A old | the repeat, with a sound |
  | one banner, 15 minutes since the call, still at the computer | the repeat, with a sound |
  | otherwise | wait |

  There is one repeat at most. While there is input the messenger stays silent however old the call is: that is the
  person's choice, and the 15-minute repeat is what limits its cost.
- **The banner** goes through `src/agterm.ts`: `agtermctl notify --target` on the session of the step's role, else of
  another role of the run or its root. No agterm session, a failure, banners switched off or a snoozed session: the
  messenger at once. A banner agterm holds back because the person is looking at that session counts as shown.
  `agtermctl notify` has no sound, so the repeat also plays a system sound with `afplay`. A Focus mode hides
  banners and cannot be seen from here; the messenger still gets the call once there is no input.
- **Sending.** Calls are looked at right after a commit and at every tick. Before posting, the row is read again: a run that
  no longer waits posts nothing. One send per call is under way at a time; a failed one is tried again after a
  minute and shows in Settings → Plugins.
- **The limit of "once".** A crash between the messenger taking the message and flowd recording it repeats the message.
  Losing it would be worse.
- **Not a plugin.** The banner tells runs nothing and is no `do:` action: it is an effect on the person's screen, like
  `focus` and `openReview`.

## Testing

Fakes only: no real agterm, `ioreg` or sound. Presence from samples of `ioreg`'s output. The table above on plain
values. The daemon on a fake clock: at the computer; away later; away already; locked; answered in time; 15 minutes at
the computer (one repeat, no message); a slow post over two ticks; a failing banner; a failing post; a nested run; a
restart right after the commit; human step to human step; a file replaced after the wait; `waits: false` and
`notify: false`; no setting, where every existing test passes unchanged.
