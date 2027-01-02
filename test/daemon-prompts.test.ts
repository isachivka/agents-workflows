import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FakeAgterm, makeHome, proc, settle, startFlowd, STEP_FILES } from "./daemon-helpers.ts";
import { dialog } from "./prompt-screens.ts";
import type { Store } from "../src/store.ts";
import type { InboxMessage } from "../src/types.ts";

const TASK = proc("  - {step: b, role: pm}\n  - {inner: true, role: pm}\n  - {step: c, role: pm}\n", "remark: b\nmax_runs: 5\n", "work");
const CODEX = { "processes/cx.yaml": TASK["processes/work.yaml"].replace("spawn: claude", "spawn: codex") };
const HOME = { ...STEP_FILES, ...TASK, ...CODEX, ...proc("  - {step: b, role: pm}\n", "", "plain") };
const READ = dialog(), DELETE = dialog({ title: "Notes — Delete Notes" });
/** the form a deletion is seen in live: No first */
const PLAIN = dialog({ title: "Notes — Delete Notes", plain: true });
const WORDS = "Delete one of the two notes about tea";
const DOWN = 'press S9 "\\u001b[B"', ENTER = 'press S9 "\\r"';

type Verdict = "asked" | "not_asked" | "unclear" | "broken" | "wait";
/** The model's stand-in: its nth call gives the nth answer (the last one from then on); "wait" holds on until `go` is there, then says asked. */
function judge(home: string, answers: Verdict[]) {
  const log = join(home, "judge.log"), go = join(home, "go");
  const code = `const fs = require("fs"); let s = ""; process.stdin.on("data", (d) => s += d).on("end", () => {
    fs.appendFileSync(${JSON.stringify(log)}, s + "\\n");
    const n = fs.readFileSync(${JSON.stringify(log)}, "utf8").trim().split("\\n").length, all = ${JSON.stringify(answers)}, a = all[Math.min(n, all.length) - 1];
    const say = (answer) => console.log(JSON.stringify({ structured_output: { answer } }));
    if (a === "broken") process.exit(1);
    if (a !== "wait") return say(a);
    const t = setInterval(() => { if (fs.existsSync(${JSON.stringify(go)})) { clearInterval(t); say("asked"); } }, 5);
  });`;
  return {
    argv: [process.execPath, "-e", code], go: () => writeFileSync(go, ""),
    calls: (): { request: { text: string }[]; allowed: { call: string }[]; call: string }[] => existsSync(log) ? readFileSync(log, "utf8").split("\n").slice(0, -1).map((l) => JSON.parse(l)) : [],
  };
}

async function at({ process = "work", autopilot = true, screen = READ, home = makeHome(HOME), agterm = new FakeAgterm(), words = WORDS as string | null, verdicts = ["not_asked"] as Verdict[] } = {}) {
  const j = judge(home, verdicts);
  const s = await startFlowd(home, { agterm, askedCommand: j.argv });
  agterm.addSession("S9");
  await s.f.submit({ type: "run.start", data: { process, bind: { pm: "S9" } }, source: "ui" });
  await settle(s.f);
  const id = `${process}#1`;
  if (autopilot) await s.f.setAutopilot(id, true);
  if (words) routed(s.f.store, words, id);
  await status(s, "active");
  await status(s, "blocked");
  const t = { ...s, id, home, j, keys: () => agterm.calls.filter((c) => c.startsWith("press ")) };
  show(t, screen);
  return t;
}
/** The person's words, as the router passed them to a run. */
const routed = (store: Store, text: string, run: string | null, state: InboxMessage["state"] = "started", at = 1_000_000) =>
  store.routeMessage(store.addMessage(text, at), { state, run, note: "the router's note", answer: null });
