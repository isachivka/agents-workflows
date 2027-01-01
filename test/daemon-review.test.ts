import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import type { ReviewResult } from "../src/agterm.ts";
import type { FakeAgterm } from "./daemon-helpers.ts";
import { makeHome, proc, settle, startFlowd, STEP_FILES } from "./daemon-helpers.ts";
import { serve } from "./http-helpers.ts";

const TWO = proc("  - {step: b, role: pm}\n  - {step: c, role: pm}\n");
const submitted = (by = "user", notes: unknown[] = [{ lines: "3", text: "why?" }]): ReviewResult => ({ outcome: "submitted", by, notes, replies: [] });

async function atB() {
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const s = await startFlowd(home);
  s.agterm.addSession("S9");
  await s.f.submit({ type: "run.start", data: { process: "p", bind: { pm: "S9" } }, source: "ui" });
  await settle(s.f);
  const file = join(home, "plan.md");
  writeFileSync(file, "# Plan\n");
  const typed = () => s.agterm.calls.filter((c) => c.startsWith("type ") && c.includes("review"));
  /** ends the review and lets the line go out */
  const end = async (id: string, r: ReviewResult, agterm: FakeAgterm = s.agterm, f = s.f) => {
    agterm.reviews.get(id)!.end(r);
    await new Promise((d) => setTimeout(d, 5));
    s.clock.t += 60_000;
    await settle(f);
  };
  return { ...s, home, file, typed, end };
}

test("flow review opens the file over the agent's session and waits for the person; their notes are typed in once", async () => {
  const t = await atB();
  const r = await t.f.review({ session: "S9", file: t.file, cards: t.file, note: "Read\nthe plan" });
  assert.deepEqual(r, { id: "R1", chat: "no chat is set up: add a telegram section to $FLOWS_HOME/plugins.yaml (docs/plugins.md)" });
  assert.equal(t.agterm.calls.at(-1), `review S9 ${JSON.stringify({ title: "Read the plan", file: t.file, cards: t.file })}`);
  const run = t.f.store.getRun("p#1")!;
  assert.deepEqual([run.entries.b.wait?.human, run.entries.b.wait?.note, t.f.runSummary(run).review], [true, "Read the plan", "R1"]);
  assert.match((await t.f.review({ session: "S9", file: t.file, note: "again" }) as { error: string }).error, /open already \(R1\)/);
  await t.end("R1", submitted());
  assert.equal(t.typed().length, 1);
  assert.match(t.typed()[0], /▶ flow: the person reviewed "Read the plan": \{"notes":\[\{"lines":"3","text":"why\?"\}\],"replies":\[\]\}\n↳ Notes are feedback/);
  assert.equal(t.f.runSummary(t.f.store.getRun("p#1")!).review, null);
  await t.f.tickNow();
  assert.equal(t.agterm.reviewWaits, 1);
  await t.f.close();
});

test("once the agent starts on the answer the run no longer waits for the person, though agterm never said its turn was over", async () => {
  const t = await atB();
  const status = (s: string) => t.f.submit({ type: "agterm.status", data: { session: "S9", status: s }, source: "agterm" });
  const waits = () => t.f.runSummary(t.f.store.getRun("p#1")!).needsYou;
  await status("active");
  await t.f.review({ session: "S9", file: t.file, note: "x" });
  await status("blocked"); // agterm, for as long as the review is open
  assert.equal(waits(), true);
  await status("idle");
  await t.end("R1", submitted());
  assert.deepEqual([t.typed().length, waits()], [1, true]);
  await status("active");
  assert.equal(waits(), false);
  await t.f.close();
});

test("a cancel, another's submit and a lost review never read as an answer", async () => {
  const t = await atB();
  const cases: [ReviewResult, RegExp][] = [
    [{ outcome: "cancelled" }, /closed without an answer: nothing is approved/],
    [submitted("agent"), /submitted by agent, not by the person: this is not their answer and approves nothing/],
    [submitted(""), /submitted by someone, not by the person/],
    [{ outcome: "lost" }, /no longer knows the review "x": there is no answer, and nothing is approved/],
  ];
  for (const [i, [res, line]] of cases.entries()) {
    assert.deepEqual((await t.f.review({ session: "S9", file: t.file, note: "x" }) as { id: string }).id, `R${i + 1}`);
    await t.end(`R${i + 1}`, res);
    assert.equal(t.typed().length, i + 1);
    assert.match(t.typed()[i], line);
    assert.ok(!t.typed()[i].includes("why?") && !t.typed()[i].includes("the person reviewed"));
  }
  await t.f.close();
});

