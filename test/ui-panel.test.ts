import { test } from "node:test";
import assert from "node:assert/strict";

// plain browser JavaScript, no types: loaded by URL so tsc does not ask for declarations
const P: any = await import(new URL("../ui/panel.js", import.meta.url).href);

const BASE = "http://127.0.0.1:7420/";
/** A window with a hash history: push, replace, back, forward, each firing hashchange like a browser. */
function fakeWindow(start: string) {
  const entries = [start];
  let at = 0;
  const listeners: ((ev: any) => void)[] = [];
  const fire = (from: string) => { if (from !== entries[at]) for (const l of listeners) l({ oldURL: BASE + from, newURL: BASE + entries[at] }); };
  const win: any = {
    addEventListener: (type: string, l: any) => { if (type === "hashchange") listeners.push(l); },
    location: {
      get hash() { return entries[at]; },
      replace: (href: string) => { const from = entries[at]; entries[at] = href; fire(from); },
    },
    history: {
      back: () => { if (at > 0) { const from = entries[at]; at--; fire(from); } },
      forward: () => { if (at < entries.length - 1) { const from = entries[at]; at++; fire(from); } },
    },
  };
  const push = (href: string) => { const from = entries[at]; entries.splice(at + 1, entries.length, href); at++; fire(from); };
  return { win, push, entries: () => entries.slice(0, at + 1), here: () => entries[at] };
}

const PROC = "#/process/demo", STEP = (s: string) => `#/process/demo/step/${s}`;

test("opened from its process page, closing takes the panel's entry back off", () => {
  const w = fakeWindow("#/runs");
  const nav = P.panelHistory(w.win);
  w.push(PROC);
  w.push(STEP("hello"));
  nav.close(PROC);
  assert.equal(w.here(), PROC);
  assert.deepEqual(w.entries(), ["#/runs", PROC], "Back now leaves the process page, it does not reopen the panel");
});

test("moving between steps inside the panel stays one entry, so closing still goes back", () => {
  const w = fakeWindow("#/runs");
  const nav = P.panelHistory(w.win);
  w.push(PROC);
  w.push(STEP("hello"));
  nav.replace(STEP("wake"));
  nav.replace(STEP("approve"));
  nav.close(PROC);
  assert.deepEqual(w.entries(), ["#/runs", PROC]);
});

test("opened by a direct link, closing replaces the panel with its process page", () => {
  const w = fakeWindow(STEP("hello"));
  const nav = P.panelHistory(w.win);
  nav.close(PROC);
  assert.deepEqual(w.entries(), [PROC], "no entry added: Back leaves for wherever the link was opened from");
});

test("Forward after a close reopens the panel, like any page left with Back; it closes back again", () => {
  const w = fakeWindow("#/runs");
  const nav = P.panelHistory(w.win);
  w.push(PROC);
  w.push(STEP("hello"));
  nav.close(PROC);
  w.win.history.forward();
  assert.equal(w.here(), STEP("hello"));
  nav.close(PROC);
  assert.deepEqual(w.entries(), ["#/runs", PROC]);
  w.push(STEP("wake")); // opened again by a click
  nav.close(PROC);
  assert.deepEqual(w.entries(), ["#/runs", PROC]);
});

test("arrived at the panel from another page, closing does not go back to that page", () => {
  const w = fakeWindow("#/runs");
  const nav = P.panelHistory(w.win);
  w.push(STEP("hello")); // e.g. a link on another page
  nav.close(PROC);
  assert.deepEqual(w.entries(), ["#/runs", PROC]);
});

test("replacing with the address already shown changes nothing and leaves the next close right", () => {
  const w = fakeWindow("#/runs");
  const nav = P.panelHistory(w.win);
  w.push(PROC);
  w.push(STEP("hello"));
  nav.replace(STEP("hello"));
  nav.close(PROC);
  assert.deepEqual(w.entries(), ["#/runs", PROC]);
});

test("plainClick: only an unmodified primary click is taken over; the rest stay the browser's", () => {
  const ev = (o: Record<string, unknown> = {}) => ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, ...o });
  assert.equal(P.plainClick(ev()), true);
  for (const o of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { defaultPrevented: true }]) {
    assert.equal(P.plainClick(ev(o)), false, JSON.stringify(o));
  }
});
