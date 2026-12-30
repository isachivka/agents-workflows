import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { CHAT_ON, STEP_FILES, chatCtx, chatLog, chatNames, makeHome, proc, resetChat, settle, startFlowd } from "./daemon-helpers.ts";

const TWO = proc("  - {step: b, role: pm}\n  - {step: c, role: pm}\n");
const OUTER = proc("  - {step: b, role: pm}\n  - {inner: true, role: pm}\n  - {step: c, role: pm}\n", "", "outer");
const LEAF = proc("  - {step: b, role: pm}\n", "", "leaf");

const start = (process: string, bind: Record<string, string>, extra: Record<string, unknown> = {}) =>
  ({ type: "run.start", data: { process, bind, ...extra }, source: "test" });
const status = (session: string, s: string) => ({ type: "agterm.status", data: { session, status: s }, source: "agterm" });
const done = (session: string) => ({ type: "entry.report", data: { session, outcome: "done" }, source: "cli" });

async function running(files: Record<string, string> = {}) {
  resetChat();
  const home = makeHome({ ...STEP_FILES, ...TWO, ...CHAT_ON, ...files });
  const t = await startFlowd(home);
  t.agterm.addSession("S1");
  await t.f.submit(start("p", { pm: "S1" }, { vars: { title: "Fix the thing" } }));
  await settle(t.f);
  return { ...t, home };
}

test("flow say opens the run's conversation once and posts into it", async () => {
  const { f, home } = await running();
  const file = join(home, "report.html");
  writeFileSync(file, "<p>hi</p>");
  const [a, b] = await Promise.all([f.say({ session: "S1", text: "one" }), f.say({ session: "S1", text: "two", file })]);
  assert.deepEqual([a, b], [{}, {}]);
  assert.deepEqual(chatLog(), ["open p#1 Fix the thing", "post T1 one", `post T1 two +${file}`]);
  assert.deepEqual(f.store.chatOf("p#1"), { adapter: "fakechat", address: "T1" });
  assert.deepEqual(await f.say({ run: "p#1", text: "three" }), {});
  assert.equal(chatLog().at(-1), "post T1 three");
  await f.close();
});

test("a nested run talks in its root run's conversation", async () => {
  resetChat();
  const t = await startFlowd(makeHome({ ...STEP_FILES, ...OUTER, ...LEAF, ...CHAT_ON }));
  t.agterm.addSession("S1");
  await t.f.submit(start("outer", { pm: "S1" }, { inner: ["leaf"] }));
  await settle(t.f);
  await t.f.submit(status("S1", "active"));
  await t.f.submit(done("S1"));
  await settle(t.f);
  assert.equal(t.f.store.runBySession("S1")?.run.id, "leaf#1");
  assert.deepEqual(await t.f.say({ session: "S1", text: "from the leaf" }), {});
  assert.deepEqual(chatLog(), ["open outer#1 ", "post T1 from the leaf"]);
  assert.equal(t.f.store.chatOf("leaf#1"), null);
  await t.f.close();
});

test("flow say is refused without a messenger, without a run, with a missing file; a failing post comes back", async () => {
  resetChat();
  const off = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  assert.deepEqual(await off.f.say({ run: "p#1", text: "x" }), { error: "no chat is set up: add a telegram section to $FLOWS_HOME/plugins.yaml (docs/plugins.md)" });
  await off.f.close();

  const { f, home } = await running();
  assert.deepEqual(await f.say({ session: "S9", text: "x" }), { error: "no open run is bound to this session" });
  assert.deepEqual(await f.say({ run: "p#9", text: "x" }), { error: "no run p#9" });
  assert.deepEqual(await f.say({ session: "S1", text: "x", file: join(home, "nope.html") }), { error: `no file ${join(home, "nope.html")}` });
  assert.deepEqual(chatLog(), []);
  resetChat(true);
  assert.deepEqual(await f.say({ session: "S1", text: "x" }), { error: "fakechat: no rights" });
  assert.equal(f.plugins.status().find((p) => p.name === "fakechat")?.lastError, "no rights");
  await f.close();
});

test("an address another messenger opened is not reused", async () => {
  const { f } = await running();
  f.store.setChat("p#1", "slack", "C1/1.2");
  assert.deepEqual(await f.say({ session: "S1", text: "x" }), {});
  assert.deepEqual(chatLog(), ["open p#1 Fix the thing", "post T1 x"]);
  assert.deepEqual(f.store.chatOf("p#1"), { adapter: "fakechat", address: "T1" });
  await f.close();
});