test("a long answer is named, not typed", async () => {
  const t = await atB();
  await t.f.review({ session: "S9", file: t.file, note: "x" });
  await t.end("R1", submitted("user", [{ text: "я".repeat(5000) }]));
  assert.match(t.typed()[0], /1 notes, 0 replies, too long to type here: read them with `agtermctl review result R1 --json`/);
  await t.f.close();
});

test("a restarted flowd takes up an open review; a wait that died is started again at the next tick", async () => {
  const t = await atB();
  await t.f.review({ session: "S9", file: t.file, note: "x" });
  t.agterm.reviews.get("R1")!.fail(new Error("agterm is gone"));
  await new Promise((d) => setTimeout(d, 5));
  await t.f.tickNow();
  assert.equal(t.agterm.reviewWaits, 2);
  await t.f.close();
  assert.equal(t.typed().length, 0);
  const next = await startFlowd(t.home, { agterm: t.agterm });
  next.clock.t = t.clock.t;
  assert.equal(t.agterm.reviewWaits, 3);
  t.agterm.reviews.get("R1")!.end(submitted());
  await new Promise((d) => setTimeout(d, 5));
  next.clock.t += 60_000;
  await settle(next.f);
  assert.equal(t.typed().length, 1);
  await next.f.close();
});

test("an answer after the run moved on is not typed, and the review was left open", async () => {
  const t = await atB();
  await t.f.review({ session: "S9", file: t.file, note: "x" });
  await t.f.submit({ type: "entry.report", data: { run: "p#1", entry: "b", outcome: "done", by: "human" }, source: "ui" });
  await settle(t.f);
  assert.equal(t.f.store.getRun("p#1")!.current, "c");
  assert.ok(!t.agterm.calls.some((c) => c.startsWith("cancel")));
  await t.end("R1", submitted());
  assert.equal(t.typed().length, 0);
  assert.deepEqual(t.f.store.openReviews(), []);
  await t.f.close();
});

test("a wait that cannot be set cancels the review it opened", async () => {
  const t = await atB();
  const submit = t.f.submit.bind(t.f);
  t.f.submit = async (e) => (e.type === "entry.wait" ? { error: "no" } : submit(e));
  assert.deepEqual(await t.f.review({ session: "S9", file: t.file, note: "x" }), { error: "no" });
  assert.equal(t.agterm.calls.at(-1), "cancel R1");
  assert.deepEqual([t.f.store.openReviews(), t.agterm.reviewWaits], [[], 0]);
  await t.f.close();
});

test("refused with what to do: no file, a flag for a revision, no step, zmx, no agterm", async () => {
  const t = await atB();
  const err = async (q: Partial<Parameters<typeof t.f.review>[0]>) => (await t.f.review({ session: "S9", note: "x", ...q }) as { error: string }).error;
  assert.match(await err({ file: "/none" }), /no file \/none/);
  assert.match(await err({ file: t.file, cards: "/none" }), /no file \/none/);
  assert.match(await err({ diff: { cwd: "/", revs: ["--output=/x"], paths: [] } }), /--output=\/x is not a revision/);
  assert.match(await err({ session: "S0", file: t.file }), /no open run|no active step/);
  t.agterm.failReview = "spawn agtermctl ENOENT";
  assert.match(await err({ file: t.file }), /agterm is not on this host: ask on a page with `flow ask`/);
  t.agterm.failReview = "agtermctl review open: cards.json: no such line";
  assert.equal(await err({ file: t.file }), t.agterm.failReview);
  assert.equal(t.f.store.getRun("p#1")!.entries.b.wait, undefined);
  const run = t.f.store.getRun("p#1")!;
  run.roles.pm = "zmx:Z1";
  t.f.store.saveRun(run);
  assert.match(await err({ run: "p#1", entry: "b", session: undefined, file: t.file }), /pm does not run in agterm.*flow ask/);
  await t.f.close();
});

test("HTTP: a review needs a note and a well-formed diff", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  s.agterm.addSession("S9");
  await s.call("POST", "/api/runs", { process: "p", bind: { pm: "S9" } });
  await settle(s.f);
  assert.equal((await s.call("POST", "/api/review", { session: "S9", file: "/x" })).status, 400);
  assert.equal((await s.call("POST", "/api/review", { session: "S9", note: "x", diff: { cwd: "/", revs: "main" } })).status, 400);
  assert.equal((await s.call("POST", "/api/review", { session: "S9", note: "x", diff: { cwd: "/", revs: ["main"], paths: ["src"] } })).body.id, "R1");
  await s.close();
});
