import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { loadDefs } from "../src/defs.ts";
import { shellEnv } from "../src/engine.ts";
import { serve } from "./http-helpers.ts";
import { makeHome, proc, settle, startFlowd, STEP_FILES } from "./daemon-helpers.ts";

const TASK = proc("  - {step: b, role: pm}\n  - {inner: true, role: pm}\n  - {step: c, role: pm}\n", "remark: b\nmax_runs: 5\n", "work");
const PLAIN = proc("  - {step: b, role: pm}\n", "", "plain");
const HOME = { ...STEP_FILES, ...TASK, ...PLAIN };
const ROUTER = { "processes/router.yaml": "description: d\ncwd: /tmp\ninbox: true\nroles: {router: {spawn: claude}}\nsteps: [{step: b, role: router}]\n" };
type T = Awaited<ReturnType<typeof at>>;

async function at(process = "work", autopilot = false, opts = {}) {
  const home = makeHome(HOME);
  const s = await startFlowd(home, opts);
  s.agterm.addSession("S9");
  await s.f.submit({ type: "run.start", data: { process, bind: { pm: "S9" } }, source: "ui" });
  await settle(s.f);
  const file = join(home, "plan.md");
  writeFileSync(file, "# Plan\n");
  const id = `${process}#1`;
  if (autopilot) assert.deepEqual(await s.f.setAutopilot(id, true), { run: id });
  return { ...s, id, file };
}
const typed = (t: { agterm: { calls: string[] } }, what: string) => t.agterm.calls.filter((c) => c.startsWith("type ") && c.includes(what));
const later = async (t: { clock: { t: number }; f: any }) => { await new Promise((d) => setTimeout(d, 5)); t.clock.t += 60_000; await settle(t.f); };
const wait = (t: T, human: boolean) => t.f.submit({ type: "entry.wait", data: { session: "S9", note: "hm", human }, source: "cli" });
const status = (t: T, s: string) => t.f.submit({ type: "agterm.status", data: { session: "S9", status: s }, source: "agterm" });
const summary = (t: T, id = t.id) => t.f.runSummary(t.f.store.getRun(id)!);

