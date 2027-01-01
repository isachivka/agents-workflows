import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Presence } from "../src/presence.ts";
import { CHAT_PLUGIN, FakeAgterm, STEP_FILES, chatLog, makeHome, proc, resetChat, settle, startFlowd } from "./daemon-helpers.ts";

const MIN = 60_000;
const ON = { "plugins/fakechat.ts": CHAT_PLUGIN, "plugins.yaml": "fakechat: {away_after: 5m}\n" };
const TWO = proc("  - {step: b, role: pm}\n  - {step: c, role: pm}\n");
const status = (s: string) => ({ type: "agterm.status", data: { session: "S1", status: s }, source: "agterm" });
const byHuman = (entry: string) => ({ type: "entry.report", data: { run: "p#1", entry, outcome: "done", by: "human" }, source: "ui" });

/** A run at b, its agent mid-turn, the person at the computer; `idle` is the time since their last input. */
async function atB(files: Record<string, string> = TWO, opts: Record<string, unknown> = {}) {
  resetChat();
  const home = makeHome({ ...STEP_FILES, ...ON, ...files });
  const at: { p: Presence | null } = { p: { idleMs: 0, locked: false } };
  const presence = async () => at.p;
  const t = await startFlowd(home, { presence, ...opts });
  t.agterm.addSession("S1");
  await t.f.submit({ type: "run.start", data: { process: "p", bind: { pm: "S1" }, vars: { title: "Fix it" } }, source: "test" });
  await settle(t.f);
  await t.f.submit(status("active"));
  const tick = async (ms = 0, idleMs?: number) => {
    t.clock.t += ms;
    if (idleMs !== undefined) at.p = { idleMs, locked: false };
    await t.f.tickNow();
    await t.f.idle();
  };
  const ask = async (note = "the plan?", o: { links?: string[]; file?: string } = {}) => {
    t.clock.t += 1_000;
    assert.equal((await t.f.wait({ session: "S1", note, human: true, ...o })).error, undefined);
    await t.f.idle();
  };
  const banners = (a: FakeAgterm = t.agterm) => a.calls.filter((c) => c.startsWith("banner "));
  const posts = () => chatLog().filter((c) => c.startsWith("post "));
  return { ...t, home, at, presence, tick, ask, banners, posts };
}

test("at the computer: a banner, one repeat after 15 minutes, never the messenger", async () => {
  const t = await atB();
  await t.ask();
  assert.equal(t.banners().length, 1);
  assert.match(t.banners()[0], /^banner S1 \| Fix it.* \| the plan\?$/);
  await t.tick(14 * MIN);
  assert.equal(t.banners().length, 1);
  await t.tick(MIN);
  assert.match(t.banners()[1], / \| the plan\? \| sound$/);
  await t.tick(300 * MIN);
  assert.equal(t.banners().length, 2);
  assert.deepEqual(chatLog(), []);
  await t.f.close();
});

test("the person leaves: the repeat, then one message in the messenger", async () => {
  const t = await atB();
  await t.ask("the plan?", { links: ["https://a.example/1"] });
  await t.tick(4 * MIN, 4 * MIN);
  assert.equal(t.banners().length, 2);
  assert.deepEqual(t.posts(), []);
  await t.tick(MIN, 5 * MIN);
  await t.tick(MIN, 6 * MIN);
  assert.deepEqual(t.posts(), ["post T1 p#1 waits for you: the plan?\nhttps://a.example/1"]);
  assert.equal(t.banners().length, 2);
  await t.f.close();
});

test("already away, a locked screen, or nobody can tell: the messenger at once, no banner", async () => {
  for (const p of [{ idleMs: 5 * MIN, locked: false }, { idleMs: 0, locked: true }, null]) {
    const t = await atB();
    t.at.p = p;
    await t.ask();
    assert.deepEqual([t.posts().length, t.banners().length], [1, 0]);
    await t.f.close();
  }
});

