import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// plain browser JavaScript, no types: loaded by URL so tsc does not ask for declarations
const T: any = await import(new URL("../ui/text.js", import.meta.url).href);
const UI = join(dirname(fileURLToPath(import.meta.url)), "..", "ui");
const base = (k: string) => k.replace(/\.(zero|one|two|few|many|other)$/, "");

const entry = (id: string, extra: Record<string, unknown> = {}) => ({
  id, kind: "agent", role: "dev", detour: false, waitFor: null, status: "pending", step: id, summary: `Do ${id}`,
  do: null, startedAt: null, note: null, onFail: "human", after: null, ...extra,
});
const run = (extra: Record<string, unknown> = {}, plan: any[] = [entry("a", { status: "done" }), entry("b", { status: "active", startedAt: 5_000 }), entry("c")]) => ({
  id: "p#1", process: "p", iteration: 1, status: "running", reason: null, current: "b", currentStatus: "active",
  currentKind: "agent", waitingOn: null, roles: { dev: "S1" }, vars: {}, needsYou: false, agentWait: null,
  created: 1_000, updated: 9_000, plan, ...extra,
});

test("both languages say everything, with every plural form their rules need", () => {
  const keys = (l: string) => [...new Set(Object.keys(T.DICT[l]).map(base))].sort();
  assert.deepEqual(keys("ru"), keys("en"));
  for (const l of T.LANGS) {
    for (const [k, v] of Object.entries(T.DICT[l])) assert.ok(String(v).trim(), `${l} ${k} is empty`);
    const forms = new Intl.PluralRules(l).resolvedOptions().pluralCategories;
    const plural = [...new Set(Object.keys(T.DICT[l]).filter((k) => k !== base(k)).map(base))];
    for (const k of plural) for (const f of forms) assert.ok(T.DICT[l][`${k}.${f}`], `${l} ${k}.${f} is missing`);
  }
});

