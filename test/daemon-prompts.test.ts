import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeAgterm, makeHome, proc, settle, startFlowd, STEP_FILES } from "./daemon-helpers.ts";
import { dialog } from "./prompt-screens.ts";

const TASK = proc("  - {step: b, role: pm}\n  - {inner: true, role: pm}\n  - {step: c, role: pm}\n", "remark: b\nmax_runs: 5\n", "work");
const CODEX = { "processes/cx.yaml": TASK["processes/work.yaml"].replace("spawn: claude", "spawn: codex") };
const HOME = { ...STEP_FILES, ...TASK, ...CODEX, ...proc("  - {step: b, role: pm}\n", "", "plain") };
const READ = dialog(), DELETE = dialog({ title: "Notes — Delete Notes" });
const DOWN = 'press S9 "\\u001b[B"', ENTER = 'press S9 "\\r"';

async function at({ process = "work", autopilot = true, screen = READ, home = makeHome(HOME), agterm = new FakeAgterm() } = {}) {
  const s = await startFlowd(home, { agterm });
  agterm.addSession("S9");
  await s.f.submit({ type: "run.start", data: { process, bind: { pm: "S9" } }, source: "ui" });
  await settle(s.f);
  const id = `${process}#1`;
  if (autopilot) await s.f.setAutopilot(id, true);
  await status(s, "active");
  await status(s, "blocked");
  const t = { ...s, id, home, keys: () => agterm.calls.filter((c) => c.startsWith("press ")) };
  show(t, screen);
  return t;
}
type T = Awaited<ReturnType<typeof at>>;
const status = (t: Pick<T, "f">, s: string) => t.f.submit({ type: "agterm.status", data: { session: "S9", status: s }, source: "agterm" });
/** What the terminal shows, and how a dialog in it takes keys: Down moves to No, Enter brings the next screen. */
function show(t: Pick<T, "agterm">, screen: string, next: string[] = ["❯ "], o: { deaf?: number } = {}) {
  const s = t.agterm.screens, left = [...next];
  let deaf = o.deaf ?? 0;
  s.set("S9", screen);
  t.agterm.onPress = (_, k) => {
    if (deaf-- > 0) return;
    if (k === "\r") s.set("S9", left.shift() ?? "❯ ");
    else if (k === "\x1b[B") s.set("S9", s.get("S9")!.replace("❯ 1. Yes", "  1. Yes").replace("  2. No", "❯ 2. No"));
  };
}
const tick = async (t: Pick<T, "f">) => { await t.f.tickNow(); await settle(t.f); };
const answers = (t: T, root = t.id) => t.f.store.prompts(root).map((p) => `${p.tool}: ${p.answer}`);
const shown = (t: T) => (t.f.show({ session: "S9" }) as { text: string }).text;

test("on autopilot a read is allowed once, and the report's step is told of it", async () => {
  const t = await at();
  await tick(t);
  assert.deepEqual([t.keys(), answers(t)], [[ENTER], ["Notes — Read All Comments: yes"]]);
  await tick(t);
  assert.equal(t.keys().length, 1);
  assert.match(shown(t), /answered without the person, .*\n- \S+Z Notes — Read All Comments: allowed\n/);
  await t.f.setAutopilot(t.id, false);
  assert.match(shown(t), /Read All Comments: allowed/, "also once it is off");
  await t.f.close();
});

test("a deletion is refused, and the agent told to go on without it", async () => {
  const t = await at({ screen: DELETE });
  await tick(t);
  assert.deepEqual([t.keys(), answers(t)], [[DOWN, ENTER], ["Notes — Delete Notes: no"]]);
  assert.equal(t.f.store.sessionStatus("S9"), "blocked", "agterm says itself when the turn is over");
  await status(t, "idle");
  t.clock.t += 60_000;
  await settle(t.f);
  assert.equal(t.agterm.typed().filter((c) => c.includes('flowd answered No to "Notes — Delete Notes"')).length, 1);
  await t.f.close();
});

