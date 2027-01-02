# The terminal button on an Android phone opens agterm-remote

## Problem

The web UI is used from a phone too. There, a button that opens an agent's terminal selects the session in agterm on the Mac, a screen
the person is not looking at. agterm-remote, the Android app that shows agterm's sessions, can show that very session.

## Goals

- On an Android phone, every button that opens an agent's terminal opens agterm-remote on that agent's session and pane.
- The same from the flows page that agterm-remote itself shows (flows as the first row of agterm's sidebar): the app goes to the
  session by itself, with no browser in between.
- On a computer and on an iPhone (the app is for Android only) the button works as before.

## Non-goals

- Selecting the session on the Mac as well: a phone press does not ask flowd for anything.
- A setting for where terminals open.
- zmx sessions: agterm-remote does not have them, so their button works as before.

## Approaches

1. **An `intent:` link that names the app's package.** Chosen: no address to configure, and Chrome is expected to offer the app's Play
   page where the app is missing or too old to take the link (checked on a phone before this ships).
2. **A bare `agterm-remote:` link.** Without the app the press may do nothing and say nothing.
3. **An https App Link.** Everyone's flows has its own address, and a public app cannot list them.
4. **Through flowd and the app's bridge.** The phone would have to be woken by a push message: far more for the same result.

## Decisions

- The link: `intent://session/<id>?pane=left|right#Intent;scheme=agterm-remote;package=dev.isachivka.agtermremote;end`. A session id
  ending in `:right` is the split pane, which is another agent; a bare id is the left one. The pane is always named.
- A phone is told by `Android` in the user agent, not by the width of the window: a narrow window is common on a computer.
- The one place is `focus()` in `ui/lib.js`, which every such button goes through.
- The page inside agterm-remote sends the same link: its web view names Android too, and the app takes the link from the page.
- The app must take the link first, so its release comes before this change.

## Testing

`test/ui-focus.test.ts`: both panes on Android, with no request to flowd; a Mac, an iPhone and a zmx session still ask flowd. By hand:
a press on a real phone for the left and the right pane, with the app closed and open, and from the flows page
inside the app; a press on the Mac.