type T = Awaited<ReturnType<typeof at>>;
const status = (t: Pick<T, "f">, s: string) => t.f.submit({ type: "agterm.status", data: { session: "S9", status: s }, source: "agterm" });
/** What the terminal shows, and how a dialog in it takes keys: Down moves to the other answer, Enter brings the next screen. */
function show(t: Pick<T, "agterm">, screen: string, next: string[] = ["❯ "], o: { deaf?: number } = {}) {
  const s = t.agterm.screens, left = [...next];
  let deaf = o.deaf ?? 0;
  s.set("S9", screen);
  t.agterm.onPress = (_, k) => {
    if (deaf-- > 0) return;
    if (k === "\r") s.set("S9", left.shift() ?? "❯ ");
    else if (k === "\x1b[B") s.set("S9", s.get("S9")!.replace(/^ (❯| ) (1\. Yes|2\. No|Yes|No)$/gm, (_, m, l) => ` ${m === "❯" ? " " : "❯"} ${l}`));
  };
}
const tick = async (t: Pick<T, "f">) => { await t.f.tickNow(); await settle(t.f); };
const until = async (yes: () => boolean) => { for (let i = 0; !yes(); i++) { assert.ok(i < 600, "it did not happen in 3 s"); await new Promise((r) => setTimeout(r, 5)); } };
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