test("another question right after a No: the turn has not ended, nothing is typed, and the next read is answered", async () => {
  const t = await at();
  const rule = dialog({ extra: ["", " Rule mcp__notes__read from project local settings says to ask.", " /permissions to update rules"] });
  show(t, DELETE, [rule]);
  await tick(t);
  t.clock.t += 60_000;
  await tick(t);
  assert.deepEqual([t.keys(), t.f.store.sessionStatus("S9"), t.agterm.typed().filter((c) => c.includes("answered No"))], [[DOWN, ENTER], "blocked", []]);
  show(t, READ);
  await tick(t);
  assert.deepEqual(answers(t), ["Notes — Delete Notes: no", "Notes — Read All Comments: yes"]);
  await t.f.close();
});

test("a step that has moved on by the time the No is taken gets no line about it", async () => {
  const t = await at();
  show(t, DELETE);
  const press = t.agterm.press.bind(t.agterm);
  t.agterm.press = async (s, k) => { await press(s, k); if (k === "\r") await t.f.submit({ type: "entry.report", data: { run: t.id, entry: "b", outcome: "done", by: "human" }, source: "ui" }); };
  await tick(t);
  await status(t, "idle");
  t.clock.t += 60_000;
  await settle(t.f);
  assert.deepEqual([answers(t), t.agterm.typed().filter((c) => c.includes("answered No"))], [["Notes — Delete Notes: no"], []]);
  await t.f.close();
});

test("a zmx session, which has no hook for it, is free once its input box is back after a No", async () => {
  const zmx = new FakeAgterm();
  const home = makeHome({ ...HOME, "processes/work.yaml": TASK["processes/work.yaml"].replace("cwd: /tmp\n", "cwd: /tmp\nterminal: zmx\n") });
  const s = await startFlowd(home, { zmx });
  zmx.addSession("zmx:a");
  const bound = await s.f.submit({ type: "run.start", data: { process: "work", bind: { pm: "zmx:a" } }, source: "ui" });
  assert.equal(bound.error, undefined);
  await settle(s.f);
  await s.f.setAutopilot("work#1", true);
  const claude = (event: string) => s.f.submit({ type: "claude.status", data: { session: "zmx:a", event }, source: "claude" });
  await claude("active");
  await claude("blocked");
  const rule = "─".repeat(40), box = `${rule}\n❯ \n${rule}\n  ready`;
  zmx.screens.set("zmx:a", DELETE);
  let after = 0;
  zmx.onPress = (_, k) => {
    if (k === "\x1b[B") zmx.screens.set("zmx:a", dialog({ title: "Notes — Delete Notes", selected: 2 }));
    else { zmx.screens.set("zmx:a", "…"); after = 1; }
  };
  const text = zmx.text.bind(zmx);
  zmx.text = async (x) => { if (after && ++after === 4) zmx.screens.set("zmx:a", box); return text(x); };
  await s.f.tickNow();
  await settle(s.f);
  assert.equal(s.f.store.sessionStatus("zmx:a"), "idle");
  s.clock.t += 60_000;
  await settle(s.f);
  assert.equal(zmx.typed().filter((c) => c.includes("answered No")).length, 1);
  await s.f.close();
});

test("a lost Down never becomes a Yes", async () => {
  const t = await at();
  show(t, DELETE, undefined, { deaf: 1 });
  await tick(t);
  assert.deepEqual([t.keys(), answers(t)], [[DOWN, DOWN, ENTER], ["Notes — Delete Notes: no"]]);
  await t.f.close();
  const u = await at();
  show(u, DELETE, undefined, { deaf: 99 });
  await tick(u);
  await tick(u);
  assert.deepEqual([u.keys(), answers(u)], [[DOWN, DOWN, DOWN], []], "left to the person");
  await u.f.close();
});

test("a dialog that stays gets three Enters in all; another one is answered again", async () => {
  const t = await at();
  show(t, READ, undefined, { deaf: 99 });
  await tick(t);
  await tick(t);
  assert.deepEqual([t.keys().length, answers(t)], [3, []]);
  show(t, dialog({ input: ' topic: "milk"' }));
  await tick(t);
  assert.deepEqual([t.keys().length, answers(t).length], [4, 1]);
  await t.f.close();
});

