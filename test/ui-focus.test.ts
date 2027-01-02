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