test("on autopilot a review and a wait for the person are refused, with what to do instead", async () => {
  const t = await at("work", true);
  for (const r of [await t.f.review({ session: "S9", file: t.file, note: "x" }), await wait(t, true)] as { error: string }[]) {
    assert.match(r.error, /^work#1 is on autopilot: the person is not asked\. Decide by your own recommendation/);
  }
  assert.deepEqual([t.f.store.openReviews(), t.agterm.calls.filter((c) => c.startsWith("review ")), summary(t).needsYou], [[], [], false]);
  assert.equal((await wait(t, false)).error, undefined, "its own waits stay");
  const show = t.f.show({ session: "S9" }) as { text: string };
  assert.match(show.text, /\nautopilot: on\. The person is not asked anything/);
  await t.f.close();
});

test("without autopilot all is as before, and a run that is no task has no switch", async () => {
  const t = await at();
  assert.equal(summary(t).autopilot, false);
  assert.ok("id" in await t.f.review({ session: "S9", file: t.file, note: "x" }));
  assert.ok(!(t.f.show({ session: "S9" }) as { text: string }).text.includes("autopilot"));
  await t.f.close();
  const p = await at("plain");
  assert.equal(summary(p).autopilot, null);
  assert.match((await p.f.setAutopilot("plain#1", true) as { error: string }).error, /has no autopilot/);
  await p.f.close();
});

test("only the switch sets it: the variable is refused in any case, from every way vars come in, and the plan is still shown", async () => {
  const s = await serve({ ...HOME });
  s.agterm.addSession("S9");
  await s.call("POST", "/api/runs", { process: "work", bind: { pm: "S9" } });
  await settle(s.f);
  const file = join(makeHome({}), "plan.md");
  writeFileSync(file, "# Plan\n");
  assert.ok("id" in await s.f.review({ session: "S9", file, note: "x" }));
  const ask = loadDefs(join(import.meta.dirname, "..", "examples"), new Set(), new Set()).processes.task.entries.find((e) => e.id === "ask-person")!.sh!;
  for (const key of ["autopilot", "AUTOPILOT", "Autopilot"]) {
    const vars = { [key]: "yes" };
    for (const r of [
      await s.call("POST", "/api/vars", { session: "S9", vars }), await s.call("POST", "/api/runs/work%231/vars", { vars }),
      await s.call("POST", "/api/runs", { process: "work", vars }),
    ]) assert.deepEqual([r.status, /only the person/.test(r.body.error)], [409, true], `${key}: ${JSON.stringify(r.body)}`);
  }
  const run = s.f.store.getRun("work#1")!;
  const env = shellEnv(run);
  assert.deepEqual([s.f.store.openRuns().length, s.f.runSummary(run).autopilot, s.f.runSummary(run).review, env.FLOW_VAR_AUTOPILOT], [1, false, "R1", undefined]);
  execFileSync("/bin/zsh", ["-c", ask], { env }); // exit 0: the next entry shows the plan
  await s.f.setAutopilot("work#1", true);
  assert.throws(() => execFileSync("/bin/zsh", ["-c", ask], { env: shellEnv(s.f.store.getRun("work#1")!), stdio: "pipe" }));
  assert.match((await s.call("POST", "/api/vars", { session: "S9", vars: { autopilot: "" } })).body.error, /only the person/);
  assert.equal(s.f.runSummary(s.f.store.getRun("work#1")!).autopilot, true);
  await s.close();
});

test("flow ask on autopilot says to decide, not where else to ask, when no pages are served", async () => {
  const t = await at("work", true);
  for (const q of [{ file: t.file }, { link: "https://x.example/q" }]) {
    const r = await t.f.ask({ session: "S9", note: "x", ...q }) as { error: string };
    assert.match(r.error, /^work#1 is on autopilot: the person is not asked\. Decide by/);
  }
  await t.f.close();
});

test("switched on over an open review: it is withdrawn, the agent goes on, the review's end says nothing more", async () => {
  const t = await at();
  await status(t, "active");
  await t.f.review({ session: "S9", file: t.file, note: "The plan" });
  await status(t, "completed");
  assert.equal(summary(t).needsYou, true);
  await t.f.setAutopilot("work#1", true);
  assert.deepEqual([summary(t).needsYou, summary(t).review, t.agterm.calls.includes("cancel R1")], [false, null, true]);
  t.agterm.reviews.get("R1")!.end({ outcome: "cancelled" });
  await later(t);
  assert.equal(typed(t, "turned autopilot on for work#1: what you asked (\"The plan\") gets no answer. Decide by").length, 1);
  assert.equal(typed(t, "closed without an answer").length, 0);
  await t.f.setAutopilot("work#1", true);
  await later(t);
  assert.equal(typed(t, "turned autopilot on").length, 1, "a second press changes nothing");
  await t.f.setAutopilot("work#1", false);
  await status(t, "active");
  assert.ok("id" in await t.f.review({ session: "S9", file: t.file, note: "again" }), "off: it asks as usual");
  await t.f.close();
});

test("switched on over a plain wait tells the agent; with nothing asked it types nothing", async () => {
  const t = await at();
  await t.f.setAutopilot("work#1", true);
  await later(t);
  assert.equal(typed(t, "turned autopilot on").length, 0);
  await t.f.setAutopilot("work#1", false);
  await status(t, "active");
  await wait(t, true);
  await status(t, "completed");
  await t.f.setAutopilot("work#1", true);
  await later(t);
  assert.equal(typed(t, "what you asked (\"hm\")").length, 1);
  await t.f.close();
});

test("a review that was opening when autopilot came on is taken back", async () => {
  const t = await at();
  const open = t.agterm.openReview.bind(t.agterm);
  t.agterm.openReview = async (s, o) => { const id = await open(s, o); await t.f.setAutopilot("work#1", true); return id; };
  assert.match((await t.f.review({ session: "S9", file: t.file, note: "x" }) as { error: string }).error, /is on autopilot/);
  assert.deepEqual([t.f.store.openReviews(), t.agterm.calls.includes("cancel R1")], [[], true]);
  await t.f.close();
});

test("a nested run follows the task it works for, switched before or while it asks", async () => {
  const t = await at();
  await t.f.submit({ type: "entry.report", data: { session: "S9", outcome: "done" }, source: "cli" });
  await settle(t.f);
  await t.f.submit({ type: "run.start", data: { process: "plain", bind: { pm: "S9" } }, source: "cli" });
  await status(t, "completed");
  await later(t);
  assert.deepEqual([t.f.store.getRun("plain#1")?.parent?.run, summary(t, "plain#1").autopilot], ["work#1", null]);
  await status(t, "active");
  assert.equal((await wait(t, true)).error, undefined);
  await status(t, "completed");
  await t.f.setAutopilot("work#1", true);
  await later(t);
  assert.equal(typed(t, "turned autopilot on for work#1").length, 1);
  assert.equal(summary(t, "plain#1").needsYou, false);
  await status(t, "active");
  assert.match((await wait(t, true)).error!, /^work#1 is on autopilot/);
  await t.f.close();
});

test("a question page asked before takes no answer once autopilot is on", async () => {
  const s = await serve({ ...HOME });
  s.agterm.addSession("S9");
  await s.f.submit({ type: "run.start", data: { process: "work", bind: { pm: "S9" } }, source: "ui" });
  await settle(s.f);
  const q = { token: "t", run: "work#1", entry: "b", iteration: 1, role: "pm", url: "https://x.example/r/t", created: 1 };
  s.f.store.addQuestion(q);
  assert.equal((s.f as any).questionOpen(q), true);
  assert.deepEqual((await s.call("POST", "/api/runs/work%231/autopilot", { on: true })).body, { run: "work#1" });
  assert.equal((s.f as any).questionOpen(q), false);
  await s.close();
});

test("HTTP: the switch takes a boolean, a run there is, and a task", async () => {
  const s = await serve({ ...HOME });
  for (const process of ["work", "plain"]) await s.call("POST", "/api/runs", { process });
  const flip = async (id: string, on: unknown) => (await s.call("POST", `/api/runs/${encodeURIComponent(id)}/autopilot`, { on })).status;
  assert.deepEqual([await flip("work#1", "yes"), await flip("nope#1", true), await flip("plain#1", true), await flip("work#1", true)], [400, 404, 409, 200]);
  await s.f.submit({ type: "run.stop", run: "work#1", data: {}, source: "ui" });
  assert.equal(await flip("work#1", false), 409, "it has ended");
  await s.close();
});

test("a message takes autopilot to the task it starts or reaches; one without it changes nothing there", async () => {
  const s = await serve({ ...HOME, ...ROUTER });
  const write = async (text: string, autopilot?: unknown) => { const r = await s.call("POST", "/api/inbox", { text, autopilot }); await later(s); return r; };
  assert.equal((await write("x", "yes")).status, 400);
  for (const [text, on] of [["a", true], ["b", false], ["c", true], ["d", false], ["e", true], ["f", true]] as const) assert.equal((await write(text, on)).status, 200);
  const router = s.f.store.getRun("router#1")!.roles.router;
  const route = (b: object) => s.call("POST", "/api/route", { session: router, ...b });
  const on = (id: string) => s.f.store.getRun(id)!.vars.autopilot === "yes";
  for (const key of ["autopilot", "AUTOPILOT"]) assert.match((await route({ ids: [2], start: "work", vars: { [key]: "yes" } })).body.error, /only the person/);
  await route({ ids: [1], start: "work" });
  await route({ ids: [2], start: "work" });
  await later(s);
  assert.deepEqual([on("work#1"), on("work#2")], [true, false]);
  const kept = await route({ ids: [4], to: "work#1" });
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  assert.equal(on("work#1"), true, "a remark without it leaves the task as it is");
  await route({ ids: [3], offer: "work#2" });
  assert.equal(on("work#2"), false, "offered is not sent");
  assert.equal((await s.call("POST", "/api/inbox/3/send")).status, 200);
  assert.equal(on("work#2"), true);
  await s.f.setAutopilot("work#2", false);
  await s.f.submit({ type: "run.stop", run: "work#2", data: {}, source: "ui" });
  await settle(s.f);
  const back = await route({ ids: [5], to: "work#2" });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(on("work#2"), true, "brought back with it");
  await route({ ids: [6], start: "plain" });
  assert.equal(s.f.store.getRun("plain#1")!.vars.autopilot, undefined, "no task");
  await s.close();
});