test("no banner could be shown: the messenger at once", async () => {
  for (const banner of [false, new Error("no agterm")]) {
    const t = await atB();
    t.agterm.banner = banner;
    await t.ask();
    assert.equal(t.posts().length, 1);
    await t.f.close();
  }
  // no agterm session to click through to
  const t = await atB(proc("  - {step: c, role: human}\n"));
  await t.f.submit({ type: "run.stop", run: "p#1", data: {}, source: "ui" }); // max_runs is 1
  await t.f.submit({ type: "run.start", data: { process: "p", bind: {} }, source: "test" });
  await settle(t.f);
  assert.deepEqual(t.posts(), ["post T1 p#2 waits for you: c"]);
  await t.f.close();
});

test("answered in time: nothing reaches the messenger later", async () => {
  const t = await atB();
  await t.ask();
  await t.f.submit(status("completed"));
  await t.f.submit(status("active")); // the agent's next turn: it goes on
  await t.tick(60 * MIN, 60 * MIN);
  assert.deepEqual(chatLog(), []);
  assert.equal(t.f.store.call("p#1"), null);
  await t.f.close();
});

test("a new question on the same step, and a human step after another, are calls of their own", async () => {
  const t = await atB();
  await t.ask("one?");
  await t.ask("two?");
  assert.deepEqual(t.banners().map((b) => b.split(" | ").at(-1)), ["one?", "two?"]);
  await t.tick(MIN, 9 * MIN);
  assert.deepEqual(t.posts(), ["post T1 p#1 waits for you: two?"]);
  await t.f.close();

  const h = await atB(proc("  - {step: b, role: human}\n  - {step: c, role: human}\n"));
  assert.equal(h.banners().length, 1);
  await h.f.submit(byHuman("b"));
  await h.f.idle();
  assert.deepEqual(h.banners().map((b) => b.split(" | ").at(-1)), ["b", "c"]);
  await h.f.close();
});

test("a slow post is sent once over two ticks; a failed one is tried again after a minute", async () => {
  const t = await atB();
  await t.ask();
  t.clock.t += 9 * MIN;
  t.at.p = { idleMs: 9 * MIN, locked: false };
  await Promise.all([t.f.tickNow(), t.f.tickNow()]);
  await t.f.idle();
  assert.equal(t.posts().length, 1);
  await t.f.close();

  const u = await atB();
  await u.ask();
  (globalThis as any).__flowsChatFail = true;
  await u.tick(9 * MIN, 9 * MIN);
  assert.equal(u.f.plugins.status().find((p) => p.name === "fakechat")?.lastError, "no rights");
  (globalThis as any).__flowsChatFail = false;
  await u.tick(30_000);
  assert.deepEqual(u.posts(), []);
  await u.tick(30_000);
  assert.equal(u.posts().length, 1);
  await u.f.close();
});

test("a call survives a restart right after it was saved", async () => {
  // the first flowd never got to it: its presence never answers
  const t = await atB(TWO, { presence: () => new Promise(() => {}) });
  t.clock.t += 1_000;
  await t.f.wait({ session: "S1", note: "the plan?", human: true });
  assert.equal(t.f.store.call("p#1")?.bannered, null);
  await t.f.close();
  const agterm = new FakeAgterm().addSession("S1");
  const again = await startFlowd(t.home, { agterm, presence: t.presence, now: () => t.clock.t });
  await again.f.tickNow();
  await again.f.idle();
  assert.equal(t.banners(agterm).length, 1);
  t.at.p = { idleMs: 9 * MIN, locked: false };
  await again.f.tickNow();
  await again.f.idle();
  assert.equal(t.posts().length, 1);
  await again.f.close();
});

test("a plain file is posted as it was when asked, and its copy goes once the run stops waiting", async () => {
  const t = await atB();
  const file = join(t.home, "log.pdf");
  writeFileSync(file, "first");
  await t.ask("look?", { file });
  writeFileSync(file, "second");
  const copy = t.f.store.call("p#1")!.file!;
  assert.equal(readFileSync(copy, "utf8"), "first");
  await t.tick(9 * MIN, 9 * MIN);
  assert.deepEqual(t.posts(), [`post T1 p#1 waits for you: look? +${copy}`]);
  await t.f.submit(status("completed"));
  await t.f.submit(status("active"));
  await t.f.idle();
  assert.equal(existsSync(copy), false);
  // what a crash left behind goes at the next start
  await t.ask("again?", { file });
  const left = t.f.store.call("p#1")!.file!;
  writeFileSync(join(t.home, "calls", "stray"), "x");
  await t.f.close();
  const again = await startFlowd(t.home, { presence: t.presence, now: () => t.clock.t });
  assert.equal(existsSync(left), true); // still asked
  assert.equal(readdirSync(join(t.home, "calls")).length, 1);
  await again.f.close();
});