const HUMAN = proc("  - {step: b, role: pm}\n  - {step: c, role: human}\n", "", "h");

/** The agent does its current step and ends its turn; the next line goes out after the gap. */
async function finishB(t: Awaited<ReturnType<typeof startFlowd>>) {
  await t.f.submit(status("S1", "active"));
  await t.f.submit(done("S1"));
  await t.f.submit(status("S1", "completed"));
  t.clock.t += 17_000;
  await settle(t.f);
}

test("the default waits notice carries the run's PR link", async () => {
  resetChat();
  const t = await startFlowd(makeHome({ ...STEP_FILES, ...HUMAN, ...CHAT_ON }));
  t.agterm.addSession("S1");
  await t.f.submit(start("h", { pm: "S1" }, { vars: { pr: "https://github.com/o/r/pull/7" } }));
  await settle(t.f);
  await finishB(t);
  assert.equal(chatLog().at(-1), "post T1 h#1 waits for you: c\nhttps://github.com/o/r/pull/7");
  await t.f.close();
});

test("a run that comes to need the person says so, opening its conversation; once, not again while it waits", async () => {
  resetChat();
  const t = await startFlowd(makeHome({ ...STEP_FILES, ...HUMAN, ...CHAT_ON }));
  t.agterm.addSession("S1");
  await t.f.submit(start("h", { pm: "S1" }));
  await settle(t.f);
  await finishB(t);
  assert.deepEqual(chatLog(), ["open h#1 ", "post T1 h#1 waits for you: c"]);
  await t.f.submit({ type: "run.set", run: "h#1", data: { vars: { x: "1" } }, source: "cli" });
  await settle(t.f);
  assert.equal(chatLog().length, 2);
  await t.f.close();
});

test("flow wait --human says what the agent waits for", async () => {
  const t = await running();
  await t.f.submit(status("S1", "active"));
  await t.f.submit({ type: "entry.wait", data: { session: "S1", note: "plan waits for your OK", human: true }, source: "cli" });
  await settle(t.f);
  assert.deepEqual(chatLog(), ["open p#1 Fix the thing", "post T1 p#1 waits for you: plan waits for your OK"]);
  await t.f.close();
});

test("the end of a run with a conversation is said there and closes it; a run without one opens none", async () => {
  const t = await running();
  await t.f.say({ session: "S1", text: "hi" });
  await finishB(t);
  await finishB(t);
  assert.equal(t.f.store.getRun("p#1")?.status, "done");
  assert.deepEqual(chatLog(), ["open p#1 Fix the thing", "post T1 hi", "post T1 p#1 is done", "close T1 done"]);
  await t.f.close();

  const quiet = await running();
  await finishB(quiet);
  await finishB(quiet);
  assert.equal(quiet.f.store.getRun("p#1")?.status, "done");
  assert.deepEqual(chatLog(), []);
  await quiet.f.close();
});

test("a messenger that fails leaves the run as it was and shows the error on the plugin", async () => {
  resetChat(true);
  const t = await startFlowd(makeHome({ ...STEP_FILES, ...HUMAN, ...CHAT_ON }));
  t.agterm.addSession("S1");
  await t.f.submit(start("h", { pm: "S1" }));
  await settle(t.f);
  await finishB(t);
  assert.equal(t.f.store.getRun("h#1")?.current, "c");
  assert.equal(t.f.plugins.status().find((p) => p.name === "fakechat")?.lastError, "no rights");
  await t.f.close();
});

const tell = async (t: { f: any }, address: string, text: string) => {
  chatCtx().message({ address, text, from: "Ann" });
  await settle(t.f);
};

test("a message in the conversation is typed to the run's agent once its turn has ended", async () => {
  const t = await running();
  await t.f.say({ session: "S1", text: "plan?" });
  await t.f.submit(status("S1", "active"));
  t.clock.t += 17_000;
  await tell(t, "T1", "go on,\nbut keep the tests");
  assert.ok(!t.agterm.typed().some((x) => x.includes("Ann")));
  await t.f.submit(status("S1", "completed"));
  await settle(t.f);
  assert.equal(t.agterm.typed().at(-1), "type S1 Ann wrote in the run's fakechat conversation (p#1):\ngo on,\nbut keep the tests\n↳ Ann reads fakechat, not this terminal: when you answer, answer with `flow say \"…\"`. A go-ahead needs no answer — just carry on.");
  await t.f.close();
});

