import { test } from "node:test";
import assert from "node:assert/strict";
import type { DraftBox } from "../src/input.ts";
import { CHAT_PLUGIN, FakeAgterm, STEP_FILES, chatLog, draftBox, makeHome, proc, resetChat, settle, startFlowd } from "./daemon-helpers.ts";

const MIN = 60_000;
const FILES = { ...STEP_FILES, "plugins/fakechat.ts": CHAT_PLUGIN, "plugins.yaml": "fakechat: {away_after: 5m}\n",
  ...proc("  - {step: b, role: pm}\n  - {step: c, role: pm}\n") };
const status = (s: string, session = "S1") => ({ type: "agterm.status", data: { session, status: s }, source: "agterm" });
const preview = (o: Partial<DraftBox> = {}): DraftBox => ({ state: "preview", rows: ["plan", "esc to go back"], caret: [3, 0], atEnd: false, leave: true, ...o });
const EMPTY: DraftBox = { state: "empty", rows: [], caret: [2, 0], atEnd: false };
const covered = (on: boolean) => (a: FakeAgterm) => { a.sessions[0].overlay = on; };

/** A run just started at b, the person at the computer; `before` sets the terminal up ahead of its first line. */
async function run(before: (a: FakeAgterm) => void = () => {}) {
  resetChat();
  const home = makeHome(FILES);
  const logs: string[] = [];
  const person = { idleMs: 0, locked: false };
  const opts = { presence: async () => ({ ...person }), log: (m: string) => { logs.push(m); } };
  const t = await startFlowd(home, { agterm: new FakeAgterm().addSession("S1", "S2"), ...opts });
  before(t.agterm);
  await t.f.submit({ type: "run.start", data: { process: "p", bind: { pm: "S1" } }, source: "test" });
  await settle(t.f);
  const at = { f: t.f, clock: t.clock };
  return {
    agterm: t.agterm, logs, at, person,
    async pass(ms: number) { at.clock.t += ms; await settle(at.f); await at.f.tickNow(); await settle(at.f); },
    async restart() {
      const now = at.clock.t;
      await at.f.close();
      const n = await startFlowd(home, { agterm: t.agterm, ...opts });
      n.clock.t = now;
      Object.assign(at, { f: n.f, clock: n.clock });
      await settle(n.f);
    },
    sum: () => at.f.runSummary(at.f.store.getRun("p#1")!),
    banners: () => t.agterm.calls.filter((c) => c.startsWith("banner ")),
    escapes: () => t.agterm.calls.filter((c) => c === 'press S1 "\\u001b"').length,
  };
}

test("a preview nobody touched for 10 minutes is left with one Escape and the line goes out; nobody is called", async () => {
  const t = await run((a) => { a.boxes.set("S1", preview()); });
  t.agterm.onPress = (s) => { t.agterm.boxes.set(s, EMPTY); };
  await t.pass(10 * MIN - 1);
  assert.deepEqual([t.escapes(), t.agterm.typed()], [0, []]);
  await t.pass(1);
  assert.deepEqual([t.escapes(), t.agterm.typed().length, t.sum().needsYou, t.banners()], [1, 1, false, []]);
  assert.ok(t.logs.some((l) => /a file preview untouched for 10 min in S1: pressed Escape, the line goes out/.test(l)), t.logs.join("\n"));
  await t.at.f.close();
});

test("the caret moved in the preview at minute 9: at 10 the person is called, and Escape waits for an untouched screen", async () => {
  const t = await run((a) => { a.boxes.set("S1", preview()); });
  await t.pass(9 * MIN);
  t.agterm.boxes.set("S1", preview({ caret: [3, 1] }));
  await t.pass(0);
  await t.pass(MIN);
  assert.deepEqual([t.escapes(), t.sum().needsYou, t.sum().lineHeld?.reason, t.banners().length], [0, true, "preview", 1]);
  t.agterm.onPress = (s) => { t.agterm.boxes.set(s, EMPTY); };
  await t.pass(9 * MIN);
  assert.deepEqual([t.escapes(), t.agterm.typed().length, t.sum().needsYou, t.sum().lineHeld], [1, 1, false, null]);
  await t.at.f.close();
});