test("every key the UI code asks for exists", () => {
  const used = new Set<string>();
  for (const f of readdirSync(UI).filter((n) => n.endsWith(".js"))) {
    for (const m of readFileSync(join(UI, f), "utf8").matchAll(/\btn?\("([a-zA-Z][\w.-]*)"/g)) used.add(m[1]);
  }
  const have = new Set(Object.keys(T.DICT.en).map(base));
  assert.deepEqual([...used].filter((k) => !have.has(k)), []);
});

test("the language: Russian browsers get Russian, everyone else English", () => {
  assert.equal(T.defaultLang("ru-RU"), "ru");
  assert.equal(T.defaultLang("ru"), "ru");
  assert.equal(T.defaultLang("en-US"), "en");
  assert.equal(T.defaultLang(undefined), "en");
  T.setLang("de");
  assert.equal(T.getLang(), "en");
});

test("durations at their boundaries", () => {
  T.setLang("en");
  assert.deepEqual([0, 59_000, 60_000, 59 * 60_000, 3_600_000, 70 * 60_000, 26 * 3_600_000, -5].map(T.duration),
    ["less than a minute", "less than a minute", "1 min", "59 min", "1 h", "1 h 10 min", "1 d", "less than a minute"]);
  assert.equal(T.ago(0, 120_000), "2 min ago");
  T.setLang("ru");
  assert.deepEqual([60_000, 70 * 60_000].map(T.duration), ["1 мин", "1 ч 10 мин"]);
  T.setLang("en");
});

test("counted phrases follow each language's plural rules", () => {
  T.setLang("ru");
  assert.deepEqual([1, 2, 5, 21].map((n) => T.tn("proc.steps", n)), ["1 шаг", "2 шага", "5 шагов", "21 шаг"]);
  T.setLang("en");
  assert.deepEqual([1, 2].map((n) => T.tn("proc.steps", n)), ["1 step", "2 steps"]);
});

test("event and entry phrases", () => {
  T.setLang("en");
  assert.equal(T.eventPhrase("gh.checks"), "GitHub checks");
  assert.equal(T.eventPhrase("signal.deploy"), "signal deploy");
  assert.equal(T.eventPhrase("acme.thing"), "acme.thing");
  assert.equal(T.entryPhrase(entry("x", { kind: "action", do: "clear", step: null, summary: null })), "dev starts fresh");
  assert.equal(T.entryPhrase(entry("x", { kind: "action", do: "slack.post", role: null, step: null, summary: null })), "Action slack.post");
  assert.equal(T.entryPhrase(entry("ci", { kind: "wait", role: null, waitFor: "gh.checks", step: null, summary: null })), "Waiting for GitHub checks");
  assert.equal(T.entryPhrase(entry("fix", { summary: "The dev fixes red CI" })), "The dev fixes red CI");
  assert.equal(T.entryPhrase(entry("fix", { summary: null })), "fix");
  assert.equal(T.entryPhrase(entry("inner", { kind: "inner", step: null, summary: null, child: null })), "Waits for a nested process");
  assert.equal(T.entryPhrase(entry("inner", { kind: "inner", step: null, summary: null, child: "pr#4" })), "Nested: pr · run 4");
  assert.equal(T.runLabel("pr-loop#4"), "pr-loop · run 4");
  assert.equal(T.runLabel("odd"), "odd");
});

test("describeRun covers every situation, and its 'you' tone matches needsYou", () => {
  T.setLang("en");
  const cases: [string, any, any][] = [
    ["working", run(), { tone: "work", tag: "Agent working", title: "Do b", detail: null }],
    ["failed", run({ status: "needs-human", reason: "no push rights", needsYou: true }, [entry("a", { status: "done" }), entry("b", { status: "failed" })]),
      { tone: "you", tag: "Stopped", title: "Step “Do b” did not work out", detail: "no push rights" }],
    ["stopped", run({ status: "needs-human", reason: "the session closed", needsYou: true }),
      { tone: "you", tag: "Stopped", title: "The run stopped and waits for you", detail: "the session closed" }],
    ["human step", run({ needsYou: true, waitingOn: "gh.merged", currentKind: "human" }, [entry("b", { kind: "human", role: "human", status: "waiting" })]),
      { tone: "you", tag: "Your step", title: "Do b", detail: "Closes by itself once the PR merge arrives" }],
    ["agent asks", run({ needsYou: true, agentWait: { note: "pick findings", human: true, since: 7_000 } }),
      { tone: "you", tag: "Agent asks", title: "dev waits for you", detail: "pick findings" }],
    ["agent waits", run({ agentWait: { note: "tests running", human: false, since: 7_000 } }),
      { tone: "wait", tag: "Agent waits", title: "Do b", detail: "waiting: tests running" }],
    ["event wait", run({ current: "ci", waitingOn: "gh.checks" }, [entry("ci", { kind: "wait", role: null, waitFor: "gh.checks", status: "waiting", step: null, summary: null })]),
      { tone: "wait", tag: "Waiting", title: "Waiting for GitHub checks", detail: null }],
    ["queued for a hold", run({ heldBy: { hold: "desk", run: "p#1" } }, [entry("b", { status: "waiting" })]),
      { tone: "wait", tag: "Waiting", title: "Waits for desk: p#1 has it", detail: null }],
    ["a line held", run({ needsYou: true, lineHeld: { role: "dev", reason: "covered", since: new Date(2026, 0, 2, 14, 27).getTime() } }),
      { tone: "you", tag: "Stands still", title: "Do b", detail: "flows cannot write to dev since Jan 2, 02:27 PM. A window is open over its terminal, close it." }],
    ["an agent asks in its terminal", run({ needsYou: true, lineHeld: { role: "dev", reason: "asks", since: new Date(2026, 0, 2, 14, 27).getTime() } }),
      { tone: "you", tag: "Stands still", title: "Do b", detail: "dev waits for an answer in its terminal since Jan 2, 02:27 PM." }],
    ["queued", run({ status: "queued", current: null, queue: { position: 2, open: 5, max: 5 } }),
      { tone: "wait", tag: "In line", title: "2nd in line: 5 of 5 runs are working", detail: null }],
    ["paused", run({ status: "paused" }), { tone: "calm", tag: "Paused", title: "Do b", detail: null }],
    ["done", run({ status: "done", current: null }), { tone: "calm", tag: "Finished", title: "Finished", detail: null }],
    ["interrupted by you", run({ status: "stopped", current: null }), { tone: "calm", tag: "Interrupted", title: "Interrupted by you", detail: null }],
    ["inner to choose", run({ needsYou: true, current: "in", child: null }, [entry("a", { status: "done" }), entry("in", { kind: "inner", status: "waiting", step: null, summary: null, child: null })]),
      { tone: "you", tag: "Choose what runs inside", title: "It reached the place where another process runs on agent dev. Choose it, or skip this step.", detail: null }],
    ["inner busy", run({ current: "in", child: "q#2" }, [entry("in", { kind: "inner", status: "waiting", step: null, summary: null, child: "q#2" })]),
      { tone: "wait", tag: "Waiting", title: "Nested: q · run 2", detail: null }],
  ];
  for (const [name, r, want] of cases) {
    assert.deepEqual(T.describeRun(r), want, name);
    assert.equal(want.tone === "you", r.needsYou, `${name}: tone vs needsYou`);
  }
});

test("a run just sent back says what its first agent's turn waits for", () => {
  T.setLang("en");
  const waiting = (extra: any) => [entry("b", { status: "waiting", ...extra })];
  const cases: [any, string][] = [
    [run(), "The agent is waking up"],
    [run({ current: "take" }, [entry("take", { kind: "action", role: null, step: null, summary: null, sh: "true", status: "active" })]), "The agent is waking up"],
    [run({ heldBy: { hold: "desk", run: "p#1" } }, waiting({})), "Waits for desk: p#1 has it."],
    [run({ waitingOn: "gh.checks" }, waiting({ waitFor: "gh.checks" })), "Waiting for GitHub checks."],
    [run({ status: "paused" }), "Paused."],
    [run({ status: "queued", current: null, queue: { position: 2, open: 5, max: 5 } }), "2nd in line: 5 of 5 runs are working."],
  ];
  for (const [r, want] of cases) assert.equal(T.wakePhrase(r), want);
});

test("every reason a line is held for has its words in both languages", () => {
  for (const l of T.LANGS) for (const reason of ["covered", "draft", "preview", "unclear", "unreachable", "missing"]) assert.ok(T.DICT[l][`held.${reason}`], `${l} ${reason}`);
});

test("a run that stands still says why in its headline", () => {
  const h = T.headline(run({ needsYou: true, lineHeld: { role: "dev", reason: "preview", since: Date.now() } }));
  assert.match(h.title, /^flows cannot write to dev since .*The caret is in a file preview: .* press Esc\.$/);
  assert.deepEqual([h.kind, h.step], ["Stands still", "Do b"]);
});

test("waitingSince is the moment a person was first needed", () => {
  assert.equal(T.waitingSince(run({ lineHeld: { role: "dev", reason: "draft", since: 6_000 } })), 6_000);
  assert.equal(T.waitingSince(run({ status: "needs-human" })), 9_000);
  assert.equal(T.waitingSince(run({ agentWait: { note: "x", human: true, since: 7_000 } })), 7_000);
  assert.equal(T.waitingSince(run({}, [entry("b", { kind: "human", role: "human", status: "active", startedAt: 5_000 })])), 5_000);
});

test("the bar is filled to the middle of the step the run is on, and full once the run is done", () => {
  assert.equal(T.filled(run()), 0.5); // the second step of three
  assert.equal(T.filled(run({ current: "bye" }, [entry("a", { status: "done" }), entry("b", { status: "done" }), entry("bye", { kind: "action", sh: "x" })])), 1);
  assert.equal(T.filled(run({ status: "done", current: null }, [entry("a", { status: "done" }), entry("b")])), 1, "a run can end before its last step");
  assert.equal(T.filled(run({ status: "stopped", current: null }, [entry("a", { status: "done" }), entry("b")])), 0.75);
  assert.equal(T.filled(run({ current: null }, [])), 0);
});

test("progress counts main entries and places a detour after the last finished one", () => {
  assert.deepEqual(T.progress(run()), { i: 2, n: 3, segs: ["done", "cur", "todo"] });
  const detour = run({ current: "fix" }, [entry("a", { status: "done" }), entry("ci", { status: "failed" }), entry("m"), entry("fix", { detour: true, status: "active" })]);
  assert.deepEqual(T.progress(detour), { i: 2, n: 3, segs: ["done", "cur", "todo"] });
  assert.deepEqual(T.progress(run({ status: "done", current: null }, [entry("a", { status: "done" })])), { i: 1, n: 1, segs: ["done"] });
});

test("pauses and commands are not steps: between two steps the next one is current", () => {
  const plan = [entry("prep", { kind: "action", sh: "x", status: "done" }), entry("a", { status: "done" }), entry("gate", { kind: "action", sh: "x" }), entry("rest", { kind: "delay" }), entry("b"), entry("bye", { kind: "action", sh: "x" })];
  assert.deepEqual(T.progress(run({ current: "rest" }, plan)), { i: 2, n: 2, segs: ["done", "cur"] });
  assert.deepEqual(T.progress(run({ current: "bye" }, plan)), { i: 2, n: 2, segs: ["done", "done"] });
  assert.equal(T.progress(run({ current: "x" }, [entry("x", { kind: "action", sh: "x" })])).n, 1); // nothing but commands: they are the steps
});

test("a step's summary is shown in the page's language once it is translated", () => {
  const e = entry("b", { summary: "Do b", summaries: { ru: "Сделать b" } });
  assert.equal(T.entryPhrase(e), "Do b");
  T.setLang("ru");
  try { assert.equal(T.entryPhrase(e), "Сделать b"); } finally { T.setLang("en"); }
});

test("branch lines say where an entry leads besides next", () => {
  T.setLang("en");
  const plan = [entry("impl"), entry("review", { onFail: { goto: "impl" } }), entry("ci", { kind: "wait", waitFor: "gh.checks", onFail: { goto: "fix" } }),
    entry("fix", { detour: true, after: { goto: "ci" } }), entry("x", { onFail: "retry" })];
  assert.deepEqual(plan.map((e) => T.entryBranch(e, plan)),
    [[], ["If it fails → back to “Do impl”"], ["If it fails → “Do fix”"], ["Then → “Waiting for GitHub checks”"], ["If it fails → it tries again"]]);
});

test("events become short sentences; the rest stay in the full history", () => {
  T.setLang("en");
  const plan = [entry("b"), entry("m", { kind: "human", role: "human" }), entry("ci", { kind: "wait", role: null, waitFor: "gh.checks" })];
  const ev = (type: string, extra: Record<string, unknown> = {}) => ({ id: 1, ts: 0, type, data: {}, source: "x", ...extra });
  assert.equal(T.eventSentence(ev("entry.delivered", { entry: "b" }), plan), "dev got the task");
  assert.equal(T.eventSentence(ev("flow.step.done", { data: { entry: "b", note: "did it" } }), plan), "dev finished: “did it”");
  assert.equal(T.eventSentence(ev("flow.step.done", { data: { entry: "m" } }), plan), "You finished");
  const act = [entry("lead", { kind: "action", do: "clear", role: "lead" })];
  assert.equal(T.eventSentence(ev("flow.step.done", { data: { entry: "lead" } }), act), "lead starts fresh");
  assert.equal(T.eventSentence(ev("flow.step.failed", { data: { entry: "b", note: "red" } }), plan), "dev failed: “red”");
  assert.equal(T.eventSentence(ev("gh.checks", { entry: "ci", outcome: "failed" }), plan), "GitHub checks: failed");
  assert.equal(T.eventSentence(ev("run.set"), plan), "Run details updated");
  assert.equal(T.eventSentence(ev("run.start"), plan), "The run started");
  assert.equal(T.eventSentence(ev("flow.iteration.done", { data: { iteration: 3 } }), plan), "Round 3 finished");
  assert.equal(T.eventSentence(ev("agterm.status"), plan), null);
});

test("process facts", () => {
  T.setLang("en");
  assert.deepEqual(T.processFacts({ repeat: true, maxRuns: 3, triggers: [], cwd: "~/code" }),
    ["Repeats in rounds", "Up to 3 runs at once", "Started by hand", "Works in ~/code"]);
  assert.deepEqual(T.processFacts({ repeat: false, maxRuns: 1, triggers: [{ on: "gh.merged" }, { cron: "0 9 * * 1-5" }], cwd: "" }),
    ["One run at a time", "Starts by itself on the PR merge · Starts on schedule 0 9 * * 1-5"]);
});

test("roundsEnded reads a run's events: rounds that ended, newest first, with the note of the step that ended each", () => {
  const ev = (id: number, type: string, data: Record<string, unknown>) => ({ id, ts: id * 1000, type, data, source: "flow" });
  const events = [
    ev(6, "flow.step.done", { entry: "pick", note: "wave 3" }),
    ev(5, "flow.iteration.done", { iteration: 2 }),
    ev(4, "flow.step.done", { entry: "wrap", note: "wave 2 merged" }),
    ev(3, "entry.delivered", {}),
    ev(2, "flow.iteration.done", { iteration: 1 }),
    ev(1, "flow.step.done", { entry: "wrap", note: "" }),
  ];
  assert.deepEqual(T.roundsEnded(events), [
    { iteration: 2, at: 5_000, note: "wave 2 merged" },
    { iteration: 1, at: 2_000, note: null },
  ]);
  assert.deepEqual(T.roundsEnded([]), []);
});

test("runTitle: what a run works on is its title var, trimmed; nothing when it is missing or blank", () => {
  assert.equal(T.runTitle(run({ vars: { title: "  Fix the login timeout " } })), "Fix the login timeout");
  assert.equal(T.runTitle(run({ vars: { title: "   " } })), null);
  assert.equal(T.runTitle(run({ vars: {} })), null);
  // a conventional-commit PR title reads as plain words; the full one stays in the tooltip
  assert.equal(T.runTitle(run({ vars: { title: "fix(login): [ABC-123] stop the session timing out early" } })), "Stop the session timing out early");
  assert.equal(T.runTitle(run({ vars: { title: "refactor(store)!: [ABC-9] wave 61 — type the actions" } })), "Wave 61 — type the actions");
  assert.equal(T.runTitle(run({ vars: { title: "Fix the login timeout" } })), "Fix the login timeout");
  assert.equal(T.runTitle(run({ vars: { title: "fix: [ABC-1]" } })), "fix: [ABC-1]");
});

test("listTitle: no leading ticket key or tags; without a title, the process", () => {
  const of = (title: string) => T.listTitle(run({ label: "Bugs", vars: { title } }));
  assert.equal(of("ABC-16 [Editor] cursor keeps the color"), "Cursor keeps the color");
  assert.equal(of("fix: [ABC-1][ABC-2] bug batch 3"), "Bug batch 3");
  assert.equal(of("Upload a [draft] to ABC-7"), "Upload a [draft] to ABC-7");
  assert.equal(of("ABC-16"), "ABC-16");
  assert.equal(of(""), "Bugs");
});

test("a process described in two languages is described in the page's", () => {
  const p = { description: "Finds errors", descriptions: { en: "Finds errors", ru: "Ищет ошибки" } };
  T.setLang("ru");
  assert.equal(T.descriptionOf(p), "Ищет ошибки");
  assert.equal(T.descriptionOf({ description: "Finds errors", descriptions: { en: "Finds errors" } }), "Finds errors", "not written in the page's language");
  assert.equal(T.descriptionOf({ description: "Finds errors", descriptions: null }), "Finds errors");
  T.setLang("en");
  assert.equal(T.descriptionOf(p), "Finds errors");
  assert.equal(T.descriptionOf({ description: "", descriptions: null }), "");
});

test("a process named in two languages goes by the page's language, and so do the names of its runs", () => {
  const labels = { ru: "Ошибки", en: "Errors" };
  T.setLang("en");
  assert.equal(T.labelOf({ name: "p", label: "Ошибки", labels }), "Errors");
  assert.equal(T.labelOf({ name: "p", label: "Ошибки", labels: { ru: "Ошибки" } }), "Ошибки");
  assert.equal(T.labelOf({ name: "p", label: null }), "p");
  assert.equal(T.nameOf(run({ name: "T · Ошибки", label: "Ошибки", labels })), "T · Errors");
  assert.equal(T.nameOf(run({ name: "Ошибки · 20.10 06:00", label: "Ошибки", labels })), "Errors · 20.10 06:00");
  assert.equal(T.nameOf(run({ name: "Ошибки · Ошибки", label: "Ошибки", labels })), "Ошибки · Errors", "a title is nobody's to translate");
  assert.equal(T.listTitle(run({ label: "Ошибки", labels })), "Errors");
});

test("sentences: each ends once, whatever it came with", () => {
  assert.equal(T.sentences(["The dev answers.", null, "Why?", "Nothing is needed"]), "The dev answers. Why? Nothing is needed.");
});

test("a variable's name and a link, as a person reads them", () => {
  assert.deepEqual(["slack_thread", "pr", "issue_url", "dev_session", "exp_id", "title"].map(T.varName), ["Slack thread", "PR", "Issue URL", "Dev session", "Exp ID", "Title"]);
  assert.deepEqual(T.urlParts("https://github.com/o/r/pull/1"), ["github.com/o/r/pull", "/1"], "the end stays when the middle is cut: it is the number");
  assert.deepEqual(T.urlParts("https://acme.slack.com/archives/C1/p1798595144000779"), ["acme.slack.com/archives/C1/p1798595144000779", ""]);
  assert.deepEqual(T.urlParts("https://example.com"), ["example.com", ""]);
});

test("listProcess: the process under a run's name, unless it is the name", () => {
  assert.equal(T.listProcess(run({ label: "Bugs", vars: { title: "ABC-16 cursor" } })), "Bugs");
  assert.equal(T.listProcess(run({ label: "Bugs", vars: {} })), null);
});

test("stacks: a run with an open nested run sits under it; tabs say what the run under does next", () => {
  T.setLang("en");
  const a = run({ id: "a#1", current: "in", child: "b#1" }, [entry("x", { status: "done" }), entry("in", { kind: "inner", status: "waiting", child: "b#1" }), entry("close", { summary: "dev closes the issue" })]);
  const b = run({ id: "b#1", parent: "a#1", current: "in", child: "c#1" }, [entry("in", { kind: "inner", status: "waiting", child: "c#1" }), entry("y", { summary: "dev reports" })]);
  const c = run({ id: "c#1", parent: "b#1", vars: { issue: "K", pr: "u" } });
  const d = run({ id: "d#1" });
  const st = T.stacks([a, b, c, d]);
  assert.deepEqual(st.map((x: any) => [x.top.id, x.under.map((u: any) => u.id)]), [["c#1", ["b#1", "a#1"]], ["d#1", []]]);
  assert.equal(T.thenPhrase(a), "then: dev closes the issue");
  assert.equal(T.thenPhrase(run({ id: "z#1", current: "c" })), null); // nothing after it
  assert.deepEqual(T.handedBack(c, run({ vars: { issue: "K" } })), ["pr"]);
  // a parent whose nested run is not in the list (finished, filtered) is a card of its own
  assert.deepEqual(T.stacks([a]).map((x: any) => x.top.id), ["a#1"]);
});

const pe = (extra: Record<string, unknown> = {}) => ({
  id: "x", kind: "agent", role: "dev", waitFor: null, detour: false, step: "x", summary: "Do x", do: null, onFail: "human",
  after: null, waitMs: null, sh: null, timeoutMs: null, retries: 3, hold: null, with: {}, waitWith: null, waitWhere: null,
  text: null, cwd: null, skills: [], ...extra,
});
const ROLES = [{ name: "dev", agent: "claude", beside: null, cwd: null }, { name: "peer", agent: "codex", beside: "dev", cwd: "/w" }];

test("entry badges: what it waits for, what it holds, its limits", () => {
  T.setLang("en");
  assert.deepEqual(T.entryBadges(pe()), []);
  assert.deepEqual(T.entryBadges(pe({ waitFor: "gh.review", onFail: "retry", retries: 50 })).map((b: any) => b.text),
    ["First waits for a PR review", "Up to 50 tries"]);
  assert.deepEqual(T.entryBadges(pe({ kind: "human", role: "human", waitFor: "gh.merged" })).map((b: any) => b.text), ["Closes itself on the PR merge"]);
  assert.deepEqual(T.entryBadges(pe({ hold: "desk", timeoutMs: 3_600_000 })).map((b: any) => [b.tone, b.text]),
    [["hold", "Holds desk"], ["lim", "At most 1 h"]]);
  assert.deepEqual(T.entryBadges(pe({ kind: "wait", role: null, step: null, waitFor: "gh.checks" })), []); // its phrase says it
  assert.deepEqual(T.entryBadges(pe({ kind: "human", role: "human", onFail: "retry", retries: 3 })), []); // tries only for agent and action
  T.setLang("ru");
  assert.deepEqual(T.entryBadges(pe({ onFail: "retry", retries: 1 })).map((b: any) => b.text), ["До 1 попытки"]);
  assert.deepEqual(T.entryBadges(pe({ onFail: "retry", retries: 5 })).map((b: any) => b.text), ["До 5 попыток"]);
  T.setLang("en");
});

test("entry facts: one plain line per thing that applies", () => {
  T.setLang("en");
  const kv = (e: any, roles: any = ROLES) => T.entryFacts(e, roles).map((f: any) => [f.k, f.v]);
  assert.deepEqual(kv(pe()), [["Who", "dev — Claude agent"], ["If it fails", "asks you what to do"]]);
  assert.deepEqual(kv(pe({ waitFor: "gh.review", waitWith: { from: "requested" }, onFail: "retry", retries: 50, skills: ["gh-cli"], hold: "desk", timeoutMs: 600_000 })), [
    ["Who", "dev — Claude agent"], ["Starts on", "a PR review"], ["Conditions", "from: \"requested\""],
    ["Holds", "desk — while it runs, other runs wait their turn here"], ["At most", "10 min"], ["Skills", "gh-cli"],
    ["Tries", "Up to 50 tries"],
  ]);
  assert.deepEqual(kv(pe({ kind: "human", role: "human", waitFor: "gh.merged" })), [["Who", "You"], ["Closes itself on", "the PR merge"]]);
  assert.deepEqual(kv(pe({ kind: "action", step: null, do: "type", role: "peer", text: "" })),
    [["Who", "flows itself, no agent"], ["Does", "starts peer and types nothing: it waits to be spoken to"], ["If it fails", "asks you what to do"]]);
  const sh = T.entryFacts(pe({ kind: "action", step: null, role: null, sh: "echo hi", cwd: null, timeoutMs: 300_000, onFail: "end" }), ROLES);
  assert.deepEqual(sh.map((f: any) => [f.k, f.v, Boolean(f.mono)]), [
    ["Who", "flows itself, no agent", false], ["Runs", "echo hi", true], ["Where", "the process folder", false], ["At most", "5 min", false],
  ]);
  assert.deepEqual(kv(pe({ kind: "delay", step: null, role: null, waitMs: 72_000_000 })), [["Who", "flows itself, no agent"], ["Does", "nothing: waits 20 h, then goes on by itself"]]);
  assert.match(kv(pe({ kind: "inner", step: null }))[1][1], /Here agent dev runs another whole process/);
  assert.deepEqual(kv(pe({ kind: "wait", step: null, role: null, waitFor: "gh.checks", onFail: { goto: "fix" } })),
    [["Who", "flows itself, no agent"], ["Does", "waits for GitHub checks; how it ends closes the step"]]);
  T.setLang("ru");
  assert.deepEqual(kv(pe({ waitFor: "gh.merged" })).filter((f: any) => f[0] === "Сначала ждёт"), [["Сначала ждёт", "мёрдж PR"]]);
  T.setLang("en");
  assert.deepEqual(kv(pe(), []), [["Who", "dev — agent"], ["If it fails", "asks you what to do"]]); // no role definitions: an invalid process
});

test("role lines and the panel's who line", () => {
  T.setLang("en");
  assert.equal(T.roleLine(ROLES[0]), "Claude agent");
  assert.equal(T.roleLine(ROLES[1]), "Codex agent · in the right half beside dev · works in /w");
  assert.equal(T.roleLine(ROLES[1], "/w"), "Codex agent · in the right half beside dev");
  assert.equal(T.entryWho(pe(), ROLES), "dev · Claude agent");
  assert.equal(T.entryWho(pe({ kind: "human", role: "human" }), ROLES), "You");
  assert.equal(T.entryWho(pe({ kind: "action", do: "clear" }), ROLES), "flows itself, no agent");
  T.setLang("ru");
  assert.equal(T.roleLine(ROLES[1]), "агент Codex · в правой половине рядом с dev · работает в /w");
  T.setLang("en");
});

test("pileShown and processOf: a stack leaves the home screen only when all its runs' processes are hidden", () => {
  const top = { id: "pr#2", process: "pr" }, under = { id: "tracker#1", process: "tracker" };
  assert.equal(T.pileShown({ top, under: [under] }, new Set(["tracker"])), true);
  assert.equal(T.pileShown({ top, under: [under] }, new Set(["tracker", "pr"])), false);
  assert.equal(T.pileShown({ top, under: [] }, new Set()), true);
  assert.equal(T.processOf("reels-make#12"), "reels-make");
  assert.equal(T.processOf("odd"), "odd");
});

test("what waits to be accepted: finished, not accepted yet, the newest ending first", () => {
  const ended = (id: string, at: number, accepted = false) => run({ id, status: "done", finished: { ending: at, at, accepted, report: null } });
  const list = [ended("t#1", 1), ended("t#2", 3, true), run({ id: "t#3", finished: null }), run({ id: "p#4", status: "done", finished: null }), ended("t#5", 5)];
  assert.deepEqual(T.toAccept(list).map((r: { id: string }) => r.id), ["t#5", "t#1"]);
});

test("when a task ended, for a narrow list: the time, yesterday, or the day", () => {
  const now = new Date(2027, 0, 2, 0, 30).getTime();
  T.setLang("ru");
  assert.deepEqual([new Date(2027, 0, 2, 0, 5), new Date(2027, 0, 1, 23, 50), new Date(2026, 11, 31, 23, 50)].map((d) => T.dayOrTime(d.getTime(), now)), ["00:05", "вчера", "31 дек."]);
  T.setLang("en");
  assert.equal(T.dayOrTime(new Date(2027, 0, 1, 9).getTime(), now), "yesterday");
});

test("links in a report: the address alone, without the punctuation after it, and only http", () => {
  const url = "https://a.b/c";
  assert.deepEqual(T.linked(`see ${url}).`), [{ text: "see " }, { text: url, href: url }, { text: ")." }]);
  assert.deepEqual(T.linked(`${url}\n  next`), [{ text: url, href: url }, { text: "\n  next" }]);
  assert.deepEqual(T.linked("https://a.b/c_(d), e"), [{ text: "https://a.b/c_(d)", href: "https://a.b/c_(d)" }, { text: ", e" }]);
  assert.deepEqual(T.linked("javascript:alert(1)"), [{ text: "javascript:alert(1)" }]);
  assert.deepEqual(T.linked(""), []);
});