test("two questions in a row, with no event between them", async () => {
  const t = await at();
  show(t, READ, [dialog({ title: "Notes — List Files" }), "❯ "]);
  await tick(t);
  await tick(t);
  assert.deepEqual(answers(t), ["Notes — Read All Comments: yes", "Notes — List Files: yes"]);
  await t.f.close();
});

test("no key where the question is the person's", async () => {
  const cases: [string, Parameters<typeof at>[0]][] = [
    ["autopilot is off", { autopilot: false }], ["not a task", { process: "plain" }], ["Codex", { process: "cx" }],
    ["unclear what it does", { screen: dialog({ title: "Search — Execute SQL" }) }],
    ["a permission rule", { screen: dialog({ extra: ["", " Rule mcp__notes__read from project local settings says to ask.", " /permissions to update rules"] }) }],
    ["the person is on No", { screen: dialog({ selected: 2 }) }], ["another screen", { screen: "❯ " }],
  ];
  for (const [why, o] of cases) {
    const t = await at(o);
    await tick(t);
    assert.deepEqual(t.keys(), [], why);
    await t.f.close();
  }
});

test("an agent that is not at a question, a paused run and flows switched off get no key", async () => {
  for (const change of [(t: T) => status(t, "completed"), (t: T) => t.f.submit({ type: "run.pause", run: t.id, data: {}, source: "ui" }), (t: T) => t.f.turnOff()]) {
    const t = await at();
    await change(t);
    t.agterm.calls.length = 0;
    await tick(t);
    assert.deepEqual(t.keys().filter((k) => k === ENTER), []);
    await t.f.close();
  }
});

test("what changes between the two readings stops the key: the switch, the step, the screen", async () => {
  const changes: ((t: T) => Promise<unknown> | void)[] = [
    (t) => t.f.setAutopilot(t.id, false),
    (t) => t.f.submit({ type: "entry.report", data: { run: t.id, entry: "b", outcome: "done", by: "human" }, source: "ui" }),
    (t) => { t.agterm.screens.set("S9", dialog({ input: ' topic: "milk"' })); },
  ];
  for (const change of changes) {
    const t = await at();
    const text = t.agterm.text.bind(t.agterm);
    let reads = 0;
    t.agterm.text = async (s) => { if (++reads === 2) await change(t); return text(s); };
    await tick(t);
    assert.ok(reads >= 2);
    assert.deepEqual(t.keys(), [], String(change));
    await t.f.close();
  }
});

test("ticks that overlap a slow terminal press one key", async () => {
  const t = await at();
  const text = t.agterm.text.bind(t.agterm);
  t.agterm.text = async (s) => { await new Promise((r) => setTimeout(r, 15)); return text(s); };
  await Promise.all([t.f.tickNow(), t.f.tickNow(), t.f.tickNow()]);
  await settle(t.f);
  assert.deepEqual(t.keys(), [ENTER]);
  await t.f.close();
});

test("switched on over the question, and after a restart of flowd, it is answered", async () => {
  const t = await at({ autopilot: false });
  await tick(t);
  assert.deepEqual(t.keys(), []);
  await t.f.setAutopilot(t.id, true);
  t.agterm.sessions.find((s) => s.id === "S9")!.status = "blocked";
  await t.f.close();
  const again = await startFlowd(t.home, { agterm: t.agterm });
  await tick(again);
  assert.deepEqual(t.keys(), [ENTER]);
  await again.f.close();
});

test("in a nested run it is answered too, and kept with the task", async () => {
  const t = await at({ screen: "❯ " });
  await t.f.submit({ type: "entry.report", data: { session: "S9", outcome: "done" }, source: "cli" });
  await settle(t.f);
  await t.f.submit({ type: "run.start", data: { process: "plain", bind: { pm: "S9" } }, source: "ui" });
  await settle(t.f);
  assert.equal(t.f.store.getRun("plain#1")?.parent?.run, "work#1");
  await status(t, "active");
  await status(t, "blocked");
  show(t, READ);
  await tick(t);
  assert.deepEqual([t.keys(), answers(t)], [[ENTER], ["Notes — Read All Comments: yes"]]);
  await t.f.setAutopilot("work#1", false);
  assert.match((t.f.show({ run: "work#1", entry: "c" }) as { text: string }).text, /Read All Comments: allowed/);
  await t.f.close();
});