test("a deletion nobody asked for is refused, and the agent told to go on without it", async () => {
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
  const s = await startFlowd(home, { zmx, askedCommand: judge(home, ["not_asked"]).argv });
  zmx.addSession("zmx:a");
  const bound = await s.f.submit({ type: "run.start", data: { process: "work", bind: { pm: "zmx:a" } }, source: "ui" });
  assert.equal(bound.error, undefined);
  await settle(s.f);
  await s.f.setAutopilot("work#1", true);
  routed(s.f.store, WORDS, "work#1");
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
    ["a claude.ai connector", { screen: dialog({ title: "claude.ai Notes — Delete Notes" }), verdicts: ["asked"] }],
    ["the person wrote nothing flowd knows of", { screen: DELETE, words: null, verdicts: ["asked"] }],
    ["a permission rule", { screen: dialog({ extra: ["", " Rule mcp__notes__read from project local settings says to ask.", " /permissions to update rules"] }) }],
    ["the person is on No", { screen: dialog({ selected: 2 }) }],
    ["the person is on No of a deletion", { screen: dialog({ title: "Notes — Delete Notes", selected: 2 }) }],
    ["the person is on Yes in the other form", { screen: dialog({ title: "Notes — Delete Notes", plain: true, selected: 2 }), verdicts: ["asked"] }], ["another screen", { screen: "❯ " }],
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

test("what the person asked for is allowed, once, also a deletion and in the form with No first", async () => {
  for (const [screen, keys] of [[PLAIN, [DOWN, ENTER]], [DELETE, [ENTER]]] as const) {
    const t = await at({ screen, verdicts: ["asked"] });
    await tick(t);
    assert.deepEqual([t.keys(), answers(t)], [keys, ["Notes — Delete Notes: yes"]]);
    const [q] = t.j.calls();
    assert.deepEqual([q.request.map((r) => r.text), q.allowed], [[WORDS], []]);
    assert.match(q.call, /^Notes — Delete Notes\n topic: "tea"\n/);
    await t.f.close();
  }
});

test("in the form with No first a refusal is Enter alone", async () => {
  const t = await at({ screen: PLAIN });
  await tick(t);
  assert.deepEqual([t.keys(), answers(t)], [[ENTER], ["Notes — Delete Notes: no"]]);
  await t.f.close();
});

test("an edit is checked too, and the next check is told what was allowed", async () => {
  const t = await at({ screen: dialog({ title: "Notes — Update Page" }), verdicts: ["asked", "not_asked"] });
  await tick(t);
  show(t, PLAIN);
  await tick(t);
  assert.deepEqual(answers(t), ["Notes — Update Page: yes", "Notes — Delete Notes: no"]);
  assert.deepEqual(t.j.calls().map((c) => c.allowed.map((a) => a.call.split("\n")[0])), [[], ["Notes — Update Page"]]);
  await t.f.close();
});

test("unclear or a failed check: no key, and not asked again until the person writes", async () => {
  for (const first of ["unclear", "broken"] as const) {
    const t = await at({ screen: PLAIN, verdicts: [first, "asked"] });
    for (let i = 0; i < 3; i++) await tick(t);
    assert.deepEqual([t.keys(), t.j.calls().length], [[], 1], first);
    await t.f.message(t.id, "Yes, the second one");
    await tick(t);
    assert.deepEqual([answers(t), t.j.calls()[1].request.map((r) => r.text)], [["Notes — Delete Notes: yes"], [WORDS, "Yes, the second one"]]);
    await t.f.close();
  }
});

test("what the person takes back while it is checked, or between Down and Enter, is not allowed", async () => {
  const t = await at({ screen: PLAIN, verdicts: ["wait", "not_asked"] });
  await t.f.tickNow();
  await until(() => t.j.calls().length > 0);
  await t.f.message(t.id, "Do not delete anything");
  t.j.go();
  await settle(t.f);
  await tick(t);
  assert.deepEqual(answers(t), ["Notes — Delete Notes: no"]);
  await t.f.close();

  const u = await at({ screen: PLAIN, verdicts: ["asked", "unclear"] });
  const press = u.agterm.press.bind(u.agterm);
  u.agterm.press = async (s, k) => { await press(s, k); if (k === "\x1b[B") await u.f.message(u.id, "Do not delete anything"); };
  await tick(u);
  await tick(u);
  assert.deepEqual([u.keys(), answers(u)], [[DOWN], []]);
  await u.f.close();
});

test("another dialog by the time the check is done gets its own", async () => {
  const t = await at({ screen: PLAIN, verdicts: ["wait", "not_asked"] });
  await t.f.tickNow();
  await until(() => t.j.calls().length > 0);
  show(t, dialog({ title: "Notes — Delete Notes", plain: true, input: ' topic: "milk"' }));
  t.j.go();
  await settle(t.f);
  await tick(t);
  assert.deepEqual([t.keys(), answers(t)], [[ENTER], ["Notes — Delete Notes: no"]]);
  assert.match(t.j.calls()[1].call, /milk/);
  await t.f.close();
});

test("the same dialog right after a Yes may be a second call: no second Enter", async () => {
  const t = await at({ screen: PLAIN, verdicts: ["asked"] });
  show(t, PLAIN, [PLAIN, PLAIN]);
  for (let i = 0; i < 3; i++) await tick(t);
  assert.deepEqual([t.keys(), answers(t)], [[DOWN, ENTER], ["Notes — Delete Notes: yes"]]);
  await t.f.close();
});

test("agterm takes flowd's own Down for the person's answer: the dialog is still there, so it is still answered", async () => {
  for (const [screen, verdict, want] of [[PLAIN, "asked", "yes"], [DELETE, "not_asked", "no"]] as const) for (const deaf of [0, 1]) {
    const t = await at({ screen, verdicts: [verdict] });
    show(t, screen, undefined, { deaf });
    const press = t.agterm.press.bind(t.agterm);
    t.agterm.press = async (s, k) => { await press(s, k); await status(t, "idle"); };
    await tick(t);
    assert.deepEqual([t.keys(), answers(t)], [[...Array(deaf + 1).fill(DOWN), ENTER], [`Notes — Delete Notes: ${want}`]]);
    await t.f.close();
  }
});

test("no line is typed into a dialog, which would take it for an answer: neither between flowd's keys nor after somebody's", async () => {
  for (const verdict of ["asked", "not_asked"] as const) {
    const t = await at({ screen: PLAIN, verdicts: [verdict] });
    if (verdict === "not_asked") show(t, DELETE);
    const press = t.agterm.press.bind(t.agterm);
    const during: string[] = [];
    t.f.store.enqueue(t.id, "pm", "the next line", null, t.clock.t, false);
    t.agterm.press = async (s, k) => {
      await press(s, k);
      if (k !== "\x1b[B") return;
      await status(t, "idle");
      t.clock.t += 60_000;
      await t.f.flush();
      during.push(...t.agterm.typed().filter((c) => c.includes("the next line")));
    };
    await tick(t);
    assert.deepEqual([t.keys(), during, answers(t).length], [[DOWN, ENTER], [], 1], verdict);
    await status(t, "idle");
    t.clock.t += 60_000;
    await settle(t.f);
    assert.ok(t.agterm.typed().some((c) => c.includes("the next line")), "it goes out once the dialog is gone");
    await t.f.close();
  }
  const u = await at({ screen: dialog({ extra: [" Hook PreToolUse requires confirmation"] }) });
  u.f.store.enqueue(u.id, "pm", "the next line", null, u.clock.t, false);
  await status(u, "idle"); // the person pressed a key in it
  u.clock.t += 60_000;
  await settle(u.f);
  await u.f.flush();
  assert.deepEqual(u.agterm.typed().filter((c) => c.includes("the next line")), []);
  await u.f.close();
});

test("an answer checked for a dialog the person has dealt with is not used for the same call again", async () => {
  const t = await at({ screen: PLAIN, verdicts: ["wait", "not_asked"] });
  await t.f.tickNow();
  await until(() => t.j.calls().length > 0);
  for (const s of ["idle", "active", "blocked"]) await status(t, s); // they allowed it; the agent makes the same call once more
  t.j.go();
  await settle(t.f);
  await tick(t);
  assert.deepEqual([t.keys(), answers(t)], [[ENTER], ["Notes — Delete Notes: no"]]);
  await t.f.close();
});

test("a question of another kind right after flowd's Enter waits for the person", async () => {
  const t = await at();
  show(t, READ, [dialog({ extra: [" Hook PreToolUse requires confirmation"] })]);
  const press = t.agterm.press.bind(t.agterm);
  t.agterm.press = async (s, k) => { await press(s, k); await status(t, "idle"); };
  await tick(t);
  assert.deepEqual([t.keys(), t.f.store.sessionStatus("S9")], [[ENTER], "blocked"]);
  await t.f.close();
});

test("switched off over a dialog: Esc until it is gone, and no line into one that stays", async () => {
  for (const deaf of [1, 99]) {
    const t = await at({ autopilot: false });
    let left = deaf;
    t.agterm.onPress = (_, k) => { if (k === "\x1b" && left-- <= 0) t.agterm.screens.set("S9", "❯ "); };
    await t.f.turnOff();
    await settle(t.f);
    assert.equal(t.keys().length, deaf === 1 ? 2 : 3);
    assert.equal(t.agterm.typed().filter((c) => c.includes("flows is off")).length, deaf === 1 ? 1 : 0);
    await t.f.close();
  }
});

test("a dialog that flowd leaves after its own key still waits for the person", async () => {
  const t = await at({ screen: PLAIN, verdicts: ["asked"] });
  show(t, PLAIN, [PLAIN]);
  const press = t.agterm.press.bind(t.agterm);
  t.agterm.press = async (s, k) => { await press(s, k); await status(t, "idle"); };
  await tick(t);
  assert.deepEqual([t.keys(), t.f.store.sessionStatus("S9")], [[DOWN, ENTER], "blocked"]);
  await t.f.close();
});

test("a terminal that fails right after a Yes does not get it a second time", async () => {
  for (const [screen, keys] of [[PLAIN, [DOWN, ENTER]], [DELETE, [ENTER]]] as const) for (const broken of ["read", "press"]) {
    const t = await at({ screen, verdicts: ["asked"] });
    show(t, screen, [screen, screen]);
    const press = t.agterm.press.bind(t.agterm), text = t.agterm.text.bind(t.agterm);
    let fail = false;
    t.agterm.press = async (s, k) => { await press(s, k); if (k === "\r") { if (broken === "press") throw new Error("timed out"); fail = true; } };
    t.agterm.text = async (s) => { if (fail) { fail = false; throw new Error("no answer"); } return text(s); };
    for (let i = 0; i < 3; i++) await tick(t);
    assert.deepEqual([t.keys(), answers(t)], [keys, ["Notes — Delete Notes: yes"]], broken);
    show(t, "❯ ");
    await tick(t);
    show(t, screen);
    await tick(t);
    assert.equal(t.j.calls().length, 2, "a later call is checked anew");
    await t.f.close();
  }
});

test("a lost Down never allows, and never refuses, by itself", async () => {
  const t = await at({ screen: PLAIN, verdicts: ["asked"] });
  show(t, PLAIN, undefined, { deaf: 1 });
  await tick(t);
  assert.deepEqual([t.keys(), answers(t)], [[DOWN, DOWN, ENTER], ["Notes — Delete Notes: yes"]]);
  await t.f.close();
});

test("a check under way holds up no other task", async () => {
  const t = await at({ screen: PLAIN, verdicts: ["wait"] });
  t.agterm.addSession("S8");
  await t.f.submit({ type: "run.start", data: { process: "work", bind: { pm: "S8" } }, source: "ui" });
  await settle(t.f);
  await t.f.setAutopilot("work#2", true);
  for (const s of ["active", "blocked"]) await t.f.submit({ type: "agterm.status", data: { session: "S8", status: s }, source: "agterm" });
  t.agterm.screens.set("S8", READ);
  const press = t.agterm.onPress!;
  t.agterm.onPress = (s, k) => { if (s === "S8") t.agterm.screens.set("S8", "❯ "); else press(s, k); };
  await t.f.tickNow();
  await until(() => answers(t, "work#2").length > 0);
  assert.deepEqual([answers(t, "work#2"), t.keys()], [["Notes — Read All Comments: yes"], ['press S8 "\\r"']]);
  t.j.go();
  await t.f.close();
});

test("the person's words: what reached the task, each once, and nothing anyone else wrote", async () => {
  const t = await at({ words: null });
  const old = (text: string, state: InboxMessage["state"], run: string | null) => routed(t.f.store, text, run, state, t.clock.t += 1_000);
  old("the task", "started", t.id);
  old("a remark", "passed", t.id);
  old("take it back", "passed", t.id);
  old("only offered", "offered", t.id);
  old("still with the router", "new", null);
  old("another task", "started", "work#7");
  t.clock.t += 1_000;
  await t.f.message(t.id, "on the page");
  await t.f.submit({ type: "run.set", run: t.id, data: { vars: { ask: "by the agent" } }, source: "cli" });
  show(t, PLAIN);
  await tick(t);
  assert.deepEqual(t.j.calls()[0].request.map((r) => r.text), ["the task", "a remark", "take it back", "on the page"]);
  await t.f.close();
});

test("a remark written on an ended task's page counts as the person's words", async () => {
  const t = await at({ words: null, screen: "❯ " });
  for (const entry of ["b", "inner", "c"]) { await t.f.submit({ type: "entry.report", data: { run: t.id, entry, outcome: "done", by: "human" }, source: "ui" }); await settle(t.f); }
  assert.equal(t.f.store.getRun(t.id)?.status, "done");
  assert.deepEqual(await t.f.remark(t.id, "Delete the second one", t.f.store.ending(t.id)!.id), { run: t.id });
  await settle(t.f);
  await t.f.submit({ type: "role.bind", run: t.id, data: { role: "pm", session: "S9", by: "ui" }, source: "ui" });
  await settle(t.f);
  await status(t, "active");
  await status(t, "blocked");
  show(t, PLAIN);
  await tick(t);
  assert.deepEqual(t.j.calls()[0]?.request.map((r) => r.text), ["Delete the second one"]);
  await t.f.close();
});