test("a message in a root's conversation goes to the nested run's agent", async () => {
  resetChat();
  const t = await startFlowd(makeHome({ ...STEP_FILES, ...OUTER, ...LEAF, ...CHAT_ON }));
  t.agterm.addSession("S1");
  await t.f.submit(start("outer", { pm: "S1" }, { inner: ["leaf"] }));
  await settle(t.f);
  await finishB(t);
  await t.f.say({ session: "S1", text: "hi" });
  await t.f.submit(status("S1", "active"));
  await tell(t, "T1", "yes");
  assert.deepEqual(t.f.store.pendingOutbox().map((r) => [r.run_id, r.text.split("\n")[1]]), [["leaf#1", "yes"]]);
  await t.f.close();
});

test("at the person's step the agent that worked last gets the message, told not to close the step", async () => {
  resetChat();
  const t = await startFlowd(makeHome({ ...STEP_FILES, ...HUMAN, ...CHAT_ON }));
  t.agterm.addSession("S1");
  await t.f.submit(start("h", { pm: "S1" }));
  await settle(t.f);
  await finishB(t);
  await tell(t, "T1", "the PR link?");
  const typed = t.agterm.typed().at(-1)!;
  assert.ok(typed.startsWith("type S1 Ann wrote in the run's fakechat conversation (h#1):\nthe PR link?"), typed);
  assert.match(typed, /The run is at c, not a step of yours: answer, and do not run flow done or flow failed for it\.$/);
  await t.f.close();
});

