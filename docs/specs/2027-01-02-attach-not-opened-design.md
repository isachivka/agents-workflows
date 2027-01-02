# A file picker that does not open

## Problem

agterm-remote opens no file picker for a page before version 0.23.0. There **Attach files** does nothing, and nobody can tell why.

## Goals

- When a press opened no picker, a line under the button says so and names the version that opens one.
- Where the picker opens, the line never stays: not after a choice, not after a cancelled one.

## Non-goals

- Reading the app's version: the page is not told it, and an old app cannot be taught to tell.
- Pasting a picture from the clipboard.

## What the page sees

Measured with a probe page on an Android emulator, in milliseconds after the press:

| Where | Events |
|---|---|
| agterm-remote 0.22.0 | `cancel` at 2 to 4, the page in focus and visible all along |
| agterm-remote 0.23.0 | hidden at about 700 to 900, then `cancel` when the picker is closed |
| Chrome | `blur` at 6 to 72, hidden later, then `cancel` when the picker is closed |

## Decisions

- **`cancel` without the page having lost focus or been hidden since the press means that no picker opened.** No timer: a wait that
  ran out would only suggest it, and a slow picker would look like a missing one.
- The line goes at the next press, and when the page is left: a second press can cancel the first choice before the picker shows.
- A web view that sends no `cancel` stays silent, as before. A false line is worse than none.

## Testing

`test/ui-drop.test.ts` drives the watch with made-up events. By hand on an emulator, with the UI preview: both versions of
agterm-remote and Chrome, both fields.