test("no Escape over a comment begun there; one that changes nothing is not repeated; a draft behind the preview stays", async () => {
  const comment = await run((a) => { a.boxes.set("S1", preview({ leave: false })); });
  await comment.pass(10 * MIN);
  await comment.pass(30 * MIN);
  assert.deepEqual([comment.escapes(), comment.agterm.typed(), comment.sum().needsYou], [0, [], true]);
  await comment.at.f.close();
  const deaf = await run((a) => { a.boxes.set("S1", preview()); });
  await deaf.pass(10 * MIN);
  await deaf.pass(30 * MIN);
  assert.deepEqual([deaf.escapes(), deaf.agterm.typed(), deaf.sum().needsYou], [1, [], true]);
  await deaf.at.f.close();
  const draft = await run((a) => { a.boxes.set("S1", preview()); });
  draft.agterm.onPress = (s, k) => { if (k === "\x1b") draft.agterm.boxes.set(s, draftBox(["mine"])); };
  await draft.pass(10 * MIN);
  assert.deepEqual([draft.escapes(), draft.agterm.typed(), draft.agterm.boxes.get("S1")!.rows, draft.sum().needsYou], [1, [], ["mine"], true]);
  await draft.at.f.close();
});

test("a line held for 10 minutes calls the person once, over a restart too, and the run goes on when it is out", async () => {
  const t = await run(covered(true));
  await t.pass(10 * MIN - 1);
  assert.deepEqual([t.sum().needsYou, t.banners()], [false, []]);
  await t.pass(1);
  assert.equal(t.sum().needsYou, true);
  assert.match(t.banners().join(), /banner S1 .*flows cannot write to pm: a window is open over its terminal/);
  const since = t.sum().lineHeld!.since;
  await t.restart();
  await t.pass(MIN);
  assert.deepEqual([t.sum().needsYou, t.sum().lineHeld!.since, t.banners().length], [true, since, 1]);
  covered(false)(t.agterm);
  await t.pass(2_000);
  assert.deepEqual([t.sum().needsYou, t.sum().lineHeld, t.agterm.typed().length], [false, null, 1]);
  await t.at.f.submit(status("active"));
  await t.pass(20 * MIN);
  assert.equal(t.banners().length, 1, "the repeat went with the call");
  assert.deepEqual(chatLog(), []);
  await t.at.f.close();
});

test("the line's clock goes on when what holds it changes, and starts over with a turn of the agent", async () => {
  const t = await run((a) => { a.boxes.set("S1", preview()); });
  await t.pass(9 * MIN);
  await t.at.f.submit(status("blocked"));
  await t.pass(MIN);
  assert.deepEqual([t.sum().needsYou, t.sum().lineHeld?.reason], [true, "asks"]);
  await t.at.f.submit(status("active"));
  await t.pass(0);
  assert.equal(t.sum().needsYou, false);
  covered(true)(t.agterm);
  await t.at.f.submit(status("completed"));
  await t.pass(0);
  await t.pass(9 * MIN);
  assert.equal(t.sum().needsYou, false);
  await t.pass(MIN);
  assert.deepEqual([t.sum().needsYou, t.sum().lineHeld?.reason], [true, "covered"]);
  await t.at.f.close();
});

test("an agent that asks in its terminal for 10 minutes calls the person; its answer ends that, with no line in between", async () => {
  const t = await run();
  await t.at.f.submit(status("active"));
  await t.pass(60 * MIN);
  assert.equal(t.sum().needsYou, false, "long work is no stop");
  await t.at.f.submit(status("blocked"));
  t.agterm.sessions[0].status = "blocked";
  await t.pass(10 * MIN - 1);
  assert.equal(t.sum().needsYou, false);
  await t.pass(1);
  assert.deepEqual([t.sum().needsYou, t.sum().lineHeld?.reason, t.banners().length], [true, "asks", 1]);
  await t.restart();
  assert.deepEqual([t.sum().needsYou, t.banners().length], [true, 1]);
  t.at.f.store.enqueue("p#1", "pm", "a ping", null, t.at.clock.t); // a line that comes to it now is the same stop
  await t.pass(11 * MIN);
  assert.equal(t.banners().filter((b) => !b.endsWith("sound")).length, 1);
  await t.at.f.submit(status("active"));
  await t.pass(0);
  assert.deepEqual([t.sum().needsYou, t.sum().current, t.at.f.store.openCalls()], [false, "b", []]);
  await t.at.f.close();
});

test("a question answered while flowd was down is over at the next start", async () => {
  const t = await run();
  await t.at.f.submit(status("active"));
  await t.at.f.submit(status("blocked"));
  await t.pass(10 * MIN);
  assert.equal(t.sum().needsYou, true);
  t.agterm.sessions[0].status = "active";
  await t.restart();
  assert.equal(t.sum().needsYou, false);
  await t.at.f.close();
});

test("another session's question is not this agent's", async () => {
  const t = await run();
  await t.at.f.submit(status("active"));
  await t.at.f.submit(status("blocked", "S1:right"));
  await t.pass(20 * MIN);
  assert.equal(t.sum().needsYou, false);
  await t.at.f.close();
});

