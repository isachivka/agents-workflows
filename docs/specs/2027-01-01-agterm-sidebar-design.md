# The flows page, first in agterm's sidebar

## Problem

The web UI lives in a browser tab, while the work it is about happens in agterm. The router, the agent that takes what
the person writes on the home screen, takes a row of its own in a workspace, though nobody needs to look at it.

agterm-hub solves the same thing for its own page: a session outside every workspace, which agterm shows above them
all, an agent in its pane, and the page over that pane. A hook on `app.launched` brings the page back.

## Goals

- The topmost row of agterm's sidebar is named `flows` and shows the live UI, with no login.
- It is the router's own session: the page lies over its pane, so the router is out of sight and goes on working.
- The running router is moved, never closed, restarted or started anew. Its conversation stays.
- After a relaunch of agterm the row is first again and the page is back, with nobody doing anything.
- Nobody's sidebar changes unless they ask for it.

## Non-goals

- Watching the row all the time. The person may move it or close the page; the next launch, or the command, puts it back.
- A row without a router: with no router yet there is nothing to put the page over, and the command says so.
- A key, panels over the page, a row in every window.

## Approaches

1. **A page row with no terminal** (`session overlay open --page`). agterm saves and restores it by itself, but it cannot
   hold the router.
2. **The router's session with the page over its pane.** Chosen. The page does not survive a relaunch, so a hook opens it
   again, as agterm-hub does.
3. **A new router under the page.** Dropped: the running one has the conversation.

## Design

`flow sidebar` does all of it, and can be run any number of times:

1. It waits for flowd, up to a minute: at login agterm may be up first.
2. It asks flowd for the router's session: the open run of the process with `inbox: true`.
3. It finds that session in the open windows by its id. Not first among the top-level sessions: it is moved before the
   first one. Another name: it is renamed.
4. The page is opened over the left pane from flowd's local address, or shown when it was hidden. Something else in that
   place is left alone and reported.
5. It waits until the page has loaded, up to 30 seconds. A page that failed is reloaded once.

flowd knows a role by its session's id, so a move and a new name change nothing for it. A page over one pane does not set
the session's `overlay` flag, which is what makes flowd hold its lines, so messages still reach the router.

`agtermctl` never reads `AGTERM_SOCKET` itself. The command passes the socket of the agterm that called it: `AGT_SOCKET`
in a hook, `AGTERM_SOCKET` in a session.

The hook line is the switch: who wants the row adds `on app.launched … flow sidebar` to `hooks.conf`. `flow install`
does not add it.

## Known limits

Closing the row closes the router. flowd brings it back with the same conversation on the next message, in its process's
workspace; `flow sidebar` or the next launch moves it up again.

## Testing

A fake `agtermctl` for the row and the page, a real HTTP server for the command. No test closes, restarts or creates a
session. Live: the router's session id, pane and conversation are compared before and after the move.
