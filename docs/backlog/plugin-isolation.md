---
worth: medium
where: src/plugins.ts, src/daemon.ts, src/main.ts
added: 2026-12-09
---
Plugins run in flowd's own process and event loop. The host now contains every failure that comes
back through a call it makes (`start`, `watch` sync or async, a stop function, actions, `title`,
the chat, pages and login adapters, `ctx.emit` of an event flowd cannot store), but not what a
plugin does on its own:

- a throw from the plugin's own timer or socket callback: an `uncaughtException`, flowd exits;
- a promise the plugin starts and never awaits that rejects: an `unhandledRejection`, flowd exits;
- a busy loop, a huge allocation or `process.exit()`: flowd stalls or ends.

launchd (`KeepAlive`) starts flowd again and `rearm()` starts the same watches, so a fault that
fires on every arm becomes a crash loop that stops every run, not only the run that uses the plugin.

A process-wide `unhandledRejection`/`uncaughtException` handler that keeps going is not the fix:
after an uncaught exception Node's state is not safe to continue, and it would hide flowd's own bugs.

Fix, in two steps, each with its own spec:

1. Crash-loop breaker (small). On an uncaught error, before exiting, attribute it to a plugin by the
   stack (a frame in a loaded plugin file) and record it in the store. On start, a plugin blamed for
   N exits within a window loads disabled: its watches show "disabled after N crashes", the waits on
   it stay waiting, `flow check` and Settings → Plugins say how to turn it back on. Errors that are
   not attributable still end flowd as they do now. It does not keep flowd up, it keeps it from
   staying down.
2. Real isolation (large). Each plugin in its own worker thread or child process, the host talking
   to it by messages; a dead worker marks the plugin failed and is restarted with backoff while
   flowd and other plugins go on. Costs: every plugin call becomes async (`login.page` is sync
   today), `ctx` becomes an RPC proxy, functions and live objects no longer cross the boundary
   (a watch's stop becomes a message), tests that share `globalThis` with plugin files need a new
   fake, and each plugin costs a worker's memory and start-up time.