test("the agent's own question stays what the run waits with, and there is no second call", async () => {
  const t = await run();
  await t.at.f.submit(status("active"));
  assert.equal((await t.at.f.wait({ session: "S1", note: "the plan?", human: true })).error, undefined);
  await t.at.f.submit(status("blocked"));
  t.at.f.store.enqueue("p#1", "pm", "a ping", null, t.at.clock.t);
  await t.pass(12 * MIN);
  assert.deepEqual([t.sum().needsYou, t.sum().lineHeld, t.banners().length], [true, null, 1]);
  assert.match(t.banners()[0], /the plan\?/);
  await t.at.f.close();
});

test("their answer that does not arrive is told; once it does, the question it answers is not called again", async () => {
  const t = await run();
  await t.at.f.submit(status("active"));
  await t.at.f.wait({ session: "S1", note: "the plan?", human: true });
  await t.at.f.submit(status("completed"));
  covered(true)(t.agterm);
  t.at.f.store.enqueue("p#1", "pm", "yes", null, t.at.clock.t, true);
  await t.pass(2_000); // lines to one session are 2 s apart
  await t.pass(10 * MIN);
  assert.equal(t.sum().lineHeld?.reason, "covered");
  assert.equal(t.banners().length, 2);
  assert.match(t.banners()[1], /a window is open over its terminal/);
  covered(false)(t.agterm);
  await t.pass(2_000);
  assert.deepEqual([t.agterm.typed().at(-1), t.sum().lineHeld, t.banners().length], ["type S1 yes", null, 2]);
  await t.at.f.close();
});

test("a stopped run is stuck no more", async () => {
  const t = await run(covered(true));
  await t.pass(10 * MIN);
  await t.at.f.submit({ type: "run.stop", run: "p#1", data: {}, source: "ui" });
  await t.pass(0);
  assert.deepEqual([t.sum().needsYou, t.at.f.store.getRun("p#1")!.stuck, t.at.f.store.openCalls()], [false, undefined, []]);
  await t.at.f.close();
});

test("a call still to be repeated or sent says what holds the run now, and is not a new call", async () => {
  const t = await run((a) => { a.boxes.set("S1", preview({ leave: false })); });
  await t.pass(10 * MIN);
  const call = () => t.at.f.store.call("p#1")!;
  const first = call();
  assert.match(first.note, /file preview/);
  await t.at.f.submit(status("blocked"));
  await t.pass(1);
  assert.equal(t.sum().lineHeld?.reason, "asks");
  assert.deepEqual([call().key, call().bannered, call().created], [first.key, first.bannered, first.created]);
  for (const words of [call().note, call().text]) assert.match(words, /pm waits for an answer in its terminal/);
  assert.equal(t.banners().length, 1);
  await t.pass(16 * MIN);
  assert.equal(t.banners().length, 2);
  assert.match(t.banners()[1], /pm waits for an answer in its terminal \| sound$/);
  // the person leaves: the message kept for the messenger has the same words
  const away = await run((a) => { a.boxes.set("S1", preview({ leave: false })); });
  await away.pass(10 * MIN);
  await away.at.f.submit(status("blocked"));
  away.person.idleMs = 5 * MIN;
  await away.pass(MIN);
  await away.pass(MIN);
  const posts = chatLog().filter((c) => c.startsWith("post "));
  assert.equal(posts.length, 1);
  assert.match(posts[0], /pm waits for an answer in its terminal/);
  await t.at.f.close();
  await away.at.f.close();
});

test("a turn too short for any flush to see starts every clock over, before the run is stuck and after", async () => {
  const turn = async (t: Awaited<ReturnType<typeof run>>) => {
    await t.at.f.submit(status("active"));
    t.at.clock.t += 200;
    await t.at.f.submit(status("completed"));
  };
  const open = await run((a) => { a.boxes.set("S1", preview()); });
  await open.pass(9 * MIN);
  await turn(open);
  await open.pass(MIN);
  assert.deepEqual([open.escapes(), open.sum().needsYou], [0, false]);
  await open.pass(9 * MIN);
  assert.equal(open.escapes(), 1);
  await open.at.f.close();
  const over = await run(covered(true));
  await over.pass(9 * MIN);
  await turn(over);
  await over.pass(MIN);
  assert.equal(over.sum().needsYou, false);
  await over.pass(9 * MIN);
  assert.equal(over.sum().needsYou, true);
  const since = over.sum().lineHeld!.since;
  await turn(over);
  await over.pass(0);
  assert.equal(over.sum().needsYou, false, "what was kept with the run does not bring the old clock back");
  await over.pass(10 * MIN);
  assert.ok(over.sum().lineHeld!.since > since);
  assert.equal(over.banners().length, 2, "another stop is another call");
  await over.at.f.close();
});