test("ask and review: one call with the link, none after the answer", async () => {
  const home = makeHome({});
  const t = await atB(TWO, { reports: { dir: join(home, "reports"), url: "https://reports.example.net" } });
  const q = join(t.home, "q.html");
  writeFileSync(q, '<input type="checkbox" name="choice" value="a">');
  t.clock.t += 1_000;
  const r = await t.f.ask({ session: "S1", file: q, note: "Which?" }) as { url: string };
  await t.f.idle();
  assert.equal(t.banners().length, 1);
  await t.tick(9 * MIN, 9 * MIN);
  assert.deepEqual(t.posts(), [`post T1 p#1 waits for you: Which?\n${r.url}`]);

  t.at.p = { idleMs: 0, locked: false };
  t.clock.t += 1_000;
  assert.ok("id" in await t.f.review({ session: "S1", file: q, note: "Read it" }));
  await t.f.idle();
  assert.equal(t.banners().length, 2);
  t.agterm.reviews.get("R1")!.end({ outcome: "submitted", by: "user", notes: [], replies: [] });
  await new Promise((d) => setTimeout(d, 5));
  await t.tick(60 * MIN, 60 * MIN); // the answer is on its way to the agent: nobody is called any more
  assert.equal(t.posts().length, 1);
  await t.f.close();
});

test("switched off: notify false calls nobody; waits false only when the agent has something to show", async () => {
  const off = await atB(proc("  - {step: b, role: pm}\n", "notify: false\n"));
  await off.ask("x?", { links: ["https://a.example/1"] });
  await off.tick(9 * MIN, 9 * MIN);
  assert.deepEqual([off.banners(), chatLog()], [[], []]);
  await off.f.close();

  const quiet = await atB(proc("  - {step: b, role: pm, notify: {waits: false}}\n"));
  await quiet.ask("x?");
  assert.deepEqual(quiet.banners(), []);
  await quiet.ask("y?", { links: ["https://a.example/1"] });
  assert.equal(quiet.banners().length, 1);
  await quiet.tick(9 * MIN, 9 * MIN);
  assert.deepEqual(quiet.posts(), ["post T1 y?\nhttps://a.example/1"]);
  await quiet.f.close();
});

test("a nested run's call goes to its root's conversation", async () => {
  resetChat();
  const home = makeHome({ ...STEP_FILES, ...ON, ...proc("  - {inner: true, role: pm}\n", "", "outer"), ...proc("  - {step: b, role: pm}\n", "", "leaf") });
  const t = await startFlowd(home, { presence: async () => null });
  t.agterm.addSession("S1");
  await t.f.submit({ type: "run.start", data: { process: "outer", bind: { pm: "S1" }, inner: ["leaf"] }, source: "test" });
  await settle(t.f);
  await t.f.submit(status("active"));
  await t.f.wait({ session: "S1", note: "ok?", human: true });
  await t.f.idle();
  assert.deepEqual(chatLog(), ["open outer#1 ", "post T1 leaf#1 waits for you: ok?"]);
  await t.f.close();
});

test("turned on while a run already waits: it does not call again; news still goes at once", async () => {
  const t = await atB({ ...TWO, "plugins.yaml": "fakechat: {}\n" });
  await t.ask();
  assert.deepEqual([t.posts().length, t.banners().length], [1, 0]);
  await t.f.close();
  writeFileSync(join(t.home, "plugins.yaml"), "fakechat: {away_after: 5m}\n");
  const agterm = new FakeAgterm().addSession("S1");
  const again = await startFlowd(t.home, { agterm, presence: t.presence, now: () => t.clock.t });
  await again.f.tickNow();
  await again.f.idle();
  assert.deepEqual([t.posts().length, t.banners(agterm).length], [1, 0]);
  assert.deepEqual(await again.f.say({ session: "S1", text: "news" }), {});
  assert.equal(chatLog().at(-1), "post T1 news");
  await again.f.close();
});