test("a run stopped for the person at an agent's failed step: their message reopens the step and reaches the agent first", async () => {
  const t = await running();
  await t.f.submit(status("S1", "active"));
  await t.f.submit({ type: "entry.report", data: { session: "S1", outcome: "failed", note: "the label is off" }, source: "cli" });
  await t.f.submit(status("S1", "completed"));
  t.clock.t += 17_000;
  await settle(t.f);
  assert.equal(t.f.store.getRun("p#1")?.status, "needs-human");
  const before = t.agterm.typed().length;
  await tell(t, "T1", "that is fine, a colleague shipped a hotfix");
  const run = t.f.store.getRun("p#1")!;
  assert.equal(run.status, "running");
  assert.equal(run.entries.b.status, "active");
  const typed = t.agterm.typed().slice(before);
  assert.equal(typed.length, 1, typed.join("\n---\n")); // the step's own line waits for the turn the message starts
  assert.ok(typed[0].startsWith("type S1 Ann wrote in the run's fakechat conversation (p#1):\nthat is fine, a colleague shipped a hotfix\n"), typed[0]);
  assert.match(typed[0], /The run had stopped at b for Ann; this message opens the step again: carry on with it as they say, and close it with flow done or flow failed\.$/);
  await t.f.submit(status("S1", "active"));
  await t.f.submit(status("S1", "completed"));
  t.clock.t += 17_000;
  await settle(t.f);
  assert.match(t.agterm.typed().at(-1)!, /^type S1 ▶ flow: step b · p#1/);
  await t.f.close();
});

test("a paused run's agent still gets the person's message; the step's own lines stay held", async () => {
  const t = await running();
  await t.f.say({ session: "S1", text: "on it" });
  await t.f.submit(status("S1", "active"));
  await t.f.submit(status("S1", "completed"));
  await t.f.submit({ type: "run.pause", run: "p#1", data: {}, source: "ui" });
  t.clock.t += 17_000;
  await settle(t.f);
  const before = t.agterm.typed().length;
  await tell(t, "T1", "why so slow?");
  assert.equal(t.f.store.getRun("p#1")?.status, "paused");
  const typed = t.agterm.typed().slice(before);
  assert.equal(typed.length, 1);
  assert.match(typed[0], /\nwhy so slow\?\n[\s\S]*The run is paused at b: answer, and do not run flow done or flow failed for it\.$/);
  await t.f.close();
});

test("before any agent has worked, the run's agent gets the message; with none, or an ended run, it is answered", async () => {
  resetChat();
  const t = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {step: c, role: human}\n  - {step: b, role: pm}\n", "", "h"), ...CHAT_ON }));
  t.agterm.addSession("S1");
  await t.f.submit(start("h", { pm: "S1" }));
  await t.f.submit(start("h", {}));
  await settle(t.f);
  await t.f.say({ run: "h#1", text: "hi" });
  await t.f.say({ run: "h#2", text: "hi" });
  await tell(t, "T1", "hello?");
  assert.ok(t.agterm.typed().at(-1)!.includes("\nhello?\n"));
  await tell(t, "T2", "anyone?");
  assert.equal(chatLog().at(-1), "post T2 h#2 has no agent yet: it is queued. Write again once one has started");
  await t.f.submit({ type: "run.stop", run: "h#1", data: {}, source: "ui" });
  await settle(t.f);
  await tell(t, "T1", "and now?");
  assert.equal(chatLog().at(-1), "post T1 h#1 has ended");
  const before = chatLog().length;
  await tell(t, "T9", "lost");
  assert.equal(chatLog().length, before);
  await t.f.close();
});

test("with reports served, flow say sends an HTML file as a link; other files and no reports still go as files", async () => {
  resetChat();
  const home = makeHome({ ...STEP_FILES, ...TWO, ...CHAT_ON });
  const t = await startFlowd(home, { reports: { dir: join(home, "reports"), url: "https://reports.example.net" } });
  t.agterm.addSession("S1");
  await t.f.submit(start("p", { pm: "S1" }));
  await settle(t.f);
  writeFileSync(join(home, "plan.html"), "<p>plan</p>");
  writeFileSync(join(home, "log.pdf"), "%PDF");
  assert.deepEqual(await t.f.say({ session: "S1", text: "the plan", file: join(home, "plan.html") }), {});
  assert.deepEqual(await t.f.say({ session: "S1", text: "the log", file: join(home, "log.pdf") }), {});
  assert.match(chatLog()[1], /^post T1 the plan\nhttps:\/\/reports\.example\.net\/r\/[0-9a-f]{32}\/plan\.html$/);
  assert.equal(chatLog()[2], `post T1 the log +${join(home, "log.pdf")}`);
  assert.match((t.f.publish(join(home, "plan.html")) as { url: string }).url, /^https:\/\/reports\.example\.net\/r\//);
  await t.f.close();

  const off = await running();
  writeFileSync(join(off.home, "plan.html"), "<p>plan</p>");
  await off.f.say({ session: "S1", text: "the plan", file: join(off.home, "plan.html") });
  assert.equal(chatLog().at(-1), `post T1 the plan +${join(off.home, "plan.html")}`);
  assert.deepEqual(off.f.publish(join(off.home, "plan.html")), { error: "reports are not served: set FLOWS_REPORTS_URL (docs/cli.md#flow-publish)" });
  await off.f.close();
});

const NOTE_STEPS = {
  "steps/quiet.md": "---\nsummary: q\nnotify: {waits: false}\n---\nQuiet.\n",
  "steps/plan.md": "---\nsummary: The lead writes the plan\nnotify: {done: true, done_text: \"{{step.summary}} — {{note}} ({{vars.x}})\"}\n---\nPlan.\n",
  "steps/ask.md": "---\nsummary: a\nnotify: {waits_text: \"{{run.process}} #{{run.n}} «{{run.title}}» needs you: {{note}}\"}\n---\nAsk.\n",
};
const reportNote = (session: string, note: string) => ({ type: "entry.report", data: { session, outcome: "done", note }, source: "cli" });

async function startProc(files: Record<string, string>, name: string, vars: Record<string, string> = {}, opts: Parameters<typeof startFlowd>[1] = {}) {
  resetChat();
  const home = makeHome({ ...STEP_FILES, ...NOTE_STEPS, ...CHAT_ON, ...files });
  const t = await startFlowd(home, opts);
  t.agterm.addSession("S1");
  await t.f.submit(start(name, { pm: "S1" }, { vars }));
  await settle(t.f);
  return { ...t, home };
}
async function turn(t: Awaited<ReturnType<typeof startFlowd>>, report: unknown) {
  await t.f.submit(status("S1", "active"));
  await t.f.submit(report as never);
  await t.f.submit(status("S1", "completed"));
  t.clock.t += 17_000;
  await settle(t.f);
}

test("waits can be turned off on a step, and worded with placeholders", async () => {
  const quiet = await startProc(proc("  - {step: b, role: pm}\n  - {step: quiet, role: human}\n", "", "q"), "q");
  await turn(quiet, done("S1"));
  assert.equal(quiet.f.store.getRun("q#1")?.current, "quiet");
  assert.deepEqual(chatLog(), []);
  await quiet.f.close();

  const t = await startProc(proc("  - {step: ask, role: pm}\n", "", "w"), "w", { title: "The thing" });
  await t.f.submit(status("S1", "active"));
  await t.f.submit({ type: "entry.wait", data: { session: "S1", note: "your OK on the plan", human: true }, source: "cli" });
  await settle(t.f);
  assert.equal(chatLog().at(-1), "post T1 w #1 «The thing» needs you: your OK on the plan");
  await t.f.close();
});

test("an entry's done is posted only when asked, with its note; an entry's notify overrides its step file's", async () => {
  const t = await startProc(proc("  - {step: plan, role: pm}\n  - {step: plan, id: again, role: pm, notify: {done_text: \"again: {{note}}\"}}\n  - {step: b, role: pm}\n  - {id: apply, sh: 'true', notify: {done: true, done_text: \"applied\"}}\n  - {step: c, role: pm, notify: {done: false}}\n", "", "d"), "d", { x: "42" });
  await turn(t, reportNote("S1", "three items"));
  assert.equal(chatLog().at(-1), "post T1 The lead writes the plan — three items (42)");
  await turn(t, reportNote("S1", "two more"));
  assert.equal(chatLog().at(-1), "post T1 again: two more");
  await turn(t, done("S1")); // b: no notify; then the sh entry apply runs at once
  for (let i = 0; i < 50 && t.f.store.getRun("d#1")?.current !== "c"; i++) { await new Promise((r) => setTimeout(r, 20)); await settle(t.f); }
  assert.deepEqual(chatLog().slice(-2), ["post T1 again: two more", "post T1 applied"]);
  await turn(t, done("S1")); // c: notify.done false on the entry; the run ends
  assert.deepEqual(chatLog().slice(-3), ["post T1 applied", "post T1 d#1 is done", "close T1 done"]);
  await t.f.close();
});

test("notify: false on a process: nothing reaches the messenger, an agent's flow say included", async () => {
  const t = await startProc(proc("  - {step: plan, role: pm, notify: {done: true}}\n  - {step: c, role: human}\n", "notify: false\n", "q"), "q");
  await turn(t, reportNote("S1", "three items"));
  await t.f.submit({ type: "entry.report", data: { run: "q#1", entry: "c", outcome: "done", by: "human" }, source: "cli" });
  await settle(t.f);
  assert.equal(t.f.store.getRun("q#1")!.status, "done");
  assert.deepEqual(chatLog(), []);
  await t.f.close();
  const said = await startProc(proc("  - {step: b, role: pm}\n", "notify: false\n", "q"), "q");
  assert.match((await said.f.say({ session: "S1", text: "hi" })).error ?? "", /q keeps out of fakechat \(notify: false\): nothing was sent/);
  await turn(said, done("S1"));
  assert.deepEqual(chatLog(), []);
  await said.f.close();
});

test("the run's end can be turned off (the conversation still closes) and worded; a broken text falls back and is logged", async () => {
  const off = await startProc(proc("  - {step: b, role: pm}\n", "notify: {end: false}\n", "e"), "e");
  await off.f.say({ session: "S1", text: "hi" });
  await turn(off, done("S1"));
  assert.deepEqual(chatLog(), ["open e#1 ", "post T1 hi", "close T1 done"]);
  await off.f.close();

  const custom = await startProc(proc("  - {step: b, role: pm}\n", "notify: {done_text: \"{{run.process}} готов ({{vars.week}})\"}\n", "e"), "e", { week: "W42" });
  await custom.f.say({ session: "S1", text: "hi" });
  await turn(custom, done("S1"));
  assert.deepEqual(chatLog().slice(-2), ["post T1 e готов (W42)", "close T1 done"]);
  await custom.f.close();

  const logs: string[] = [];
  resetChat();
  const broken = await startFlowd(makeHome({ ...STEP_FILES, ...CHAT_ON, ...proc("  - {step: b, role: pm}\n", "notify: {done_text: \"{{vars.nope}} done\"}\n", "e") }), { log: (m: string) => logs.push(m) });
  broken.agterm.addSession("S1");
  await broken.f.submit(start("e", { pm: "S1" }));
  await settle(broken.f);
  await broken.f.say({ session: "S1", text: "hi" });
  await turn(broken, done("S1"));
  assert.equal(chatLog().at(-2), "post T1 e#1 is done");
  assert.ok(logs.some((l) => /e#1: a notify text was not used \(\{\{vars\.nope\}\} has no value\)/.test(l)), logs.join("\n"));
  await broken.f.close();
});


const stamp = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

test("a conversation is named after the run: its title and the process label, else the label and when it was created", async () => {
  resetChat();
  const t = await startFlowd(makeHome({ ...STEP_FILES, ...TWO, ...proc("  - {step: b, role: pm}\n", "label: Daily errors\n", "sync"), ...CHAT_ON }));
  t.agterm.addSession("S1");
  t.agterm.addSession("S2");
  await t.f.submit(start("sync", { pm: "S1" }));
  await t.f.submit(start("p", { pm: "S2" }, { vars: { title: "Fix the thing" } }));
  await settle(t.f);
  assert.deepEqual(await t.f.say({ run: "sync#1", text: "x" }), {});
  assert.deepEqual(await t.f.say({ run: "p#1", text: "y" }), {});
  assert.deepEqual(chatNames(), [`Daily errors · ${stamp(1_000_000)}`, "Fix the thing · p"]);
  assert.equal(t.f.runSummary(t.f.store.getRun("sync#1")!).name, `Daily errors · ${stamp(1_000_000)}`);
  await t.f.close();
});

test("a title that comes or changes renames the open conversation once; a nested run's or a closed one is not renamed", async () => {
  resetChat();
  const t = await startFlowd(makeHome({ ...STEP_FILES, ...OUTER, ...LEAF, ...CHAT_ON }));
  t.agterm.addSession("S1");
  await t.f.submit(start("outer", { pm: "S1" }, { inner: ["leaf"] }));
  await settle(t.f);
  await t.f.submit({ type: "run.set", run: "outer#1", data: { vars: { title: "Before" } }, source: "cli" });
  await settle(t.f);
  assert.deepEqual(chatLog(), [], "no conversation yet: nothing to rename");
  assert.deepEqual(await t.f.say({ run: "outer#1", text: "hi" }), {});
  await t.f.submit({ type: "run.set", run: "outer#1", data: { vars: { title: "After" } }, source: "cli" });
  await t.f.submit({ type: "run.set", run: "outer#1", data: { vars: { other: "1" } }, source: "cli" });
  await t.f.submit(status("S1", "active"));
  await t.f.submit(done("S1"));
  await settle(t.f);
  await t.f.submit({ type: "run.set", run: "leaf#1", data: { vars: { title: "Leaf" } }, source: "cli" });
  await settle(t.f);
  assert.deepEqual(chatLog(), ["open outer#1 Before", "post T1 hi", "rename T1 After · outer"]);
  await t.f.close();
});

test("a reopened run's closed conversation is reopened", async () => {
  const { f, agterm, clock } = await running();
  await f.say({ session: "S1", text: "hi" });
  await f.submit(status("S1", "active"));
  await f.submit(done("S1"));
  await f.submit(status("S1", "completed"));
  await settle(f);
  clock.t += 60_000;
  await settle(f);
  await f.submit(status("S1", "active"));
  await f.submit(done("S1"));
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.status, "done");
  assert.ok(chatLog().includes("close T1 done"), chatLog().join("\n"));
  assert.ok(agterm.sessions.some((s) => s.id === "S1"));
  assert.equal((await f.submit({ type: "run.reopen", run: "p#1", data: { entry: "c" }, source: "test" })).error, undefined);
  await settle(f);
  assert.equal(chatLog().at(-1), "reopen T1");
  await f.close();
});

test("flow ask publishes a question page, posts its link and waits for the person; the answer is typed into the agent", async () => {
  resetChat();
  const home = makeHome({ ...STEP_FILES, ...TWO, ...CHAT_ON });
  const t = await startFlowd(home, { reports: { dir: join(home, "reports"), url: "https://reports.example.net" } });
  t.agterm.addSession("S1");
  await t.f.submit(start("p", { pm: "S1" }));
  await settle(t.f);
  writeFileSync(join(home, "q.html"), '<input type="checkbox" name="choice" value="a"><input type="checkbox" name="choice" value="b">');
  writeFileSync(join(home, "whole.html"), "<html><body>x</body></html>");
  assert.match((await t.f.ask({ session: "S1", file: join(home, "whole.html"), note: "x" }) as { error: string }).error, /is a whole page: write a fragment/);
  await t.f.submit(status("S1", "active"));
  const r = await t.f.ask({ session: "S1", file: join(home, "q.html"), note: "Which to make?" });
  assert.ok("url" in r, JSON.stringify(r));
  const token = /\/r\/([0-9a-f]{32})\/ask\.html$/.exec(r.url)![1];
  assert.equal(chatLog().at(-1), `post T1 Which to make?\n${r.url}`);
  const run = t.f.store.getRun("p#1")!;
  assert.deepEqual([run.entries.b.wait?.human, run.entries.b.wait?.note], [true, `Which to make? · ${r.url}`]);
  const q = t.f.reports!.questions!;
  assert.deepEqual(q.state(token), { open: true, answer: null, draft: null });
  // a draft is kept for the page and says nothing to the agent
  assert.deepEqual(await q.post(token, "draft", { choice: ["a"] }), { status: 200, body: { ok: true } });
  assert.deepEqual(q.state(token), { open: true, answer: null, draft: { choice: ["a"] } });
  await t.f.submit(status("S1", "completed"));
  t.clock.t += 60_000;
  await settle(t.f);
  assert.ok(!t.agterm.calls.some((c) => c.includes("answered your question")));
  assert.equal((await q.post(token, "answer", { choice: "x", n: 1 })).status, 400);
  assert.deepEqual(await q.post(token, "answer", { choice: ["a", "b"], note: "both" }), { status: 200, body: { ok: true } });
  t.clock.t += 60_000;
  await settle(t.f);
  const typed = t.agterm.calls.filter((c) => c.startsWith("type S1") && c.includes("your question"));
  assert.equal(typed.length, 1, t.agterm.calls.join("\n"));
  assert.ok(typed[0].includes(`the person answered your question (${r.url}):\n{"choice":["a","b"],"note":"both"}`), typed[0]);
  assert.ok(typed[0].includes("`flow say"), typed[0]);
  assert.deepEqual(q.state(token), { open: true, answer: { choice: ["a", "b"], note: "both" }, draft: null });
  // sent again while the step is current: a change; once the run moves on: closed
  await t.f.submit(status("S1", "completed"));
  await q.post(token, "answer", { choice: ["b"] });
  t.clock.t += 60_000;
  await settle(t.f);
  assert.ok(t.agterm.calls.some((c) => c.startsWith("type S1") && c.includes("changed their answer to")));
  await t.f.submit(status("S1", "active"));
  await t.f.submit(done("S1"));
  await settle(t.f);
  assert.equal((await q.post(token, "answer", { choice: ["a"] })).status, 410);
  assert.equal((await q.post(token, "draft", { choice: ["a"] })).status, 410);
  assert.equal((q.state(token) as { open: boolean }).open, false);
  await t.f.close();

  const off = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  assert.match((await off.f.ask({ run: "p#1", entry: "b", file: join(home, "q.html"), note: "x" }) as { error: string }).error, /or the reports listener: set FLOWS_REPORTS_URL/);
  await off.f.close();
});

test("flow wait --human carries links and a file: one message, a custom text keeps the links, the note shows them", async () => {
  const t = await startProc(proc("  - {step: ask, role: pm}\n", "", "w"), "w", { title: "The thing" });
  await t.f.submit(status("S1", "active"));
  const file = join(t.home, "log.pdf");
  writeFileSync(file, "%PDF");
  assert.match((await t.f.wait({ session: "S1", note: "x", human: false, links: ["https://a.example/1"] })).error!, /--human/);
  assert.match((await t.f.wait({ session: "S1", note: "x", human: true, links: ["a.example"] })).error!, /a link starts with/);
  assert.match((await t.f.wait({ session: "S1", note: "x", human: true, file: join(t.home, "nope") })).error!, /no file/);
  assert.deepEqual(chatLog(), []);
  assert.equal((await t.f.wait({ session: "S1", note: "your OK", human: true, links: ["https://a.example/1", "https://a.example/2"], file })).error, undefined);
  await settle(t.f);
  assert.deepEqual(chatLog(), ["open w#1 The thing", `post T1 w #1 «The thing» needs you: your OK\nhttps://a.example/1\nhttps://a.example/2 +${file}`]);
  assert.equal(t.f.runSummary(t.f.store.getRun("w#1")!).agentWait?.note, `your OK · ${file} · https://a.example/1 · https://a.example/2`);
  await t.f.close();
});
