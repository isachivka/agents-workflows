# Plan: the terminal button on an Android phone opens agterm-remote

Spec: [2027-01-02-phone-terminal-link-design.md](../specs/2027-01-02-phone-terminal-link-design.md). Starts once the agterm-remote release that takes the link is on the phone. One
task, one commit.

## 1. The link in `focus()`

Files: `test/ui-focus.test.ts` (new), `ui/lib.js`, `README.md`.

**The failing test**, `test/ui-focus.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";

const posts: string[] = [];
const page = { hash: "", href: "" };
const PHONE = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
// lib.js opens the event stream as it loads
Object.assign(globalThis, {
  EventSource: class { addEventListener() {} },
  location: page,
  fetch: async (url: string) => { posts.push(url); return new Response("{}", { headers: { "content-type": "application/json" } }); },
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const L: any = await import(new URL("../ui/lib.js", import.meta.url).href);

const ID = "D219209D-BA82-453D-AF2E-58BAFBA05AA7";
const link = (pane: string) => `intent://session/${ID}?pane=${pane}#Intent;scheme=agterm-remote;package=dev.isachivka.agtermremote;end`;

async function press(userAgent: string, sid: string) {
  Object.defineProperty(globalThis, "navigator", { value: { userAgent }, configurable: true });
  posts.length = 0;
  page.href = "";
  const errors: unknown[] = [];
  await L.focus(sid, (e: unknown) => errors.push(e))();
  assert.deepEqual(errors, [null]);
  return { href: page.href, posts: [...posts] };
}

test("on an Android phone the terminal button opens the session's own pane in agterm-remote, and the Mac is not asked", async () => {
  assert.deepEqual(await press(PHONE, ID), { href: link("left"), posts: [] });
  assert.deepEqual(await press(PHONE, `${ID}:right`), { href: link("right"), posts: [] });
});

test("on a Mac and an iPhone, and for a zmx session, flowd is asked as before", async () => {
  for (const [ua, sid] of [[MAC, ID], [IPHONE, ID], [PHONE, "zmx:flows-1"]]) {
    assert.deepEqual(await press(ua!, sid!), { href: "", posts: [`/api/sessions/${encodeURIComponent(sid!)}/focus`] });
  }
});
```

Run `node --test test/ui-focus.test.ts`. Expected: `pass 1`, `fail 1`. The Android test fails with `href: ''` and
`posts: ['/api/sessions/D219209D-BA82-453D-AF2E-58BAFBA05AA7/focus']`; the other one passes, it holds the old behaviour.

**The code**, in `ui/lib.js`, in place of `focus`:

```js
/** A link that opens an agterm session in agterm-remote on an Android phone; null elsewhere, and for a zmx session, which that app does not have. */
const phoneLink = (sid) => {
  const [, id, right] = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(:right)?$/i.exec(sid) || [];
  // with the package named, Chrome can offer the app's Play page where the app is missing or too old
  return id && /Android/.test(navigator.userAgent)
    ? `intent://session/${id}?pane=${right ? "right" : "left"}#Intent;scheme=agterm-remote;package=dev.isachivka.agtermremote;end` : null;
};
export const focus = (sid, onError) => attempt(async () => {
  const link = phoneLink(sid);
  if (link) location.href = link;
  else await api("POST", `/api/sessions/${enc(sid)}/focus`);
}, onError);
```

Run `node --test test/ui-focus.test.ts`. Expected: `pass 2`, `fail 0`.

**The docs**, `README.md`, after "The **Agent terminal** button on a run selects that agent's session in agterm.": "On an Android phone it
opens the session in [agterm-remote](https://github.com/isachivka/agterm-remote)."

Run `npm test` and `npm run typecheck`. Expected: `fail 0`, no type errors.

Commit: `feat(ui): on an Android phone the terminal button opens agterm-remote`.

## 2. Ship

Push, restart flowd, then the presses by hand from the spec.