test("an answer to an earlier question settles only that question's call", async () => {
  const dir = makeHome({});
  const t = await atB(TWO, { reports: { dir: join(dir, "reports"), url: "https://reports.example.net" } });
  const q = join(t.home, "q.html");
  writeFileSync(q, '<input type="checkbox" name="choice" value="a">');
  const { url } = await t.f.ask({ session: "S1", file: q, note: "A?" }) as { url: string };
  const token = /\/r\/([0-9a-f]{32})\//.exec(url)![1];
  await t.ask("B?");
  const answer = () => t.f.reports!.questions!.post(token, "answer", { choice: ["a"] });
  assert.equal((await answer()).status, 200);
  assert.equal((await answer()).status, 200); // changed later
  assert.equal(t.f.store.call("p#1")?.sent, null);
  await t.tick(6 * MIN, 6 * MIN);
  assert.deepEqual(t.posts(), ["post T1 p#1 waits for you: B?"]);
  await t.f.close();

  const u = await atB(TWO, { reports: { dir: join(dir, "reports"), url: "https://reports.example.net" } });
  await u.f.ask({ session: "S1", file: q, note: "A?" }).then((r) => u.f.reports!.questions!.post(/\/r\/([0-9a-f]{32})\//.exec((r as { url: string }).url)![1], "answer", { choice: ["a"] }));
  assert.notEqual(u.f.store.call("p#1")?.sent, null); // its own answer does settle it
  await u.f.close();
});

const nested = (outer: string, leaf: string) => ({ ...proc("  - {inner: true, role: pm}\n", outer, "outer"), ...proc("  - {step: b, role: pm}\n", leaf, "leaf") });
async function atLeaf(outer: string, leaf: string, away: string) {
  resetChat();
  const home = makeHome({ ...STEP_FILES, ...ON, ...nested(outer, leaf), "plugins.yaml": `fakechat: {${away}}\n` });
  const t = await startFlowd(home, { presence: async () => null, reports: { dir: join(home, "reports"), url: "https://reports.example.net" } });
  t.agterm.addSession("S1");
  await t.f.submit({ type: "run.start", data: { process: "outer", bind: { pm: "S1" }, inner: ["leaf"] }, source: "test" });
  await settle(t.f);
  await t.f.submit(status("active"));
  writeFileSync(join(home, "log.pdf"), "%PDF");
  writeFileSync(join(home, "q.html"), '<input type="checkbox" name="choice" value="a">');
  return { ...t, home };
}

test("what an agent shows in a nested run obeys the root's notify: false, as flow say does, whatever away_after says", async () => {
  for (const away of ["", "away_after: 5m"]) {
    const t = await atLeaf("notify: false\n", "", away);
    assert.match((await t.f.say({ session: "S1", text: "x" })).error!, /keeps out of/);
    await t.f.wait({ session: "S1", note: "ok?", human: true, links: ["https://a.example/1"], file: join(t.home, "log.pdf") });
    await settle(t.f);
    t.clock.t += 1_000;
    await t.f.ask({ session: "S1", file: join(t.home, "q.html"), note: "Which?" });
    await settle(t.f);
    assert.deepEqual(chatLog(), [], away);
    await t.f.close();
  }
});

test("a nested process that is silent itself still shows what its agent asks, as a held call", async () => {
  for (const away of ["", "away_after: 5m"]) {
    const t = await atLeaf("", "notify: false\n", away);
    await t.f.wait({ session: "S1", note: "ok?", human: true, links: ["https://a.example/1"] });
    await settle(t.f);
    assert.deepEqual(chatLog(), ["open outer#1 ", "post T1 ok?\nhttps://a.example/1"], away);
    t.clock.t += 1_000;
    const { url } = await t.f.ask({ session: "S1", file: join(t.home, "q.html"), note: "Which?" }) as { url: string };
    await settle(t.f);
    assert.deepEqual(chatLog().slice(2), [`post T1 Which?\n${url}`], away);
    assert.equal(t.f.store.call("leaf#1") !== null, away !== ""); // ask goes the held way too, not around it
    await t.f.close();
  }
});

test("a call answered while its conversation was being opened is not posted", async () => {
  const g = globalThis as any;
  const slow = CHAT_PLUGIN.replace("async open(run: any) {", "async open(run: any) { await g.__flowsOpen;");
  const t = await atB({ ...TWO, "plugins/fakechat.ts": slow });
  t.at.p = null;
  let go = () => {};
  g.__flowsOpen = new Promise<void>((r) => { go = r; });
  t.clock.t += 1_000;
  await t.f.wait({ session: "S1", note: "old?", human: true });
  await new Promise((r) => setTimeout(r, 20));
  await t.f.submit(byHuman("b"));
  assert.equal(t.f.store.call("p#1"), null);
  go();
  await t.f.idle();
  delete g.__flowsOpen;
  assert.deepEqual(chatLog().map((c) => c.split(" ")[0]), ["open"]);
  await t.f.close();
});

test("without away_after, links and files go at once also when they replace a wait already told or silenced", async () => {
  for (const chat of ["{}", "{away_after: 0}"]) for (const [notify, posts] of [
    [", notify: {waits: false}", ["post T1 B?\nhttps://a.example/2"]],
    ["", ["post T1 p#1 waits for you: A?", "post T1 p#1 waits for you: B?\nhttps://a.example/2"]],
  ] as const) {
    const t = await atB({ ...proc(`  - {step: b, role: pm${notify}}\n`), "plugins.yaml": `fakechat: ${chat}\n` });
    await t.ask("A?");
    await t.ask("B?", { links: ["https://a.example/2"] });
    await t.tick(6 * MIN, 6 * MIN);
    assert.deepEqual(t.posts(), posts);
    await t.ask("plain?"); // a plain wait after another is not told again, as before
    assert.deepEqual([t.posts(), t.banners()], [posts, []]);
    await t.f.close();
  }
});

test("a muted banner: the messenger at once, once, with the person at the computer; a muted repeat as well", async () => {
  const muted = new Error("macOS muted it");
  const t = await atB();
  t.agterm.banner = muted;
  await t.ask();
  await t.tick(MIN);
  await t.tick(20 * MIN);
  assert.deepEqual(t.posts(), ["post T1 p#1 waits for you: the plan?"]);
  await t.f.close();

  const u = await atB();
  await u.ask();
  u.agterm.banner = muted;
  await u.tick(14 * MIN);
  assert.deepEqual(u.posts(), []);
  await u.tick(MIN);
  await u.tick(MIN);
  assert.equal(u.posts().length, 1);
  await u.f.close();
});

test("while one banner is being checked: an answer cancels its message, and another run is still called after it", async () => {
  const two = await atB(proc("  - {step: b, role: pm}\n", "max_runs: 2\n"));
  two.agterm.addSession("S2");
  await two.f.submit({ type: "run.start", data: { process: "p", bind: { pm: "S2" } }, source: "test" });
  await settle(two.f);
  await two.f.submit({ type: "agterm.status", data: { session: "S2", status: "active" }, source: "agterm" });
  for (const answered of [true, false]) {
    let fail = (_: Error) => {};
    const calls: string[] = [];
    two.agterm.notify = (session) => { calls.push(session); return session === "S1" ? new Promise((_, no) => { fail = no; }) : Promise.resolve(true); };
    two.clock.t += 1_000;
    await two.f.wait({ session: "S1", note: `one ${answered}?`, human: true });
    await two.f.wait({ session: "S2", note: `two ${answered}?`, human: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(calls, ["S1"]);
    if (answered) { await two.f.submit(status("completed")); await two.f.submit(status("active")); }
    fail(new Error("macOS's log did not say"));
    await two.f.idle();
    assert.deepEqual(calls, ["S1", "S2"]);
    assert.deepEqual(two.posts(), answered ? [] : ["post T1 p#1 waits for you: one false?"]);
  }
  await two.f.close();
});
