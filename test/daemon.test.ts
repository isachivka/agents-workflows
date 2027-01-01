import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionInfo } from "../src/agterm.ts";
import type { Flowd } from "../src/daemon.ts";
import { FakeAgterm, draftBox, STEP_FILES, makeHome, proc, settle, startFlowd, watches, resetWatches, previouses, subs, pluginCtx, ctxOf, resetSubs } from "./daemon-helpers.ts";

const TWO = proc("  - {step: b, role: pm}\n  - {step: c, role: pm}\n");
const start = (process: string, bind?: Record<string, string>) => ({ type: "run.start", data: { process, bind }, source: "test" });
const status = (session: string, s: string) => ({ type: "agterm.status", data: { session, status: s }, source: "agterm" });
const report = (data: Record<string, unknown>) => ({ type: "entry.report", data, source: "cli" });

test("a start spawns the role with the nudge as its first prompt, binds it and marks it delivered", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  assert.deepEqual(await f.submit(start("p")), { run: "p#1" });
  await settle(f);
  assert.equal(agterm.calls.length, 1);
  assert.ok(agterm.calls[0].startsWith("spawn S1 p | p#1 pm | /tmp | claude '▶ flow: step b · p#1 it.1"), agterm.calls[0]);
  const run = f.store.getRun("p#1")!;
  assert.equal(run.roles.pm, "S1");
  assert.ok(run.entries.b.deliveredAt);
  await f.close();
});

test("a report from the session advances; the next line waits for an idle session and the spawn grace", async () => {
  const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  await f.submit(start("p"));
  await settle(f);
  await f.submit(status("S1", "active"));
  assert.deepEqual(await f.submit(report({ session: "S1", outcome: "done", note: "ok" })), { run: "p#1" });
  await settle(f);
  assert.deepEqual(agterm.typed(), []);
  await f.submit(status("S1", "completed"));
  await settle(f);
  assert.deepEqual(agterm.typed(), []);
  clock.t += 17_000; // 15 s spawn grace + 2 s gap
  await settle(f);
  assert.deepEqual(agterm.typed(), ["type S1 ▶ flow: step c · p#1 it.1 — run `flow show` for the instructions"]);
  assert.ok(f.store.getRun("p#1")!.entries.c.deliveredAt);
  await f.close();
});

test("a second flow done from the same session cannot close the next step before it arrives", async () => {
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  await f.submit(start("p"));
  await settle(f);
  await f.submit(status("S1", "active"));
  await f.submit(report({ session: "S1", outcome: "done" }));
  const second = await f.submit(report({ session: "S1", outcome: "done" }));
  assert.equal(second.error, "step c has not reached the agent yet");
  assert.equal(f.store.getRun("p#1")!.entries.c.status, "active");
  await f.close();
});

test("reports that cannot be placed are refused with a reason", async () => {
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  await f.submit(start("p"));
  await settle(f);
  assert.equal((await f.submit(report({ session: "S9", outcome: "done" }))).error, "no open run is bound to this session");
  assert.match((await f.submit(report({ outcome: "done" }))).error!, /no session/);
  assert.equal((await f.submit(report({ session: "S1", outcome: "maybe" }))).error, "outcome must be done or failed");
  await f.close();
});

test("broadcast events wake matching waits and start triggered processes; over max_runs they queue", async () => {
  resetWatches();
  const home = makeHome({
    ...STEP_FILES,
    ...proc("  - {id: w, wait_for: {on: test.ping, where: {k: \"1\"}}}\n  - {step: c, role: human}\n"),
    ...proc("  - {step: b, role: pm}\n", "triggers:\n  - {on: flow.run.done, where: {process: p}}\n", "q"),
  });
  const { f } = await startFlowd(home);
  await f.submit(start("p"));
  assert.deepEqual(watches(), ["p#1/w"]);
  await f.submit({ type: "test.ping", data: { k: "2" }, source: "test" });
  assert.equal(f.store.getRun("p#1")!.entries.w.status, "waiting");
  await f.submit({ type: "test.ping", data: { k: "1" }, source: "test" });
  assert.equal(f.store.getRun("p#1")!.current, "c");
  await f.submit(report({ run: "p#1", entry: "c", outcome: "done", by: "human" }));
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.status, "done");
  assert.ok(f.store.getRun("q#1"), "q was started by p's flow.run.done");
  await f.submit({ type: "flow.run.done", data: { process: "p", run: "p#x" }, source: "test" });
  await settle(f);
  assert.equal(f.store.getRun("q#2")!.status, "queued");
  assert.equal(f.store.getRun("q#2")!.queuedEvent?.type, "flow.run.done");
  await f.close();
});

test("a plugin whose async watch rejects fails only its own wait: flowd stays up and another run moves on", async () => {
  resetWatches();
  const FLAKY = 'export default { name: "flaky", events: ["ping"], async watch() { throw new Error("flaky is down"); } };\n';
  const home = makeHome({ ...STEP_FILES, "plugins/flaky.ts": FLAKY,
    ...proc("  - {id: w, wait_for: flaky.ping}\n  - {step: c, role: human}\n"),
    ...proc("  - {id: w, wait_for: test.ping}\n  - {step: c, role: human}\n", "", "q") });
  const { f } = await startFlowd(home);
  await f.submit(start("p"));
  await f.submit(start("q"));
  await settle(f);
  await new Promise((r) => setTimeout(r, 5));
  const flaky = f.plugins.status().find((s) => s.name === "flaky")!;
  assert.deepEqual(flaky.watches.map((x) => [x.run, x.error]), [["p#1", "flaky is down"]]);
  await f.submit({ type: "test.ping", data: {}, source: "test" });
  assert.equal(f.store.getRun("q#1")!.current, "c", "the neighbour's wait was woken");
  assert.equal(f.store.getRun("p#1")!.entries.w.status, "waiting", "the failing wait stays, to be retried");
  await f.close();
});

test("an event flowd cannot take (circular data) fails the plugin that sent it, not flowd", async () => {
  resetWatches();
  const BAD = 'export default { name: "bad", events: ["ping"], watch(w, ctx) { const t = setTimeout(() => { const d = {}; d.self = d; ctx.emit({ type: "ping", run: w.run, entry: w.entry, data: d }); }, 1); return () => clearTimeout(t); } };\n';
  const home = makeHome({ ...STEP_FILES, "plugins/bad.ts": BAD,
    ...proc("  - {id: w, wait_for: bad.ping}\n  - {step: c, role: human}\n"),
    ...proc("  - {id: w, wait_for: test.ping}\n  - {step: c, role: human}\n", "", "q") });
  const { f } = await startFlowd(home);
  await f.submit(start("p"));
  await f.submit(start("q"));
  await settle(f);
  await new Promise((r) => setTimeout(r, 10));
  const bad = f.plugins.status().find((s) => s.name === "bad")!;
  assert.match(bad.lastError ?? "", /^bad\.ping: flowd could not take the event: /);
  await f.submit({ type: "test.ping", data: {}, source: "test" });
  assert.equal(f.store.getRun("q#1")!.current, "c");
  await f.close();
});

test("a gh-like wait that failed for want of vars.pr picks up a pr set later and wakes the run", async () => {
  const NEEDPR = 'export default { name: "needpr", events: ["ready"], watch(w, ctx) { if (!w.vars.pr) throw new Error("needpr.ready needs a PR (vars.pr)"); const t = setTimeout(() => ctx.emit({ type: "ready", run: w.run, entry: w.entry, data: { pr: w.vars.pr } }), 1); return () => clearTimeout(t); } };\n';
  const home = makeHome({ ...STEP_FILES, "plugins/needpr.ts": NEEDPR, ...proc("  - {id: w, wait_for: needpr.ready}\n  - {step: c, role: human}\n") });
  const { f } = await startFlowd(home);
  await f.submit(start("p"));
  await settle(f);
  const needpr = () => f.plugins.status().find((s) => s.name === "needpr")!;
  assert.equal(needpr().watches[0].error, "needpr.ready needs a PR (vars.pr)");
  await f.submit({ type: "run.set", run: "p#1", data: { vars: { pr: "https://example.com/o/r/pull/7" } }, source: "cli" });
  for (let i = 0; i < 50 && f.store.getRun("p#1")!.current !== "c"; i++) { await new Promise((r) => setTimeout(r, 10)); await settle(f); }
  assert.equal(f.store.getRun("p#1")!.current, "c", "the retry saw the new pr and the event woke the wait");
  await f.close();
});

test("after a restart, waits are re-armed and queued lines are delivered; stale nudges are dropped", async () => {
  resetWatches();
  const home = makeHome({
    ...STEP_FILES,
    ...proc("  - {step: b, role: pm}\n  - {id: w, wait_for: test.ping}\n"),
    ...proc("  - {step: c, role: pm}\n", "", "q"),
  });
  const A = await startFlowd(home, { agterm: new FakeAgterm().addSession("S1", "S2") });
  await A.f.submit(status("S1", "active"));
  await A.f.submit(status("S2", "active"));
  await A.f.submit(start("p", { pm: "S1" }));
  await A.f.submit(report({ run: "p#1", entry: "b", outcome: "done", by: "human" }));
  await A.f.submit(start("q", { pm: "S2" }));
  await settle(A.f);
  assert.deepEqual(A.agterm.typed(), [], "b's nudge went stale, c's waits for S2");
  await A.f.close();

  resetWatches();
  const B = await startFlowd(home, { agterm: new FakeAgterm().addSession("S1", "S2") });
  await settle(B.f);
  assert.deepEqual(watches(), ["p#1/w"]);
  assert.deepEqual(B.agterm.typed(), ["type S2 ▶ flow: step c · q#1 it.1 — run `flow show` for the instructions"]);
  await B.f.close();
});

/** The tick's check, `s` seconds later. */
const later = async (x: { f: Flowd; clock: { t: number } }, s: number) => {
  x.clock.t += s * 1000;
  await x.f.tickNow();
  await settle(x.f);
};

test("a bound session missing from agterm since startup is treated as closed after a minute, not before", async () => {
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const A = await startFlowd(home, { agterm: new FakeAgterm().addSession("S1") });
  await A.f.submit(start("p", { pm: "S1" }));
  await A.f.close();
  const B = await startFlowd(home, { agterm: new FakeAgterm() });
  await settle(B.f);
  await later(B, 59);
  assert.equal(B.f.store.getRun("p#1")!.roles.pm, "S1");
  await later(B, 1);
  assert.equal(B.f.store.getRun("p#1")!.roles.pm, null);
  await B.f.close();
});

// Live on 2027-01-01: agterm restarted, three typings failed in three seconds, and a run stopped as "session closed"
// while its session came back with agterm.
test("agterm away for a while closes no session: the line goes out once when it is back", async () => {
  const x = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  x.agterm.down = true;
  await x.f.submit(start("p", { pm: "S1" }));
  for (let i = 0; i < 30; i++) await later(x, 5);
  x.agterm.down = false;
  x.agterm.failType = 8; // it answers, but takes no text yet
  await settle(x.f);
  assert.deepEqual([x.f.store.getRun("p#1")!.status, x.f.store.getRun("p#1")!.roles.pm, x.agterm.typed()], ["running", "S1", []]);
  await settle(x.f);
  assert.equal(x.agterm.typed().length, 1);
  await x.f.close();
});

test("a half list while agterm brings its sessions back closes none", async () => {
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const A = await startFlowd(home, { agterm: new FakeAgterm().addSession("S1") });
  await A.f.submit(start("p", { pm: "S1" }));
  await A.f.close();
  const B = await startFlowd(home, { agterm: new FakeAgterm() });
  await later(B, 30);
  B.agterm.addSession("S1");
  await later(B, 40);
  assert.equal(B.f.store.getRun("p#1")!.roles.pm, "S1");
  // gone, gone, there but taking no text, gone: the minute starts again
  B.agterm.sessions = [];
  await later(B, 5);
  await later(B, 40);
  B.agterm.addSession("S1");
  B.agterm.failType = 1;
  await later(B, 10);
  B.agterm.sessions = [];
  await later(B, 10);
  await later(B, 50);
  assert.equal(B.f.store.getRun("p#1")!.roles.pm, "S1");
  // no list says nothing either way: it starts again too
  B.agterm.down = true;
  await later(B, 5);
  B.agterm.down = false;
  await later(B, 30);
  await later(B, 50);
  assert.equal(B.f.store.getRun("p#1")!.roles.pm, "S1");
  await later(B, 10);
  assert.equal(B.f.store.getRun("p#1")!.roles.pm, null);
  await B.f.close();
});

// A line waiting for the session asks agterm every second, between the ticks: what it learns counts too.
test("a session a waiting line saw, or a list it did not get, between two ticks starts the minute again", async () => {
  for (const between of ["typing fails", "covered", "no list"]) {
    const x = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
    const role = () => x.f.store.getRun("p#1")!.roles.pm;
    x.agterm.failType = 1_000;
    await x.f.submit(start("p", { pm: "S1" }));
    x.agterm.sessions = [];
    await later(x, 0);
    x.clock.t += 59_000;
    if (between === "no list") x.agterm.down = true;
    else x.agterm.addSession("S1");
    if (between === "covered") x.agterm.sessions[0].overlay = true;
    await x.f.flush(); // no tick
    x.agterm.down = false;
    x.agterm.sessions = [];
    await later(x, 1);
    assert.equal(role(), "S1", between);
    await later(x, 59);
    assert.equal(role(), "S1", between);
    await later(x, 1);
    assert.equal(role(), null, between);
    await x.f.close();
  }
});

test("a definition edit that removes the current entry stops the run at the next tick", async () => {
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const { f } = await startFlowd(home);
  await f.submit(start("p"));
  await settle(f);
  writeFileSync(join(home, "processes/p.yaml"), "description: d\ncwd: /tmp\nroles: {pm: {spawn: claude}}\nsteps:\n  - {step: c, role: pm}\n");
  f.reloadDefs();
  await f.tickNow();
  const run = f.store.getRun("p#1")!;
  assert.equal(run.status, "needs-human");
  assert.equal(run.reason, "entry b no longer exists");
  writeFileSync(join(home, "processes/p.yaml"), "description: [");
  f.reloadDefs();
  assert.match((await f.submit(start("p"))).error!, /no valid process p: yaml/);
  await f.close();
});

test("an edit that breaks a process or a step is not taken: open runs go on with the last good one, starts are refused", async () => {
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const { f } = await startFlowd(home);
  await f.submit(start("p"));
  await settle(f);
  writeFileSync(join(home, "processes/p.yaml"), "label: Errors: daily\n");
  writeFileSync(join(home, "steps/c.md"), "no frontmatter");
  f.reloadDefs();
  await f.tickNow();
  assert.deepEqual([f.store.getRun("p#1")!.status, f.defs.processes.p.entries.length, f.defs.steps.c.summary], ["running", 2, "c"]);
  assert.ok(f.defs.invalid["process:p"] && f.defs.invalid["step:c"]);
  assert.match((await f.submit(start("p"))).error!, /no valid process p: yaml/);
  await f.close();
});

test("a run stopped because its process was invalid or missing goes on once it is back", async () => {
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const { f } = await startFlowd(home);
  await f.submit(start("p"));
  await settle(f);
  const good = readFileSync(join(home, "processes/p.yaml"), "utf8");
  rmSync(join(home, "processes/p.yaml"));
  f.reloadDefs();
  await f.tickNow();
  assert.equal(f.store.getRun("p#1")!.reason, "process p is invalid or missing");
  writeFileSync(join(home, "processes/p.yaml"), good);
  f.reloadDefs();
  await f.tickNow();
  assert.deepEqual([f.store.getRun("p#1")!.status, f.store.getRun("p#1")!.reason], ["running", undefined]);
  await f.close();
});

test("three failed spawns stop the run with the reason", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  agterm.failSpawn = 3;
  await f.submit(start("p"));
  await settle(f);
  const run = f.store.getRun("p#1")!;
  assert.equal(run.status, "needs-human");
  assert.equal(run.reason, "spawn failed: no agterm");
  await f.close();
});

test("a line for a session agterm has not had for a minute stops the run as closed", async () => {
  const x = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm() });
  const { f } = x;
  await f.submit(start("p", { pm: "S1" }));
  await later(x, 0);
  assert.equal(f.store.getRun("p#1")!.status, "running");
  await later(x, 60);
  const run = f.store.getRun("p#1")!;
  assert.equal(run.roles.pm, null);
  assert.equal(run.status, "needs-human");
  assert.equal(run.reason, "role pm session closed");
  await f.close();
});

test("compact finishes on Claude's PostCompact report from the bound session", async () => {
  const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {do: compact, role: pm}\n  - {step: c, role: pm}\n") }),
    { agterm: new FakeAgterm().addSession("S1") });
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  assert.deepEqual(agterm.typed(), ["type S1 /compact"]);
  await f.submit({ type: "claude.compacted", data: { session: "S2" }, source: "claude" });
  assert.equal(f.store.getRun("p#1")!.entries.compact.status, "active");
  await f.submit({ type: "claude.compacted", data: { session: "S1" }, source: "claude" });
  clock.t += 2_000;
  await settle(f);
  assert.equal(agterm.typed()[1], "type S1 ▶ flow: step c · p#1 it.1 — run `flow show` for the instructions");
  await f.close();
});

test("plugin actions are run and reported", async () => {
  const ok = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {do: test.post, with: {m: hi}}\n  - {step: c, role: human}\n") }));
  await ok.f.submit(start("p"));
  await settle(ok.f);
  assert.equal(ok.f.store.getRun("p#1")!.current, "c");
  await ok.f.close();
  const bad = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {do: test.post, with: {fail: yes}}\n") }));
  await bad.f.submit(start("p"));
  await settle(bad.f);
  assert.equal(bad.f.store.getRun("p#1")!.reason, "test.post failed: post failed");
  await bad.f.close();
});

test("show renders the step for its session; preview renders against a run", async () => {
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  await f.submit(start("p"));
  await settle(f);
  const shown = f.show({ session: "S1" });
  assert.ok("text" in shown && shown.text.includes("Do B for p#1") && shown.text.includes("step b (role pm)"), JSON.stringify(shown));
  assert.deepEqual(f.show({ session: "S9" }), { error: "no open run is bound to this session" });
  assert.deepEqual(f.preview("run {{run.id}}", "p#1"), { text: "run p#1" });
  assert.deepEqual(f.preview("{{vars.x}}"), { error: "{{vars.x}} has no value" });
  await f.close();
});

test("show renders a human step's instructions with how to close it", async () => {
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {step: c, role: human}\n") }));
  await f.submit(start("p"));
  await settle(f);
  const shown = f.show({ run: "p#1", entry: "c" });
  assert.ok("text" in shown && shown.text.includes("Do C") && shown.text.includes("flow done --human --run 'p#1' --step c"), JSON.stringify(shown));
  await f.close();
});

test("a paused run holds its lines until resumed", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  await f.submit(status("S1", "active"));
  await f.submit(start("p", { pm: "S1" }));
  await f.submit({ type: "run.pause", run: "p#1", data: {}, source: "ui" });
  await f.submit(status("S1", "completed"));
  await settle(f);
  assert.deepEqual(agterm.typed(), []);
  await f.submit({ type: "run.resume", run: "p#1", data: {}, source: "ui" });
  await settle(f);
  assert.equal(agterm.typed().length, 1);
  await f.close();
});

test("a session already bound to an open run cannot be bound again", async () => {
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO, ...proc("  - {step: c, role: pm}\n", "", "q") }),
    { agterm: new FakeAgterm().addSession("X1") });
  await f.submit(start("p", { pm: "X1" }));
  assert.equal((await f.submit(start("q", { pm: "X1" }))).error, "session X1 is already bound to p#1");
  await f.submit(start("q"));
  assert.equal((await f.submit({ type: "role.bind", run: "q#1", data: { role: "pm", session: "X1", by: "human" }, source: "ui" })).error,
    "session X1 is already bound to p#1");
  await f.close();
});

// --- repo-review round 1 ---

test("a run that needs the human spawns nothing for its queued lines; a respawn spawns one agent", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  await f.submit(status("S1", "active"));
  await f.submit(start("p", { pm: "S1" })); // b's nudge waits: S1 is mid-turn
  await f.submit({ type: "agterm.closed", data: { session: "S1" }, source: "agterm" });
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.status, "needs-human");
  assert.deepEqual(agterm.calls.filter((c) => c.startsWith("spawn")), []);
  await f.submit({ type: "role.respawn", run: "p#1", data: { role: "pm" }, source: "ui" });
  await settle(f);
  assert.equal(agterm.calls.filter((c) => c.startsWith("spawn")).length, 1, agterm.calls.join("\n"));
  await f.close();
});

test("a run that ends on a typed line still types it", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {step: c, role: human}\n  - {do: type, role: pm, text: bye}\n") }),
    { agterm: new FakeAgterm().addSession("S1") });
  await f.submit(start("p", { pm: "S1" }));
  await f.submit(report({ run: "p#1", entry: "c", outcome: "done", by: "human" }));
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.status, "done");
  assert.deepEqual(agterm.typed(), ["type S1 bye"]);
  await f.close();
});

const SLOW_PLUGIN = `export default { name: "slow", actions: { wait() { return new Promise(() => {}); } } };\n`;

test("a plugin action still running when flowd restarts fails instead of hanging", async () => {
  const home = makeHome({ ...STEP_FILES, "plugins/slow.ts": SLOW_PLUGIN, ...proc("  - {do: slow.wait}\n  - {step: c, role: human}\n") });
  const A = await startFlowd(home);
  await A.f.submit(start("p"));
  await settle(A.f);
  assert.equal(A.f.store.getRun("p#1")!.entries["slow.wait"].status, "active");
  await A.f.close();
  const B = await startFlowd(home);
  await settle(B.f);
  const run = B.f.store.getRun("p#1")!;
  assert.equal(run.entries["slow.wait"].status, "failed");
  assert.match(run.reason ?? "", /flowd restarted while the action ran/);
  await B.f.close();
});

test("a live edit of a waiting entry's wait_for moves its watch", async () => {
  resetWatches();
  const home = makeHome({ ...STEP_FILES, ...proc("  - {id: w, wait_for: signal.go}\n  - {step: c, role: human}\n") });
  const { f } = await startFlowd(home);
  await f.submit(start("p"));
  assert.deepEqual(watches(), []);
  writeFileSync(join(home, "processes/p.yaml"), "description: d\ncwd: /tmp\nroles: {pm: {spawn: claude}}\nsteps:\n  - {id: w, wait_for: test.ping}\n  - {step: c, role: human}\n");
  f.reloadDefs();
  assert.deepEqual(watches(), ["p#1/w"]);
  await f.submit({ type: "test.ping", data: {}, source: "test" });
  assert.equal(f.store.getRun("p#1")!.current, "c");
  await f.close();
});

test("a refused start of a process triggered by flow.trigger.skipped does not feed itself", async () => {
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {step: c, role: human}\n", "triggers: [{on: flow.trigger.skipped}]\n", "n") }));
  await f.submit(start("n"));
  await f.submit({ type: "flow.trigger.skipped", data: { process: "x", trigger: "cron" }, source: "test" });
  await settle(f);
  const n = Number((f.store.db.prepare("SELECT count(*) AS n FROM events WHERE type = 'flow.trigger.skipped'").get() as { n: number }).n);
  assert.equal(n, 1, `${n} flow.trigger.skipped events`);
  await f.close();
});

test("a turn that ended while flowd was down still gets its reminder", async () => {
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const A = await startFlowd(home, { agterm: new FakeAgterm().addSession("S1") });
  await A.f.submit(start("p", { pm: "S1" }));
  await settle(A.f);
  await A.f.submit(status("S1", "active"));
  await A.f.close();
  const agterm = new FakeAgterm();
  agterm.sessions.push({ id: "S1", name: "S1", cwd: "/", workspace: "W", status: "idle" });
  const B = await startFlowd(home, { agterm });
  await settle(B.f);
  B.clock.t += 30_000;
  await B.f.tickNow();
  await settle(B.f);
  assert.ok(B.agterm.typed().some((t) => t.includes("step b is not closed")), B.agterm.typed().join("\n"));
  await B.f.close();
});

test("a session blocked on a permission prompt gets no line until its turn ends", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  await f.submit(status("S1", "active"));
  await f.submit(start("p", { pm: "S1" }));
  await f.submit(status("S1", "blocked"));
  await settle(f);
  assert.deepEqual(agterm.typed(), []);
  await f.submit(status("S1", "completed"));
  await settle(f);
  assert.equal(agterm.typed().length, 1);
  await f.close();
});

test("a wait whose with no longer renders after a restart stops the run", async () => {
  const yaml = (k: string) => `description: d\ncwd: /tmp\nroles: {pm: {spawn: claude}}\nsteps:\n  - {step: c, role: human}\n  - {id: w, wait_for: {on: test.ping, with: {k: "{{vars.${k}}}"}}}\n`;
  const home = makeHome({ ...STEP_FILES, "processes/p.yaml": yaml("k") });
  const A = await startFlowd(home);
  await A.f.submit(start("p"));
  await A.f.submit({ type: "run.set", run: "p#1", data: { vars: { k: "1" } }, source: "test" });
  await A.f.submit(report({ run: "p#1", entry: "c", outcome: "done", by: "human" }));
  assert.equal(A.f.store.getRun("p#1")!.entries.w.status, "waiting");
  await A.f.close();
  writeFileSync(join(home, "processes/p.yaml"), yaml("nope"));
  const B = await startFlowd(home);
  await settle(B.f);
  const run = B.f.store.getRun("p#1")!;
  assert.equal(run.status, "needs-human");
  assert.match(run.reason ?? "", /vars\.nope/);
  await B.f.close();
});

test("an on: trigger hands its event to the run's first entry", async () => {
  const { f } = await startFlowd(makeHome({
    ...STEP_FILES, "steps/greet.md": "---\nsummary: g\n---\nGot {{event.data.msg}} from {{event.type}}\n",
    ...proc("  - {step: greet, role: pm}\n", "triggers: [{on: signal.go}]\n"),
  }));
  await f.submit({ type: "signal.go", data: { msg: "hi" }, source: "cli" });
  await settle(f);
  const shown = f.show({ run: "p#1", entry: "greet" });
  assert.ok("text" in shown && shown.text.includes("Got hi from signal.go"), JSON.stringify(shown));
  await f.close();
});

// --- repo-review round 2 ---

test("a reload that leaves a wait_for unchanged keeps its watch", async () => {
  resetWatches();
  const home = makeHome({ ...STEP_FILES, ...proc("  - {id: w, wait_for: test.ping}\n  - {step: c, role: human}\n") });
  const { f } = await startFlowd(home);
  await f.submit(start("p"));
  assert.deepEqual(watches(), ["p#1/w"]);
  f.reloadDefs();
  assert.deepEqual(watches(), ["p#1/w"], "re-armed although nothing changed");
  await f.close();
});

test("a report stored before a crash wins over the restart's failure of the cut-off action", async () => {
  const home = makeHome({ ...STEP_FILES, "plugins/slow.ts": SLOW_PLUGIN, ...proc("  - {do: slow.wait}\n  - {step: c, role: human}\n") });
  const A = await startFlowd(home);
  await A.f.submit(start("p"));
  await settle(A.f);
  A.f.store.addEvent({ type: "entry.report", data: { run: "p#1", entry: "slow.wait", outcome: "done", by: "system" }, source: "flowd" });
  await A.f.close(); // the report is stored, never processed: as after a crash
  const B = await startFlowd(home);
  await settle(B.f);
  const run = B.f.store.getRun("p#1")!;
  assert.equal(run.entries["slow.wait"].status, "done");
  assert.equal(run.entries["slow.wait"].failures, 0, "a synthetic failure was processed first");
  assert.equal(run.current, "c");
  await B.f.close();
});

const QUICK_PLUGIN = `const g = globalThis as any;
export default { name: "quick", events: ["now"], watch(w: any, ctx: any) { if (g.__quickFire) ctx.emit({ type: "now", run: w.run, entry: w.entry }); return () => {}; } };
`;

test("an action started by a wait that fires right after a restart is not failed as cut off", async () => {
  (globalThis as any).__quickFire = false;
  const home = makeHome({ ...STEP_FILES, "plugins/slow.ts": SLOW_PLUGIN, "plugins/quick.ts": QUICK_PLUGIN,
    ...proc("  - {id: w, wait_for: quick.now}\n  - {do: slow.wait}\n  - {step: c, role: human}\n") });
  const A = await startFlowd(home);
  await A.f.submit(start("p"));
  assert.equal(A.f.store.getRun("p#1")!.entries.w.status, "waiting");
  await A.f.close();
  (globalThis as any).__quickFire = true;
  const B = await startFlowd(home);
  await settle(B.f);
  (globalThis as any).__quickFire = false;
  const run = B.f.store.getRun("p#1")!;
  assert.equal(run.entries["slow.wait"].status, "active", run.reason ?? "");
  assert.equal(run.status, "running");
  await B.f.close();
});

// --- plugin events as triggers ---

const TRIGGERED = (name: string, extra = "") =>
  proc("  - {step: c, role: human}\n", `triggers:\n  - {on: test.ping, with: {k: 1}${extra}}\n`, name);

test("processes with the same trigger share one subscription; its broadcast starts each of them", async () => {
  resetSubs();
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...TRIGGERED("a"), ...TRIGGERED("b") }));
  assert.equal(subs().length, 1);
  assert.deepEqual([...subs()[0].processes].sort(), ["a", "b"]);
  assert.equal(subs()[0].cwd, "/tmp");
  pluginCtx().emit({ type: "ping", data: { pr: "u1", n: 3 } });
  await settle(f);
  assert.deepEqual(f.store.getRun("a#1")!.vars, { pr: "u1", n: "3", trigger: "test.ping" });
  assert.ok(f.store.getRun("b#1"));
  await f.close();
});

test("a reload keeps unchanged subscriptions and replaces changed ones", async () => {
  resetSubs();
  const home = makeHome({ ...STEP_FILES, ...TRIGGERED("a"), ...TRIGGERED("b") });
  const { f } = await startFlowd(home);
  const first = subs()[0];
  writeFileSync(join(home, "processes/b.yaml"), "description: changed\ncwd: /tmp\ntriggers:\n  - {on: test.ping, with: {k: 1}}\nsteps:\n  - {step: c, role: human}\n");
  f.reloadDefs();
  assert.equal(subs()[0], first, "same subscription object: not recreated");
  writeFileSync(join(home, "processes/b.yaml"), "description: d\ncwd: /tmp\ntriggers:\n  - {on: test.ping, with: {k: 2}}\nsteps:\n  - {step: c, role: human}\n");
  f.reloadDefs();
  assert.equal(subs().length, 2);
  assert.deepEqual(subs()[0].processes, ["a"]);
  writeFileSync(join(home, "processes/a.yaml"), "description: d\ncwd: /tmp\nsteps:\n  - {step: c, role: human}\n");
  f.reloadDefs();
  assert.deepEqual(subs().map((s) => s.with.k), [2]);
  await f.close();
  assert.deepEqual(subs(), []);
});

// --- plugin triggers: final review ---

test("a subscription's event starts only the processes whose trigger it serves", async () => {
  resetSubs();
  const { f } = await startFlowd(makeHome({
    ...STEP_FILES,
    ...proc("  - {step: c, role: human}\n", "triggers:\n  - {on: test.ping, with: {k: 1}}\n", "a"),
    ...proc("  - {step: c, role: human}\n", "triggers:\n  - {on: test.ping, with: {k: 2}}\n", "b"),
  }));
  const k1 = subs().find((s) => s.with.k === 1);
  ctxOf(k1).emit({ type: "ping", data: { n: 1 } });
  await settle(f);
  assert.ok(f.store.getRun("a#1"), "a's subscription fired");
  assert.equal(f.store.getRun("b#1"), null, "b asked for k: 2, not k: 1");
  await f.close();
});

test("a subscription's event wakes no wait: waits have their own watch", async () => {
  resetSubs();
  const { f } = await startFlowd(makeHome({
    ...STEP_FILES,
    ...proc("  - {id: w, wait_for: test.ping}\n  - {step: c, role: human}\n", "", "waiter"),
    ...proc("  - {step: c, role: human}\n", "triggers:\n  - {on: test.ping}\n", "trig"),
  }));
  await f.submit(start("waiter"));
  ctxOf(subs()[0]).emit({ type: "ping", data: {} });
  await settle(f);
  assert.ok(f.store.getRun("trig#1"));
  assert.equal(f.store.getRun("waiter#1")!.entries.w.status, "waiting");
  await f.close();
});

const EAGER_PLUGIN = `export default { name: "eager", events: ["go"], watch(w: any, ctx: any) { if (!w.run) ctx.emit({ type: "go", data: {} }); return () => {}; } };\n`;

test("a subscription that fires at startup does not get its run's first action failed as cut off", async () => {
  const { f } = await startFlowd(makeHome({
    ...STEP_FILES, "plugins/slow.ts": SLOW_PLUGIN, "plugins/eager.ts": EAGER_PLUGIN,
    ...proc("  - {do: slow.wait}\n  - {step: c, role: human}\n", "triggers:\n  - {on: eager.go}\n", "e"),
  }));
  await settle(f);
  const run = f.store.getRun("e#1")!;
  assert.equal(run.entries["slow.wait"].status, "active");
  assert.equal(run.entries["slow.wait"].failures, 0, run.reason ?? "");
  await f.close();
});
test("flow wait from the agent's own session parks on its turn end; nothing but the nudge is typed", async () => {
  const { f, clock, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  await f.submit(status("S1", "active"));
  assert.deepEqual(await f.submit({ type: "entry.wait", data: { session: "S1", note: "review running" }, source: "cli" }), { run: "p#1" });
  assert.equal(f.store.getRun("p#1")!.entries.b.wait?.parked, false);
  await f.submit(status("S1", "completed"));
  clock.t += 120_000;
  await f.tickNow();
  await settle(f);
  assert.equal(agterm.typed().length, 1);
  const summary = f.runSummary(f.store.getRun("p#1")!);
  assert.equal(summary.agentWait?.note, "review running");
  assert.equal(summary.needsYou, false);
  await f.close();
});

test("a run summary carries its times and what the UI says about each entry", async () => {
  const steps = "  - {step: b, role: pm, on_fail: {goto: fix}}\n  - {id: wipe, do: clear, role: pm}\n"
    + "  - {step: c, role: human}\n  - {id: fix, step: c, role: pm, detour: true, after: {goto: b}}\n";
  const { f, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...proc(steps) }), { agterm: new FakeAgterm().addSession("S1") });
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  clock.t += 5_000;
  await f.submit(report({ run: "p#1", entry: "b", outcome: "done", note: "did b", by: "human" }));
  await settle(f);
  const s = f.runSummary(f.store.getRun("p#1")!);
  assert.equal(s.created, 1_000_000);
  assert.ok(s.updated >= 1_005_000);
  const [b, wipe, c, fix] = s.plan;
  assert.deepEqual([b.step, b.summary, b.note, b.onFail, b.after, b.do], ["b", "b", "did b", { goto: "fix" }, null, null]);
  assert.equal(typeof b.startedAt, "number");
  assert.deepEqual([wipe.kind, wipe.do, wipe.summary, wipe.step], ["action", "clear", null, null]);
  assert.deepEqual([c.kind, c.summary], ["human", "c"]);
  assert.deepEqual([fix.detour, fix.after, fix.startedAt], [true, { goto: "b" }, null]);
  await f.close();
});

test("a wait sent with --run/--step from another session after the agent's turn ended starts parked; --human puts the run under needs-you", async () => {
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1", "ME") });
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  await f.submit(status("S1", "active"));
  await f.submit(status("S1", "completed")); // no turn end will follow to park it
  await f.submit({ type: "entry.wait", data: { session: "ME", run: "p#1", entry: "b", note: "user reads the PR", human: true }, source: "cli" });
  const run = f.store.getRun("p#1")!;
  assert.equal(run.entries.b.wait?.parked, true);
  assert.equal(f.runSummary(run).needsYou, true);
  await f.close();
});

test("a wait declared while the agent's session is blocked or mid-turn parks on that turn's end, whoever sent it", async () => {
  // blocked: the flow wait call itself hit a permission prompt; the late active is the same turn
  const A = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  await A.f.submit(start("p", { pm: "S1" }));
  await settle(A.f);
  await A.f.submit(status("S1", "active"));
  await A.f.submit(status("S1", "blocked"));
  await A.f.submit({ type: "entry.wait", data: { session: "S1", note: "review running" }, source: "cli" });
  assert.equal(A.f.store.getRun("p#1")!.entries.b.wait?.parked, false);
  await A.f.submit(status("S1", "active"));
  await A.f.submit(status("S1", "completed"));
  A.clock.t += 40_000;
  await A.f.tickNow();
  await settle(A.f);
  assert.equal(A.agterm.typed().length, 1, A.agterm.typed().join("\n"));
  await A.f.close();
  // the user's own terminal while the agent is mid-turn: a repeated active must not use the wait up
  const B = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1", "ME") });
  await B.f.submit(start("p", { pm: "S1" }));
  await settle(B.f);
  await B.f.submit(status("S1", "active"));
  await B.f.submit({ type: "entry.wait", data: { session: "ME", run: "p#1", entry: "b", note: "user reads the PR", human: true }, source: "cli" });
  await B.f.submit(status("S1", "active"));
  await B.f.submit(status("S1", "completed"));
  const run = B.f.store.getRun("p#1")!;
  assert.equal(run.entries.b.wait?.parked, true);
  assert.equal(B.f.runSummary(run).needsYou, true);
  await B.f.close();
});

const TRUST_REASON = 'b: Claude Code asks whether to trust /tmp and flowd could not select it — open the session and choose "Yes, I trust this folder"';
const claudeConfig = (home: string, trusted: string[]) => {
  const path = join(home, "claude.json");
  writeFileSync(path, JSON.stringify({ projects: Object.fromEntries(trusted.map((p) => [p, { hasTrustDialogAccepted: true }])) }));
  return path;
};

const DIALOG = (yesSelected: boolean) => ["Accessing workspace:", " /tmp", "Is this a project you trust?",
  yesSelected ? "   No, exit" : " ❯ No, exit", yesSelected ? " ❯ Yes, I trust this folder" : "   Yes, I trust this folder",
  "Enter to confirm · Esc to cancel"].join("\n");
const pressed = (a: FakeAgterm) => a.calls.filter((c) => c.startsWith("press "));

test("flowd answers Claude's folder-trust dialog: Down, then Enter once Yes is selected", async () => {
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const agterm = new FakeAgterm();
  agterm.screens.set("S1", DIALOG(false));
  agterm.onPress = (s, k) => {
    if (k === "\x1b[B") agterm.screens.set(s, DIALOG(true));
    if (k === "\r") agterm.screens.set(s, "claude is up");
  };
  const { f } = await startFlowd(home, { agterm, claudeConfig: claudeConfig(home, ["/elsewhere"]), trustPollMs: 1 });
  await f.submit(start("p"));
  await settle(f);
  assert.deepEqual(pressed(agterm), ['press S1 "\\u001b[B"', 'press S1 "\\r"']);
  assert.equal(f.store.getRun("p#1")!.status, "running");
  await f.close();
});

test("when Yes cannot be selected, the run stops with the reason and resumes on the agent's first active", async () => {
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const agterm = new FakeAgterm();
  agterm.screens.set("S1", DIALOG(false)); // Down changes nothing
  const { f } = await startFlowd(home, { agterm, claudeConfig: claudeConfig(home, ["/elsewhere"]), trustPollMs: 1 });
  await f.submit(start("p"));
  await settle(f);
  // Down is tried a few times: a dialog just drawn may not take keys yet
  assert.deepEqual(pressed(agterm), Array(5).fill('press S1 "\\u001b[B"'));
  let run = f.store.getRun("p#1")!;
  assert.deepEqual([run.status, run.reason, run.startBlocked], ["needs-human", TRUST_REASON, "b"]);
  await f.submit(status("S1", "active"));
  run = f.store.getRun("p#1")!;
  assert.deepEqual([run.status, run.startBlocked], ["running", undefined]);
  await f.close();
});

test("a session not realized yet is read again, and its trust dialog answered", async () => {
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const agterm = new FakeAgterm();
  agterm.unrealized = 3;
  agterm.screens.set("S1", DIALOG(true));
  agterm.onPress = (s, k) => { if (k === "\r") agterm.screens.set(s, "claude is up"); };
  const { f } = await startFlowd(home, { agterm, claudeConfig: claudeConfig(home, ["/elsewhere"]), trustPollMs: 1 });
  await f.submit(start("p"));
  await settle(f);
  assert.deepEqual(pressed(agterm), ['press S1 "\\r"']);
  assert.equal(f.store.getRun("p#1")!.status, "running");
  await f.close();
});

test("no dialog within the window: nothing is pressed and the run goes on", async () => {
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const agterm = new FakeAgterm();
  const { f } = await startFlowd(home, { agterm, claudeConfig: claudeConfig(home, ["/elsewhere"]), trustPollMs: 1 });
  await f.submit(start("p"));
  await settle(f);
  assert.deepEqual(pressed(agterm), []);
  assert.equal(f.store.getRun("p#1")!.status, "running");
  await f.close();
});

test("a trusted folder, a non-claude spawn, or no Claude config is not stopped", async () => {
  const trusted = makeHome({ ...STEP_FILES, ...TWO });
  const a = await startFlowd(trusted, { claudeConfig: claudeConfig(trusted, ["/tmp"]) });
  await a.f.submit(start("p"));
  await settle(a.f);
  assert.equal(a.f.store.getRun("p#1")!.status, "running");
  await a.f.close();
  const codex = makeHome({ ...STEP_FILES, "processes/p.yaml": "description: d\ncwd: /tmp\nroles: {pm: {spawn: codex}}\nsteps:\n  - {step: b, role: pm}\n" });
  const b = await startFlowd(codex, { claudeConfig: claudeConfig(codex, []) });
  await b.f.submit(start("p"));
  await settle(b.f);
  assert.equal(b.f.store.getRun("p#1")!.status, "running");
  await b.f.close();
  const none = makeHome({ ...STEP_FILES, ...TWO });
  const c = await startFlowd(none);
  await c.f.submit(start("p"));
  await settle(c.f);
  assert.equal(c.f.store.getRun("p#1")!.status, "running");
  await c.f.close();
});

test("a line waits while the caret is past the prompt or an overlay is open; a suggestion does not hold it", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  agterm.columns.set("surface:S1:left", 17); // the user is typing
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  assert.deepEqual(agterm.typed(), []);
  agterm.columns.set("surface:S1:left", 2); // empty input box, whatever suggestion is drawn
  agterm.sessions[0].overlay = true;
  await settle(f);
  assert.deepEqual(agterm.typed(), []);
  agterm.sessions[0].overlay = false;
  await settle(f);
  assert.equal(agterm.typed().length, 1);
  await f.close();
});

test("an unreadable caret holds the line: it goes out once, when the caret reads as free", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  agterm.columns.set("surface:S1:left", -1); // type itself would work
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  assert.deepEqual(agterm.typed(), []);
  agterm.columns.set("surface:S1:left", 2);
  await settle(f);
  assert.equal(agterm.typed().length, 1);
  await f.close();
});

test("a wait re-armed by retry is handed the event that woke it; after a restart too", async () => {
  resetWatches();
  const home = makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm, wait_for: test.ping, on_fail: retry}\n  - {step: c, role: human}\n") });
  const A = await startFlowd(home, { agterm: new FakeAgterm().addSession("S1") });
  await A.f.submit(start("p", { pm: "S1" }));
  await A.f.submit({ type: "test.ping", data: { id: "R1" }, source: "test" });
  await settle(A.f);
  await A.f.submit(status("S1", "active"));
  await A.f.submit(report({ session: "S1", outcome: "failed", note: "waiting for re-review" }));
  assert.deepEqual(previouses(), [null, { type: "test.ping", data: { id: "R1" } }]);
  await A.f.close();
  resetWatches();
  const B = await startFlowd(home, { agterm: new FakeAgterm().addSession("S1") });
  await settle(B.f);
  assert.deepEqual(previouses(), [{ type: "test.ping", data: { id: "R1" } }]);
  await B.f.close();
});

test("a run on a pause says until when, and the plan says how long", async () => {
  const { f, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {step: c, role: human}\n  - {id: tail, wait: 2h}\n") }));
  await f.submit(start("p"));
  await f.submit(report({ run: "p#1", entry: "c", outcome: "done", by: "human" }));
  const sum = f.runSummary(f.store.getRun("p#1")!);
  assert.equal(sum.waitUntil, clock.t + 7_200_000);
  assert.equal(sum.plan.find((e) => e.id === "tail")!.waitMs, 7_200_000);
  clock.t += 7_200_000;
  await f.tickNow();
  assert.equal(f.store.getRun("p#1")!.status, "done");
  await f.close();
});

const SH = (steps: string) => proc(steps, "", "p");
const shellOpts = { shell: ["/bin/sh", "-c"] };

test("a shell entry that exits 0 is done with its last line; a failing one fails with the exit code and stderr", async () => {
  const home = makeHome({ ...STEP_FILES, ...SH("  - {id: ok, sh: 'echo first; echo \"pr=$FLOW_VAR_PR run=$FLOW_RUN\"'}\n  - {id: bad, sh: 'echo oops >&2; exit 3'}\n") });
  const { f } = await startFlowd(home, shellOpts);
  await f.submit(start("p"));
  await f.submit({ type: "run.set", run: "p#1", data: { vars: { pr: "u1" } }, source: "test" });
  await settle(f);
  const run = f.store.getRun("p#1")!;
  assert.equal(run.entries.ok.status, "done");
  assert.equal(run.entries.ok.note, "pr= run=p#1"); // vars set after the command started are not seen
  assert.equal(run.entries.bad.status, "failed");
  assert.equal(run.entries.bad.note, "exit 3: oops");
  assert.equal(run.status, "needs-human");
  await f.close();
});

test("a shell entry sees the run's vars and runs in its cwd", async () => {
  const home = makeHome({ ...STEP_FILES, ...SH("  - {id: show, sh: 'echo \"$FLOW_VAR_PR $FLOW_EVENT_N $(pwd -P)\"', cwd: '{{vars.dir}}', wait_for: signal.go}\n") });
  const { f } = await startFlowd(home, shellOpts);
  await f.submit(start("p"));
  await f.submit({ type: "run.set", run: "p#1", data: { vars: { pr: "u1", dir: home } }, source: "test" });
  await f.submit({ type: "signal.go", data: { n: 7 }, source: "test" });
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.entries.show.note, `u1 7 ${realpathSync(home)}`);
  await f.close();
});

test("a shell entry that runs too long is killed with everything it started and fails as timed out", async () => {
  // a compound command keeps sh as a parent: killing sh alone leaves sleep running (and, with dash,
  // holding the output open until it ends)
  const home = makeHome({ ...STEP_FILES, ...SH("  - {id: slow, sh: 'true; sh -c \"sleep 2; touch $FLOW_VAR_MARK\"', timeout: 1s}\n") });
  const mark = join(home, "survived");
  const { f } = await startFlowd(home, shellOpts);
  const t0 = Date.now();
  await f.submit({ type: "run.start", data: { process: "p", vars: { mark } }, source: "test" });
  await settle(f);
  const e = f.store.getRun("p#1")!.entries.slow;
  assert.deepEqual([e.status, e.note], ["failed", "timed out after 1s"]);
  assert.ok(Date.now() - t0 < 2_000, `took ${Date.now() - t0}ms`);
  await new Promise((r) => setTimeout(r, 1_500));
  assert.equal(existsSync(mark), false, "the command's children outlived the timeout");
  await f.close();
});

test("a shell entry cut off by a restart fails so on_fail decides", async () => {
  const home = makeHome({ ...STEP_FILES, ...SH("  - {id: slow, sh: 'true; sh -c \"sleep 2; touch $FLOW_VAR_MARK\"'}\n") });
  const mark = join(home, "survived");
  const A = await startFlowd(home, shellOpts);
  await A.f.submit({ type: "run.start", data: { process: "p", vars: { mark } }, source: "test" });
  await new Promise((r) => setTimeout(r, 300)); // the command is running
  await A.f.close();
  await new Promise((r) => setTimeout(r, 2_500));
  assert.equal(existsSync(mark), false, "the command's children outlived the restart");
  const B = await startFlowd(home, shellOpts);
  await settle(B.f);
  const e = B.f.store.getRun("p#1")!.entries.slow;
  assert.deepEqual([e.status, e.note], ["failed", "flowd restarted while the command ran"]);
  await B.f.close();
});

test("a hold queues a second run until the first moves on; the first to queue is served first", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm, hold: desk}\n  - {step: c, role: pm}\n") }));
  f.defs.processes.p.maxRuns = 3;
  await f.submit(start("p", { pm: "S1" }));
  await f.submit(start("p", { pm: "S2" }));
  await f.submit(start("p", { pm: "S3" }));
  agterm.addSession("S1", "S2", "S3");
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.entries.b.status, "active");
  assert.deepEqual(f.store.getRun("p#2")!.entries.b.queued?.hold, "desk");
  assert.deepEqual(f.runSummary(f.store.getRun("p#2")!).heldBy, { hold: "desk", run: "p#1" });
  await f.submit(report({ run: "p#1", entry: "b", outcome: "done", by: "human" }));
  await settle(f);
  assert.equal(f.store.getRun("p#2")!.entries.b.status, "active");
  assert.equal(f.store.getRun("p#3")!.entries.b.status, "waiting");
  await f.submit({ type: "run.stop", run: "p#2", data: {}, source: "test" });
  await settle(f);
  assert.equal(f.store.getRun("p#3")!.entries.b.status, "active");
  await f.close();
});

const TITLE_PLUGIN = `const g = globalThis as any;
export default { name: "titler", title({ vars }: any) { if (g.__titleFail) throw new Error("offline"); return vars.pr ? (g.__titles ?? {})[vars.pr] : undefined; } };\n`;

test("the run's title follows its PR: fetched when pr is set, refreshed on the timer, a failure keeps the old one", async () => {
  const g = globalThis as any;
  g.__titles = { "https://x/pull/1": "Fix the login timeout" };
  g.__titleFail = false;
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, "plugins/titler.ts": TITLE_PLUGIN, ...TWO }));
  await f.submit(start("p"));
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.vars.title, undefined);
  await f.submit({ type: "run.set", run: "p#1", data: { vars: { pr: "https://x/pull/1" } }, source: "test" });
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.vars.title, "Fix the login timeout");
  g.__titles["https://x/pull/1"] = "Fix the login timeout on slow networks";
  g.__titleFail = true;
  await f.refreshTitles();
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.vars.title, "Fix the login timeout");
  g.__titleFail = false;
  await f.refreshTitles();
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.vars.title, "Fix the login timeout on slow networks");
  await f.close();
});

test("a role spawns into the process's workspace under its name template", async () => {
  const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES,
    "processes/p.yaml": "description: d\ncwd: /tmp\nworkspace: Log sync\nroles: {pm: {spawn: claude, name: \"sync {{run.date}} {{role}}\"}}\nsteps:\n  - {step: b, role: pm}\n" }));
  clock.t = new Date(2026, 9, 8, 7, 0).getTime();
  await f.submit(start("p"));
  await settle(f);
  assert.ok(agterm.calls[0].startsWith("spawn S1 Log sync | sync 2026-10-08 pm | /tmp |"), agterm.calls[0]);
  await f.close();
});

test("a spawn whose answer was lost adopts the session it opened instead of spawning another", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  agterm.lostSpawn = 1;
  await f.submit(start("p"));
  await settle(f);
  await f.flush();
  await settle(f);
  assert.equal(agterm.calls.filter((c) => c.startsWith("spawn ")).length, 1);
  const run = f.store.getRun("p#1")!;
  assert.equal(run.roles.pm, "S1");
  assert.ok(run.entries.b.deliveredAt);
  await f.close();
});

test("a start over max_runs queues; it starts when a run ends, and the rest hear their new place", async () => {
  const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  agterm.addSession("S2", "S3");
  assert.deepEqual(await f.submit(start("p")), { run: "p#1" });
  const second = await f.submit({ type: "run.start", data: { process: "p", bind: { pm: "S2" }, vars: { title: "Second" } }, source: "test" });
  assert.deepEqual(second, { run: "p#2", queued: { position: 1, open: 1, max: 1 } });
  await f.submit(start("p", { pm: "S3" }));
  await settle(f);
  const q2 = f.store.getRun("p#2")!;
  assert.deepEqual([q2.status, q2.current, q2.vars.title, q2.roles.pm], ["queued", null, "Second", "S2"]);
  assert.deepEqual(f.runSummary(f.store.getRun("p#3")!).queue, { position: 2, open: 1, max: 1 });
  await f.submit({ type: "run.stop", run: "p#1", data: {}, source: "test" });
  await settle(f);
  assert.equal(f.store.getRun("p#2")!.status, "running");
  assert.equal(f.store.getRun("p#2")!.current, "b");
  clock.t += 20_000;
  await settle(f);
  assert.ok(agterm.typed().some((c) => c.startsWith("type S2 ▶ flow: step b · p#2")), agterm.typed().join("\n"));
  assert.ok(agterm.typed().includes("type S3 ▶ flow: p#3 is queued — now 1st in line (1 of 1 runs open). Nothing to do: it starts by itself."), agterm.typed().join("\n"));
  // a schedule does not queue
  await f.submit({ type: "run.start", data: { process: "p", trigger: "cron" }, source: "cron" });
  assert.equal(f.store.getRun("p#4"), null);
  await f.close();
});

test("max_working counts only working runs: one parked on a wait lets the next queued run start", async () => {
  const W = proc("  - {step: b, role: pm}\n  - {id: review, wait_for: signal.review}\n  - {step: c, role: pm}\n", "max_working: 2\n", "w");
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...W }));
  agterm.addSession("S1", "S2", "S3", "S4");
  for (const s of ["S1", "S2", "S3", "S4"]) await f.submit(start("w", { pm: s }));
  await settle(f);
  const status = () => ["w#1", "w#2", "w#3", "w#4"].map((id) => f.store.getRun(id)!.status);
  assert.deepEqual(status(), ["running", "running", "queued", "queued"]);
  assert.deepEqual(f.runSummary(f.store.getRun("w#4")!).queue, { position: 2, open: 2, max: 2 });
  // w#1 finishes b and parks on its review: w#3 starts, w#4 still waits
  await f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
  await f.submit({ type: "entry.report", data: { session: "S1", outcome: "done" }, source: "cli" });
  await settle(f);
  assert.equal(f.store.getRun("w#1")!.current, "review");
  assert.deepEqual(status(), ["running", "running", "running", "queued"]);
  // a run woken over the cap goes on: working runs may exceed it until they park
  await f.submit({ type: "signal.review", run: "w#1", data: {}, source: "test" });
  await settle(f);
  assert.equal(f.store.getRun("w#1")!.current, "c");
  assert.equal(f.store.getRun("w#4")!.status, "queued");
  // a schedule over the cap does not queue
  await f.submit({ type: "run.start", data: { process: "w", trigger: "cron" }, source: "cron" });
  assert.equal(f.store.getRun("w#5"), null);
  await f.close();
});

const HIB = (extra: string, name: string) => proc("  - {step: b, role: pm}\n  - {id: review, wait_for: signal.review}\n  - {step: c, role: pm}\n", extra, name);
async function parkedOnReview(name: string, extra: string) {
  const home = makeHome({ ...STEP_FILES, ...HIB(extra, name) });
  const t = await startFlowd(home);
  t.agterm.addSession("S1");
  await t.f.submit(start(name, { pm: "S1" }));
  await settle(t.f);
  await t.f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
  await t.f.submit({ type: "entry.report", data: { session: "S1", outcome: "done" }, source: "cli" });
  await t.f.submit({ type: "agterm.status", data: { session: "S1", status: "completed" }, source: "agterm" });
  await settle(t.f);
  const projects = join(home, "claude", "projects", "-tmp");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "c1.jsonl"), JSON.stringify({ type: "user", sessionId: "c1", cwd: "/tmp/w", timestamp: new Date().toISOString(),
    message: { content: `▶ flow: step b · ${name}#1 it.1 — run \`flow show\` for the instructions` } }) + "\n");
  return t;
}

test("hibernate: a parked run's idle agent is closed and resumed into its conversation by its next line", async () => {
  const { f, agterm, clock } = await parkedOnReview("h", "hibernate: 30m\n");
  assert.equal(f.store.getRun("h#1")!.current, "review");
  clock.t += 29 * 60_000;
  await f.tickNow();
  await settle(f);
  assert.equal(f.store.getRun("h#1")!.roles.pm, "S1", "not yet");
  clock.t += 2 * 60_000;
  await f.tickNow();
  await settle(f);
  let run = f.store.getRun("h#1")!;
  assert.deepEqual([run.status, run.roles.pm, run.asleep?.pm?.conversation, run.asleep?.pm?.cwd], ["running", null, "c1", "/tmp/w"]);
  assert.ok(agterm.calls.includes("close S1"), agterm.calls.join("\n"));
  assert.deepEqual(f.runSummary(run).asleep, ["pm"]);
  // the session's close is not taken for "role session closed"
  await f.submit({ type: "agterm.closed", data: { session: "S1" }, source: "agterm" });
  assert.equal(f.store.getRun("h#1")!.status, "running");
  // the review comes: the next step's line resumes the conversation
  await f.submit({ type: "signal.review", data: {}, source: "test" });
  await settle(f);
  const spawn = agterm.calls.find((c) => c.startsWith("spawn") && c.includes("--resume"));
  assert.ok(spawn?.includes("| /tmp/w | claude --resume 'c1' '▶ flow: step c · h#1 it.1"), agterm.calls.join("\n"));
  run = f.store.getRun("h#1")!;
  assert.equal(run.asleep, undefined);
  assert.ok(run.roles.pm, "bound to the new session");
  await f.close();
});

test("hibernate on an entry: 0s puts the agent to sleep at the first tick after its turn ends there; other entries keep the process's", async () => {
  const name = "e";
  const home = makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n  - {id: review, wait_for: signal.review, hibernate: 0s}\n  - {step: c, role: pm}\n", "", name) });
  const t = await startFlowd(home);
  t.agterm.addSession("S1");
  await t.f.submit(start(name, { pm: "S1" }));
  await settle(t.f);
  const projects = join(home, "claude", "projects", "-tmp");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "c1.jsonl"), JSON.stringify({ type: "user", sessionId: "c1", cwd: "/tmp/w", timestamp: new Date().toISOString(),
    message: { content: "▶ flow: step b · e#1 it.1 — run `flow show` for the instructions" } }) + "\n");
  // on b (no hibernate there, none on the process): never
  t.clock.t += 86_400_000;
  await t.f.tickNow();
  await settle(t.f);
  assert.equal(t.f.store.getRun("e#1")!.roles.pm, "S1");
  await t.f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
  await t.f.submit({ type: "entry.report", data: { session: "S1", outcome: "done" }, source: "cli" });
  await settle(t.f);
  await t.f.tickNow(); // parked on review, but the turn has not ended: awake
  await settle(t.f);
  assert.equal(t.f.store.getRun("e#1")!.roles.pm, "S1");
  await t.f.submit({ type: "agterm.status", data: { session: "S1", status: "completed" }, source: "agterm" });
  await t.f.tickNow();
  await settle(t.f);
  assert.deepEqual([t.f.store.getRun("e#1")!.roles.pm, t.f.store.getRun("e#1")!.asleep?.pm?.conversation], [null, "c1"]);
  await t.f.close();
});

test("hibernate: a run that ends leaves no idle agent behind; a process without hibernate keeps it", async () => {
  for (const [name, extra, closed] of [["x", "hibernate: 30m\n", true], ["y", "", false]] as const) {
    const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n", extra, name) }));
    agterm.addSession("S1");
    await f.submit(start(name, { pm: "S1" }));
    await settle(f);
    await f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
    await f.submit({ type: "entry.report", data: { session: "S1", outcome: "done" }, source: "cli" });
    assert.equal(f.store.getRun(`${name}#1`)!.status, "done");
    await f.tickNow(); // its last turn still runs: kept
    assert.ok(!agterm.calls.includes("close S1"));
    await f.submit({ type: "agterm.status", data: { session: "S1", status: "completed" }, source: "agterm" });
    await f.tickNow();
    await settle(f);
    assert.equal(agterm.calls.includes("close S1"), closed, name);
    await f.close();
  }
});

test("pause_on: after a restart the switch's pause holds before its plugin reports, and an agent that starts in a paused run is stopped once", async () => {
  const home = makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n", "pause_on: {on: test.ping, where: {allowed: false}}\nmax_runs: 5\n", "q") });
  const a = await startFlowd(home, { pauseKeyDelayMs: 0 });
  a.agterm.addSession("S1");
  await a.f.submit(start("q", { pm: "S1" }));
  await settle(a.f);
  ctxOf(subs().filter((w) => w.type === "test.ping").at(-1)).emit({ type: "test.ping", data: { allowed: false } });
  await settle(a.f);
  assert.equal(a.f.store.getRun("q#1")!.status, "paused");
  // the agent had not reported active yet: it does now, and is stopped; its stop turn is not stopped again
  await a.f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
  await settle(a.f);
  await a.f.submit({ type: "agterm.status", data: { session: "S1", status: "completed" }, source: "agterm" });
  await a.f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
  await settle(a.f);
  assert.equal(a.agterm.calls.filter((c) => c === 'press S1 "\\u001b"').length, 1, a.agterm.calls.join("\n"));
  assert.equal((await a.f.submit(start("q", {}))).queued?.position, 1);
  await a.f.close();
  resetSubs();
  // a new flowd on the same state: q#2 must not start before the plugin's first report
  const b = await startFlowd(home, { pauseKeyDelayMs: 0 });
  await settle(b.f);
  assert.equal(b.f.store.getRun("q#2")!.status, "queued");
  await b.f.close();
});

test("hibernate is strictly opt-in: without the key a run parked for days keeps its agent", async () => {
  const { f, agterm, clock } = await parkedOnReview("k", "");
  clock.t += 3 * 86_400_000;
  await f.tickNow();
  await settle(f);
  const run = f.store.getRun("k#1")!;
  assert.deepEqual([run.roles.pm, run.asleep], ["S1", undefined]);
  assert.ok(!agterm.calls.some((c) => c.startsWith("close")));
  await f.close();
});

test("hibernate: an agent woken in a run parked for long gets the full time after its own turn ends", async () => {
  const { f, agterm, clock } = await parkedOnReview("wk", "hibernate: 30m\n");
  clock.t += 3 * 60 * 60_000; // parked for hours: the agent sleeps
  await f.tickNow();
  await settle(f);
  assert.equal(f.store.getRun("wk#1")!.roles.pm, null);
  // the person wakes it and talks to it; its turn ends
  const { session } = await f.restoreSession("wk#1", "pm") as { session: string };
  await f.submit({ type: "agterm.status", data: { session, status: "active" }, source: "agterm" });
  await f.submit({ type: "agterm.status", data: { session, status: "completed" }, source: "agterm" });
  clock.t += 60_000;
  await f.tickNow();
  await settle(f);
  assert.equal(f.store.getRun("wk#1")!.roles.pm, session, "a minute after its answer it is still awake");
  // an unchanged status reported again does not restart the clock
  await f.submit({ type: "agterm.status", data: { session, status: "completed" }, source: "agterm" });
  clock.t += 30 * 60_000;
  await f.tickNow();
  await settle(f);
  assert.equal(f.store.getRun("wk#1")!.roles.pm, null, "idle 31 minutes since its turn: asleep");
  assert.ok(agterm.calls.includes(`close ${session}`), agterm.calls.join("\n"));
  await f.close();
});

test("hibernate leaves an agent that is mid-turn awake", async () => {
  const { f, agterm, clock } = await parkedOnReview("m", "hibernate: 30m\n");
  await f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
  clock.t += 60 * 60_000;
  await f.tickNow();
  await settle(f);
  assert.equal(f.store.getRun("m#1")!.roles.pm, "S1");
  assert.ok(!agterm.calls.some((c) => c.startsWith("close")));
  await f.close();
});

test("an agent that reports active before its session is bound has started: no false start alarm", async () => {
  const { f, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  // the fake spawns S1; the new agent's first status arrives before flowd binds it
  await f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
  await f.submit({ type: "run.start", data: { process: "p" }, source: "test" });
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.roles.pm, "S1");
  clock.t += 5 * 60_000;
  await f.tickNow();
  await settle(f);
  assert.deepEqual([f.store.getRun("p#1")!.status, f.store.getRun("p#1")!.entries.b.sawActive], ["running", true]);
  await f.close();
});

test("an agent already open that reports active before its line counts as delivered has started: no false start alarm", async () => {
  const agterm = new FakeAgterm().addSession("S9");
  const { f, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm });
  // the turn begins while the line is still being typed: its status is queued before the delivery is
  const type = agterm.type.bind(agterm);
  agterm.type = async (session, text) => {
    await type(session, text);
    void f.submit(status(session, "active"));
  };
  await f.submit(start("p", { pm: "S9" }));
  await settle(f);
  assert.equal(agterm.typed().length, 1);
  clock.t += 5 * 60_000;
  await f.tickNow();
  await settle(f);
  assert.deepEqual([f.store.getRun("p#1")!.status, f.store.getRun("p#1")!.entries.b.sawActive], ["running", true]);
  await f.close();
});

test("an agent already open that never starts on its line still stops the run", async () => {
  const agterm = new FakeAgterm().addSession("S9");
  const { f, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm });
  await f.submit(start("p", { pm: "S9" }));
  await settle(f);
  clock.t += 5 * 60_000;
  await f.tickNow();
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.status, "needs-human");
  await f.close();
});

test("respawn_lost: an agent whose session closes early in its step, before it reported, starts again once", async () => {
  const P = proc("  - {step: b, role: pm}\n  - {step: c, role: pm}\n", "respawn_lost: true\n", "r");
  const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...P }));
  await f.submit({ type: "run.start", data: { process: "r" }, source: "test" });
  await settle(f);
  const first = f.store.getRun("r#1")!.roles.pm!;
  clock.t += 60_000;
  await f.submit({ type: "agterm.closed", data: { session: first }, source: "agterm" });
  await settle(f);
  let run = f.store.getRun("r#1")!;
  assert.equal(run.status, "running");
  assert.ok(run.roles.pm, "spawned again");
  assert.equal(agterm.calls.filter((c) => c.startsWith("spawn")).length, 2);
  // a second loss in the same step goes to the person
  await f.submit({ type: "agterm.closed", data: { session: run.roles.pm! }, source: "agterm" });
  run = f.store.getRun("r#1")!;
  assert.deepEqual([run.status, run.reason], ["needs-human", "role pm session closed"]);
  await f.close();
});

test("without respawn_lost, or late in the step, a closed session stops the run as before", async () => {
  const { f, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO, ...proc("  - {step: b, role: pm}\n", "respawn_lost: true\n", "r") }));
  await f.submit({ type: "run.start", data: { process: "p" }, source: "test" });
  await settle(f);
  await f.submit({ type: "agterm.closed", data: { session: f.store.getRun("p#1")!.roles.pm! }, source: "agterm" });
  assert.equal(f.store.getRun("p#1")!.status, "needs-human");
  await f.submit({ type: "run.start", data: { process: "r" }, source: "test" });
  await settle(f);
  clock.t += 11 * 60_000;
  await f.submit({ type: "agterm.closed", data: { session: f.store.getRun("r#1")!.roles.pm! }, source: "agterm" });
  assert.equal(f.store.getRun("r#1")!.status, "needs-human");
  await f.close();
});

test("pause_on: the switch off pauses the process's running runs, stops an agent mid-turn and queues starts; on resumes only those", async () => {
  const P = proc("  - {step: b, role: pm}\n  - {step: c, role: pm}\n", "pause_on: {on: test.ping, where: {allowed: false}}\nmax_runs: 5\n", "w");
  const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO, ...P }), { pauseKeyDelayMs: 0 });
  agterm.addSession("S1", "S2", "S3");
  await f.submit(start("w", { pm: "S1" }));
  await f.submit(start("w", { pm: "S2" }));
  await f.submit(start("p", { pm: "S3" }));
  await settle(f);
  await f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" }); // w#1 mid-turn
  await f.submit({ type: "run.pause", run: "w#2", data: {}, source: "ui" }); // the person paused w#2 herself
  const sub = subs().filter((w) => w.type === "test.ping").at(-1);
  assert.ok(sub, "a standing subscription for pause_on");
  ctxOf(sub).emit({ type: "test.ping", data: { allowed: false } });
  await settle(f);
  assert.deepEqual([f.store.getRun("w#1")!.status, f.store.getRun("w#1")!.pausedBy, f.store.getRun("p#1")!.status], ["paused", "pause_on", "running"]);
  assert.ok(agterm.calls.includes('press S1 "\\u001b"'), agterm.calls.join("\n"));
  assert.ok(agterm.typed().some((c) => c.startsWith("type S1 ▶ flow: w#1 is paused: w's switch is off.")), agterm.typed().join("\n"));
  // a start while paused waits in line
  assert.equal((await f.submit(start("w", {}))).queued?.position, 1);
  await f.submit({ type: "agterm.status", data: { session: "S1", status: "completed" }, source: "agterm" }); // it stopped as told
  clock.t += 3 * 3_600_000; // a long pause: the step must not time out for it
  ctxOf(sub).emit({ type: "test.ping", data: { allowed: true } });
  await settle(f);
  assert.deepEqual(["w#1", "w#2", "w#3"].map((id) => f.store.getRun(id)!.status), ["running", "paused", "running"]);
  clock.t += 20_000;
  await settle(f);
  assert.ok(agterm.typed().some((c) => c.startsWith("type S1 ▶ flow: w#1 goes on: the switch is on again. Carry on with step b")), agterm.typed().join("\n"));
  await f.close();
});

test("pause_on: an idle agent of a run its switch paused sleeps at the next tick, without hibernate on the process", async () => {
  const home = makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n", "pause_on: {on: test.ping, where: {allowed: false}}\n", "z") });
  const { f, agterm } = await startFlowd(home, { pauseKeyDelayMs: 0 });
  agterm.addSession("S1");
  await f.submit(start("z", { pm: "S1" }));
  await settle(f);
  const projects = join(home, "claude", "projects", "-tmp");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "c1.jsonl"), JSON.stringify({ type: "user", sessionId: "c1", cwd: "/tmp/w", timestamp: new Date().toISOString(),
    message: { content: "▶ flow: step b · z#1 it.1 — run `flow show` for the instructions" } }) + "\n");
  await f.submit({ type: "agterm.status", data: { session: "S1", status: "completed" }, source: "agterm" });
  ctxOf(subs().filter((w) => w.type === "test.ping").at(-1)).emit({ type: "test.ping", data: { allowed: false } });
  await settle(f);
  await f.tickNow();
  await settle(f);
  assert.deepEqual([f.store.getRun("z#1")!.status, f.store.getRun("z#1")!.roles.pm, f.store.getRun("z#1")!.asleep?.pm?.conversation], ["paused", null, "c1"]);
  await f.close();
});

test("a pause does not count toward a step's timeout", async () => {
  const P = proc("  - {step: b, role: pm, timeout: 1h}\n", "", "t");
  const { f, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...P }));
  await f.submit({ type: "run.start", data: { process: "t" }, source: "test" });
  await settle(f);
  await f.submit({ type: "agterm.status", data: { session: f.store.getRun("t#1")!.roles.pm!, status: "active" }, source: "agterm" });
  clock.t += 30 * 60_000;
  await f.submit({ type: "run.pause", run: "t#1", data: {}, source: "ui" });
  clock.t += 5 * 3_600_000;
  await f.submit({ type: "run.resume", run: "t#1", data: {}, source: "ui" });
  clock.t += 20 * 60_000;
  await f.tickNow();
  assert.equal(f.store.getRun("t#1")!.entries.b.status, "active");
  clock.t += 15 * 60_000;
  await f.tickNow();
  assert.notEqual(f.store.getRun("t#1")!.entries.b.status, "active");
  await f.close();
});

test("a respawn closes the agent it replaces", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  agterm.addSession("S9");
  await f.submit(start("p", { pm: "S9" }));
  await settle(f);
  await f.submit({ type: "role.respawn", run: "p#1", data: { role: "pm" }, source: "ui" });
  await settle(f);
  assert.ok(agterm.calls.includes("close S9"), agterm.calls.join("\n"));
  assert.ok(f.store.getRun("p#1")!.roles.pm && f.store.getRun("p#1")!.roles.pm !== "S9");
  await f.close();
});

test("a /clear for a role whose session is gone is dropped: never a spawn with /clear as its prompt", async () => {
  const P = proc("  - {id: fresh, do: clear, role: pm}\n  - {step: b, role: pm}\n", "repeat: true\n", "c");
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...P }));
  agterm.addSession("S1");
  await f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" }); // busy: the /clear waits
  await f.submit(start("c", { pm: "S1" }));
  await f.submit({ type: "agterm.closed", data: { session: "S1" }, source: "agterm" });
  await settle(f);
  assert.ok(!agterm.calls.some((c) => c.startsWith("spawn") && c.includes("'/clear'")), agterm.calls.join("\n"));
  assert.ok(!f.store.pendingOutbox().some((r) => r.text === "/clear"), "dropped, not left to spawn later");
  await f.close();
});

// --- zmx as a second terminal ---

const ZMX = proc("  - {step: b, role: pm}\n  - {step: c, role: pm}\n", "terminal: zmx\n", "z");
const zmxFake = () => Object.assign(new FakeAgterm(), { prefix: "zmx:Z" });

test("a terminal: zmx process spawns through zmx, named flows-<run>-<role>-<spawn> and labelled; an agterm process through agterm", async () => {
  const zmx = zmxFake();
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO, ...ZMX }), { zmx });
  await f.submit(start("z"));
  await settle(f);
  assert.ok(zmx.calls[0]?.startsWith("spawn zmx:Z1 zmx | flows-z-1-pm-1 | /tmp | claude '▶ flow: step b · z#1 it.1"), zmx.calls[0]);
  assert.match(zmx.calls[0], / \| run=z\.1 role=pm flows_spawn=[0-9a-f]{24}$/);
  assert.equal(f.store.getRun("z#1")!.roles.pm, "zmx:Z1");
  await f.submit(start("p"));
  await settle(f);
  assert.deepEqual(agterm.calls.map((c) => c.split(" | ")[0]), ["spawn S1 p"]);
  assert.equal(zmx.calls.length, 1);
  await f.close();
});

test("a zmx session's lines and draft check go to zmx", async () => {
  const zmx = zmxFake();
  const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...ZMX }), { zmx });
  await f.submit(start("z"));
  await settle(f);
  await f.submit(status("zmx:Z1", "active"));
  await f.submit(report({ session: "zmx:Z1", outcome: "done" }));
  await f.submit(status("zmx:Z1", "completed"));
  zmx.sessions[0].overlay = true; // the fake's stand-in for "the user is typing"
  clock.t += 17_000;
  await settle(f);
  assert.deepEqual(zmx.typed(), []);
  zmx.sessions[0].overlay = false;
  await settle(f);
  assert.deepEqual(zmx.typed(), ["type zmx:Z1 ▶ flow: step c · z#1 it.1 — run `flow show` for the instructions"]);
  assert.deepEqual(agterm.typed(), []);
  await f.close();
});

test("a tick closes a zmx role whose session is gone; no zmx list while no run holds a zmx session", async () => {
  const zmx = zmxFake();
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO, ...ZMX }), { zmx });
  await f.submit(start("p"));
  await settle(f);
  await f.tickNow();
  assert.equal(zmx.trees, 0);
  await f.submit(start("z"));
  await settle(f);
  await f.tickNow();
  await settle(f);
  assert.equal(f.store.getRun("z#1")!.roles.pm, "zmx:Z1");
  zmx.sessions = [];
  await f.tickNow();
  await settle(f);
  assert.equal(f.store.getRun("z#1")!.roles.pm, null);
  assert.equal(f.store.getRun("p#1")!.roles.pm, "S1");
  await f.close();
});

test("at startup a zmx session is looked for in zmx, not agterm", async () => {
  const home = makeHome({ ...STEP_FILES, ...ZMX });
  const zmx = zmxFake();
  const A = await startFlowd(home, { zmx });
  await A.f.submit(start("z"));
  await settle(A.f);
  await A.f.close();
  const B = await startFlowd(home, { agterm: new FakeAgterm(), zmx });
  await settle(B.f);
  assert.equal(B.f.store.getRun("z#1")!.roles.pm, "zmx:Z1");
  await B.f.close();
  const C = await startFlowd(home, { agterm: new FakeAgterm(), zmx: zmxFake() });
  await settle(C.f);
  assert.equal(C.f.store.getRun("z#1")!.roles.pm, null);
  await C.f.close();
});

const hook = (session: string, event: string, claude?: string, source?: string) =>
  ({ type: "claude.status", data: { session, event, claude, source }, source: "claude" });

test("Claude hooks move a zmx session's turn; a nested claude's events are ignored; /clear moves the id", async () => {
  const zmx = zmxFake();
  const { f, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...ZMX }), { zmx });
  await f.submit(start("z"));
  await settle(f);
  await f.submit(hook("zmx:Z1", "start", "c1", "startup"));
  await f.submit(hook("zmx:Z1", "active", "c1"));
  assert.equal(f.store.sessionStatus("zmx:Z1"), "active");
  await f.submit(hook("zmx:Z1", "start", "nested", "startup")); // a `claude -p` the agent ran
  await f.submit(hook("zmx:Z1", "completed", "nested"));
  assert.equal(f.store.sessionStatus("zmx:Z1"), "active");
  await f.submit(report({ session: "zmx:Z1", outcome: "done" }));
  await f.submit(hook("zmx:Z1", "completed", "c1"));
  assert.equal(f.store.sessionStatus("zmx:Z1"), "completed");
  clock.t += 17_000;
  await settle(f);
  assert.equal(zmx.typed().length, 1); // the next line went out once the turn ended
  await f.submit(hook("zmx:Z1", "start", "c2", "clear")); // the same agent after /clear
  await f.submit(hook("zmx:Z1", "blocked", "c2"));
  assert.equal(f.store.sessionStatus("zmx:Z1"), "blocked");
  await f.close();
});

test("Claude hook statuses for an agterm session are ignored: agterm reports those", async () => {
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  await f.submit(start("p", { pm: "S1" }));
  await f.submit(status("S1", "completed"));
  await f.submit(hook("S1", "active", "c1"));
  assert.equal(f.store.sessionStatus("S1"), "completed");
  await f.close();
});

test("each spawn of a zmx role gets its own session name: a respawn never types into the old agent", async () => {
  const zmx = zmxFake();
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...ZMX }), { zmx });
  await f.submit(start("z"));
  await settle(f);
  await f.submit({ type: "role.respawn", run: "z#1", data: { role: "pm" }, source: "ui" });
  await settle(f);
  const names = zmx.calls.filter((c) => c.startsWith("spawn")).map((c) => c.split(" | ")[1]);
  assert.equal(names.length, 2, zmx.calls.join("\n"));
  assert.notEqual(names[0], names[1]);
  assert.match(names[0], /^flows-z-1-pm-\d+$/);
  await f.close();
});

test("Claude idle at its prompt ends a turn flowd still thinks is active (a Stop missed while flowd was down, an Esc)", async () => {
  const zmx = zmxFake();
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...ZMX }), { zmx });
  await f.submit(start("z"));
  await settle(f);
  await f.submit(hook("zmx:Z1", "active", "c1"));
  await f.submit(hook("zmx:Z1", "idle", "c1"));
  assert.equal(f.store.sessionStatus("zmx:Z1"), "completed");
  await f.submit(hook("zmx:Z1", "blocked", "c1"));
  await f.submit(hook("zmx:Z1", "idle", "c1"));
  assert.equal(f.store.sessionStatus("zmx:Z1"), "blocked"); // idle heals only a stale active
  await f.close();
});

test("the agent's Claude id survives a flowd restart; a nested claude -p or --resume mid-turn cannot take it", async () => {
  const home = makeHome({ ...STEP_FILES, ...ZMX });
  const zmx = zmxFake();
  const A = await startFlowd(home, { zmx });
  await A.f.submit(start("z"));
  await settle(A.f);
  await A.f.submit(hook("zmx:Z1", "start", "c1", "startup"));
  await A.f.submit(hook("zmx:Z1", "active", "c1"));
  await A.f.close();
  const B = await startFlowd(home, { zmx });
  await settle(B.f);
  await B.f.submit(hook("zmx:Z1", "start", "nested", "startup"));
  await B.f.submit(hook("zmx:Z1", "completed", "nested"));
  await B.f.submit(hook("zmx:Z1", "start", "nested2", "resume"));
  await B.f.submit(hook("zmx:Z1", "completed", "nested2"));
  assert.equal(B.f.store.sessionStatus("zmx:Z1"), "active");
  await B.f.submit(hook("zmx:Z1", "completed", "c1"));
  assert.equal(B.f.store.sessionStatus("zmx:Z1"), "completed");
  await B.f.close();
});

test("a ping types the request into the waiting step's agent and leaves the run as it was", async () => {
  const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {step: c, role: pm, wait_for: test.ping}\n") }));
  agterm.addSession("S1");
  await f.submit({ type: "run.start", data: { process: "p", bind: { pm: "S1" }, vars: { pr: "https://github.com/o/r/pull/7" } }, source: "test" });
  await settle(f);
  assert.deepEqual(await f.submit({ type: "run.ping", run: "p#1", data: {}, source: "ui" }), { run: "p#1" });
  clock.t += 20_000;
  await settle(f);
  assert.ok(agterm.typed().some((c) => c.startsWith("type S1 ▶ flow: the user asks you to ping whoever p#1 is waiting on — step c has waited 0m for test.ping. PR: https://github.com/o/r/pull/7.")), agterm.typed().join("\n"));
  assert.equal(f.store.getRun("p#1")!.entries.c.status, "waiting");
  assert.match((await f.submit({ type: "run.ping", run: "p#9", data: {}, source: "ui" })).error ?? "", /p#9/);
  await f.close();
});

test("a finished run's Claude agent comes back in a new session, resuming its conversation", async () => {
  const home = makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n") });
  const projects = join(home, "claude", "projects");
  const { f, agterm } = await startFlowd(home);
  agterm.addSession("S9");
  await f.submit(start("p", { pm: "S9" }));
  await settle(f);
  await f.submit(report({ run: "p#1", entry: "b", outcome: "done", by: "human" }));
  assert.equal(f.store.getRun("p#1")!.status, "done");
  assert.deepEqual(f.runSummary(f.store.getRun("p#1")!).resumable, ["pm"]);
  // still open: nothing to restore, it is just shown
  assert.deepEqual(await f.restoreSession("p#1", "pm"), { session: "S9" });
  assert.ok(agterm.calls.includes("focus S9"));
  agterm.sessions = []; // the last step closed it
  assert.match((await f.restoreSession("p#1", "pm") as { error: string }).error, /no conversation of p#1 pm/);
  mkdirSync(join(projects, "-tmp"), { recursive: true });
  writeFileSync(join(projects, "-tmp", "c1.jsonl"), JSON.stringify({ type: "user", sessionId: "c1", cwd: "/tmp/w", timestamp: new Date().toISOString(),
    message: { content: "▶ flow: step b · p#1 it.1 — run `flow show` for the instructions" } }) + "\n");
  assert.deepEqual(await f.restoreSession("p#1", "pm"), { session: "S1" });
  assert.ok(agterm.calls.includes("spawn S1 p | p#1 pm (restored) | /tmp/w | claude --resume 'c1'"), agterm.calls.join("\n"));
  assert.ok(agterm.calls.includes("focus S1"));
  assert.equal(f.store.getRun("p#1")!.status, "done");
  assert.match((await f.restoreSession("p#1", "nope") as { error: string }).error, /no role nope/);
  await f.close();
});

test("a step's skills reach the agent in its own line: /name for Claude, $name for Codex", async () => {
  const home = makeHome({
    "steps/b.md": "---\nsummary: b\nskills: [deliver, aqa]\n---\nDo B\n",
    "steps/c.md": "---\nsummary: c\nskills: [deliver]\n---\nDo C\n",
    "processes/p.yaml": "description: d\ncwd: /tmp\nroles: {pm: {spawn: claude}, cx: {spawn: codex --yolo}}\nsteps:\n  - {step: b, role: pm}\n  - {step: c, role: cx}\n",
  });
  const { f, agterm, clock } = await startFlowd(home);
  agterm.addSession("S9");
  await f.submit(start("p", { pm: "S9" }));
  await settle(f);
  const shown = f.show({ run: "p#1", entry: "b" });
  assert.ok("text" in shown && shown.text.includes("skills: deliver, aqa"), JSON.stringify(shown));
  assert.ok(agterm.typed().includes(`type S9 ▶ flow: step b · p#1 it.1 — run \`flow show\` for the instructions · skills for this step: /deliver /aqa (follow them)`), agterm.typed().join("\n"));
  await f.submit(report({ run: "p#1", entry: "b", outcome: "done", by: "human" }));
  clock.t += 20_000;
  await settle(f);
  assert.ok(agterm.calls.some((c) => c.startsWith("spawn ") && c.endsWith("codex --no-daemon --yolo '▶ flow: step c · p#1 it.1 — run `flow show` for the instructions · skills for this step: $flow $deliver (follow them)'")), agterm.calls.join("\n"));
  await f.close();
});

const CODEX_DIALOG = ["Folder access", " /tmp", "Trust this folder? Codex can read, edit, and run files here.", "› 1. Trust and continue", "  2. Back to Agent Command Center", "enter continue · esc back"].join("\n");
const CODEX_P = "description: d\ncwd: /tmp\nroles: {cx: {spawn: codex --yolo}}\nsteps:\n  - {step: b, role: cx}\n";

test("flowd answers Codex's folder-trust question with Enter; a folder Codex trusts is left alone", async () => {
  const home = makeHome({ ...STEP_FILES, "processes/p.yaml": CODEX_P, "codex/config.toml": '[projects."/elsewhere"]\ntrust_level = "trusted"\n' });
  const agterm = new FakeAgterm();
  agterm.screens.set("S1", CODEX_DIALOG);
  agterm.onPress = (s, k) => { if (k === "\r") agterm.screens.set(s, "codex is up"); };
  const { f } = await startFlowd(home, { agterm, trustPollMs: 1 });
  await f.submit(start("p"));
  await settle(f);
  assert.deepEqual(pressed(agterm), ['press S1 "\\r"']);
  assert.equal(f.store.getRun("p#1")!.status, "running");
  await f.close();

  const trusted = makeHome({ ...STEP_FILES, "processes/p.yaml": CODEX_P, "codex/config.toml": 'model = "x"\n\n[projects."/tmp"]\ntrust_level = "trusted"\n' });
  const quiet = new FakeAgterm();
  quiet.screens.set("S1", CODEX_DIALOG);
  const b = await startFlowd(trusted, { agterm: quiet, trustPollMs: 1 });
  await b.f.submit(start("p"));
  await settle(b.f);
  assert.deepEqual(pressed(quiet), []);
  await b.f.close();
});

test("a finished run's Codex agent comes back with codex resume", async () => {
  const home = makeHome({ ...STEP_FILES, "processes/p.yaml": CODEX_P, "codex/config.toml": '[projects."/tmp"]\ntrust_level = "trusted"\n' });
  const { f, agterm } = await startFlowd(home);
  agterm.addSession("S9");
  await f.submit(start("p", { cx: "S9" }));
  await settle(f);
  await f.submit(report({ run: "p#1", entry: "b", outcome: "done", by: "human" }));
  assert.deepEqual(f.runSummary(f.store.getRun("p#1")!).resumable, ["cx"]);
  assert.deepEqual(f.runSummary(f.store.getRun("p#1")!).agents, { cx: "codex" });
  agterm.sessions = [];
  const day = join(home, "codex", "sessions", "2026", "10", "14");
  mkdirSync(day, { recursive: true });
  writeFileSync(join(day, "rollout-x.jsonl"), [
    JSON.stringify({ type: "session_meta", payload: { id: "cx1", cwd: "/tmp/w" } }),
    JSON.stringify({ timestamp: new Date().toISOString(), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "▶ flow: step b · p#1 it.1 — run `flow show` for the instructions" }] } }),
  ].join("\n") + "\n");
  assert.deepEqual(await f.restoreSession("p#1", "cx"), { session: "S1" });
  assert.ok(agterm.calls.includes("spawn S1 p | p#1 cx (restored) | /tmp/w | codex --no-daemon --yolo resume 'cx1'"), agterm.calls.join("\n"));
  await f.close();
});

const PAIR = (first: "lead" | "peer") => ({
  ...STEP_FILES,
  "processes/p.yaml": `description: d\ncwd: /tmp\nroles: {lead: {spawn: claude}, peer: {spawn: codex, beside: lead}}\nsteps:\n${first === "lead"
    ? "  - {step: b, role: lead}\n  - {step: c, role: peer}\n" : "  - {step: c, role: peer}\n  - {step: b, role: lead}\n"}`,
});

test("a role beside another runs in the split pane of its session, addressed as <session>:right", async () => {
  const { f, agterm, clock } = await startFlowd(makeHome(PAIR("lead")));
  await f.submit(start("p"));
  await settle(f);
  assert.ok(agterm.calls[0].startsWith("spawn S1 p | p#1 lead | /tmp | claude '▶ flow: step b"), agterm.calls[0]);
  await f.submit(report({ run: "p#1", entry: "b", outcome: "done", by: "human" }));
  clock.t += 20_000;
  await settle(f);
  assert.ok(agterm.calls.some((c) => c.startsWith("beside S1:right | /tmp | codex --no-daemon '▶ flow: step c · p#1 it.1")), agterm.calls.join("\n"));
  assert.equal(f.store.getRun("p#1")!.roles.peer, "S1:right");
  // its turn comes with agterm's pane: the right pane's status is the peer's, not the lead's
  await f.submit({ type: "agterm.status", data: { session: "S1", status: "active", pane: "right" }, source: "agterm" });
  assert.equal(f.store.sessionStatus("S1:right"), "active");
  assert.notEqual(f.store.sessionStatus("S1"), "active");
  // closing the session closes both panes
  await f.submit({ type: "agterm.closed", data: { session: "S1" }, source: "agterm" });
  await settle(f);
  const run = f.store.getRun("p#1")!;
  assert.deepEqual([run.roles.lead, run.roles.peer], [null, null]);
  await f.close();
});

test("a role beside another whose session is not up yet brings that agent up first, with no line", async () => {
  const { f, agterm } = await startFlowd(makeHome(PAIR("peer")));
  await f.submit(start("p"));
  await settle(f);
  assert.equal(agterm.calls[0], "spawn S1 p | p#1 lead | /tmp | claude");
  assert.ok(agterm.calls[1].startsWith("beside S1:right | /tmp | codex --no-daemon '▶ flow: step c"), agterm.calls[1]);
  const run = f.store.getRun("p#1")!;
  assert.deepEqual([run.roles.lead, run.roles.peer], ["S1", "S1:right"]);
  await f.close();
});

test("a turn agterm kept off a split session's row is taken from its tree on the tick", async () => {
  const { f, agterm, clock } = await startFlowd(makeHome(PAIR("peer")), { tickMs: 0 });
  await f.submit(start("p"));
  await settle(f);
  const status = (pane: string, s: string) => f.submit({ type: "agterm.status", data: { session: "S1", status: s, pane }, source: "agterm" });
  const tick = async (left: boolean, right: boolean, blocked = false) => {
    for (const s of agterm.sessions) s.split = { working: s.id === "S1" ? left : right, blocked };
    clock.t += 1_000;
    await f.tickNow();
    await settle(f);
    return [f.store.sessionStatus("S1"), f.store.sessionStatus("S1:right")];
  };
  await status("left", "active");
  await status("right", "active");
  assert.deepEqual(await tick(true, true), ["active", "active"]);
  // the left one's completed never came: the row stayed on the right one's work
  assert.deepEqual(await tick(false, true), ["completed", "active"]);
  // a block holds the row: the right one's end and next start are not announced
  await status("left", "blocked");
  assert.deepEqual(await tick(false, false, true), ["blocked", "completed"]);
  assert.deepEqual(await tick(false, true, true), ["blocked", "active"]);
  // the block ended while the row went over to the right one
  assert.deepEqual(await tick(false, true), ["completed", "active"]);
  // a status newer than the tree's question stands
  const tree = agterm.tree.bind(agterm);
  agterm.tree = async () => { const t = await tree(); clock.t += 10; await status("left", "active"); return t; };
  assert.deepEqual(await tick(false, true), ["active", "active"]);
  await f.close();
});

test("a split pane that is gone for a minute closes its role, with no line to type; one that comes back does not", async () => {
  const { f, agterm, clock } = await startFlowd(makeHome(PAIR("peer")), { tickMs: 0 });
  await f.submit(start("p"));
  await settle(f);
  const both = agterm.sessions, left = both.filter((s) => s.id !== "S1:right");
  const peer = () => f.store.getRun("p#1")!.roles.peer;
  agterm.sessions = left; // agterm restarted: the main pane is back first
  await later({ f, clock }, 10);
  await later({ f, clock }, 30);
  agterm.sessions = both;
  await later({ f, clock }, 25);
  assert.equal(peer(), "S1:right");
  agterm.sessions = left;
  await later({ f, clock }, 5);
  await later({ f, clock }, 55);
  assert.equal(peer(), "S1:right");
  await later({ f, clock }, 5);
  assert.equal(peer(), null);
  await f.close();
});

test("a Down the dialog was too new to take is pressed again", async () => {
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const agterm = new FakeAgterm();
  agterm.screens.set("S1", DIALOG(false));
  let downs = 0;
  agterm.onPress = (s, k) => {
    if (k === "\x1b[B" && ++downs === 2) agterm.screens.set(s, DIALOG(true));
    if (k === "\r") agterm.screens.set(s, "claude is up");
  };
  const { f } = await startFlowd(home, { agterm, claudeConfig: claudeConfig(home, ["/elsewhere"]), trustPollMs: 1 });
  await f.submit(start("p"));
  await settle(f);
  assert.deepEqual(pressed(agterm), ['press S1 "\\u001b[B"', 'press S1 "\\u001b[B"', 'press S1 "\\r"']);
  assert.equal(f.store.getRun("p#1")!.status, "running");
  await f.close();
});

test("an agent in another session cannot close a run's step by --run/--step; the person can, with --human", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }));
  agterm.addSession("S1", "S9");
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  const foreign = await f.submit(report({ session: "S9", run: "p#1", entry: "b", outcome: "done" }));
  assert.equal(foreign.error, "step b of p#1 is its pm agent's (session S1), and flowd gives that agent the steps that follow: do not do them from this session. To close it as the person, add --human");
  assert.equal((await f.submit({ type: "entry.wait", data: { session: "S9", run: "p#1", entry: "b", note: "x" }, source: "cli" })).error, foreign.error);
  assert.equal(f.store.getRun("p#1")!.entries.b.status, "active");
  assert.deepEqual(await f.submit(report({ session: "S9", run: "p#1", entry: "b", outcome: "done", by: "human" })), { run: "p#1" });
  await f.close();
});

// a narrow split pane: Codex wraps nearly every word onto its own line, and a soft wrap may split one
const NARROW_CODEX_DIALOG = ["Folder", "access", " /tmp", "Trust this", "folder? Codex can", "read, edit, and", "run files", "here.",
  "› 1. Trust and", "  continue", "  2. Back to", "  Agent Comma", "nd Center"].join("\n");

test("flowd answers Codex's folder-trust question in a narrow split pane, where the question wraps", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...PAIR("peer"), "codex/config.toml": '[projects."/elsewhere"]\ntrust_level = "trusted"\n' }), { trustPollMs: 1 });
  agterm.screens.set("S1:right", NARROW_CODEX_DIALOG);
  agterm.onPress = (s, k) => { if (k === "\r") agterm.screens.set(s, "codex is up"); };
  await f.submit(start("p"));
  await settle(f);
  assert.deepEqual(pressed(agterm), ['press S1:right "\\r"']);
  assert.equal(f.store.getRun("p#1")!.status, "running");
  await f.close();
});

const UPDATE_SCREEN = ["Update available · 0.162.1 → 0.163.0", "Release notes: https://github.com/openai/codex/releases/latest",
  "› 1. Update now (runs `sh -c 'curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh'`)",
  "  2. Skip", "  3. Skip until next version", "  enter continue · esc skip"].join("\n");
// the same in a narrow split pane
const NARROW_UPDATE_SCREEN = ["Update", "available ·", "0.162.1 →", "0.163.0", "› 1. Update", "  now (runs", "  `sh -c …`)", "  2. Skip", "  3. Skip", "  until next", "  version", "  enter", "  continue ·", "  esc skip"].join("\n");

test("flowd skips Codex's update screen with Esc, in a trusted folder too, and then answers the trust question", async () => {
  // a trusted folder: only the update screen is in the way
  const trusted = await startFlowd(makeHome({ ...PAIR("peer"), "codex/config.toml": '[projects."/tmp"]\ntrust_level = "trusted"\n' }), { trustPollMs: 1 });
  trusted.agterm.screens.set("S1:right", NARROW_UPDATE_SCREEN);
  trusted.agterm.onPress = (s, k) => { if (k === "\x1b") trusted.agterm.screens.set(s, "codex is up"); };
  await trusted.f.submit(start("p"));
  await settle(trusted.f);
  assert.deepEqual(pressed(trusted.agterm), ['press S1:right "\\u001b"']);
  await trusted.f.close();
  // a new folder: the update screen, then the trust question
  const fresh = await startFlowd(makeHome({ ...PAIR("peer"), "codex/config.toml": '[projects."/elsewhere"]\ntrust_level = "trusted"\n' }), { trustPollMs: 1 });
  fresh.agterm.screens.set("S1:right", UPDATE_SCREEN);
  fresh.agterm.onPress = (s, k) => fresh.agterm.screens.set(s, k === "\x1b" ? NARROW_CODEX_DIALOG : "codex is up");
  await fresh.f.submit(start("p"));
  await settle(fresh.f);
  assert.deepEqual(pressed(fresh.agterm), ['press S1:right "\\u001b"', 'press S1:right "\\r"']);
  assert.equal(fresh.f.store.getRun("p#1")!.status, "running");
  await fresh.f.close();
});

const HOOKS_SCREEN = (on: 1 | 2) => ["Hooks need review", "6 hooks are new or changed.", "Hooks can run outside the sandbox after you trust them.", "",
  `${on === 1 ? "›" : " "} 1. Review hooks`, `${on === 2 ? "›" : " "} 2. Trust all and continue`, "  3. Continue without trusting (hooks won't run)", "", "  enter confirm · esc skip"].join("\n");

test("flowd trusts the hooks a Codex it spawned asks about, after the other start screens too", async () => {
  const trusted = await startFlowd(makeHome({ ...STEP_FILES, "processes/p.yaml": CODEX_P, "codex/config.toml": '[projects."/tmp"]\ntrust_level = "trusted"\n' }), { trustPollMs: 1 });
  trusted.agterm.screens.set("S1", HOOKS_SCREEN(1));
  trusted.agterm.onPress = (s, k) => trusted.agterm.screens.set(s, k === "\x1b[B" ? HOOKS_SCREEN(2) : "codex is up");
  await trusted.f.submit(start("p"));
  await settle(trusted.f);
  assert.deepEqual(pressed(trusted.agterm), ['press S1 "\\u001b[B"', 'press S1 "\\r"']);
  await trusted.f.close();
  // a new folder: the update screen, the folder's trust, then the hooks
  const fresh = await startFlowd(makeHome({ ...STEP_FILES, "processes/p.yaml": CODEX_P, "codex/config.toml": '[projects."/elsewhere"]\ntrust_level = "trusted"\n' }), { trustPollMs: 1 });
  const next = [CODEX_DIALOG, HOOKS_SCREEN(1), HOOKS_SCREEN(2), "codex is up"];
  fresh.agterm.screens.set("S1", UPDATE_SCREEN);
  fresh.agterm.onPress = (s) => fresh.agterm.screens.set(s, next.shift()!);
  await fresh.f.submit(start("p"));
  await settle(fresh.f);
  assert.deepEqual(pressed(fresh.agterm), ['press S1 "\\u001b"', 'press S1 "\\r"', 'press S1 "\\u001b[B"', 'press S1 "\\r"']);
  assert.equal(fresh.f.store.getRun("p#1")!.status, "running");
  await fresh.f.close();
});

test("a hooks question flowd cannot answer stops the run with what to choose, and never presses Enter on another choice", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, "processes/p.yaml": CODEX_P, "codex/config.toml": '[projects."/tmp"]\ntrust_level = "trusted"\n' }), { trustPollMs: 1 });
  agterm.screens.set("S1", HOOKS_SCREEN(1)); // the selection never moves
  await f.submit(start("p"));
  await settle(f);
  assert.ok(!pressed(agterm).includes('press S1 "\\r"'));
  const run = f.store.getRun("p#1")!;
  assert.equal(run.status, "needs-human");
  assert.match(JSON.stringify(run), /asks whether to trust its hooks.*Trust all and continue/);
  await f.close();
});

test("a Codex started by do: type with no text gets its update screen and trust question answered too", async () => {
  const p = "description: d\ncwd: /tmp\nroles: {lead: {spawn: claude}, peer: {spawn: codex, beside: lead}}\nsteps:\n  - {do: type, role: peer, text: \"\"}\n  - {id: hold, wait: 5m}\n";
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, "processes/p.yaml": p, "codex/config.toml": '[projects."/elsewhere"]\ntrust_level = "trusted"\n' }), { trustPollMs: 1 });
  agterm.screens.set("S1:right", NARROW_UPDATE_SCREEN);
  agterm.onPress = (s, k) => agterm.screens.set(s, k === "\x1b" ? NARROW_CODEX_DIALOG : "codex is up");
  await f.submit(start("p"));
  await settle(f);
  assert.ok(agterm.calls.some((c) => c.startsWith("beside S1:right | /tmp | codex --no-daemon")), agterm.calls.join("\n"));
  assert.deepEqual(pressed(agterm), ['press S1:right "\\u001b"', 'press S1:right "\\r"']);
  assert.equal(f.store.getRun("p#1")!.status, "running");
  await f.close();
});

test("the host agent a beside role brings up first gets its trust question answered too", async () => {
  const home = makeHome({ ...PAIR("peer"), "codex/config.toml": '[projects."/tmp"]\ntrust_level = "trusted"\n' });
  const agterm = new FakeAgterm();
  agterm.screens.set("S1", DIALOG(false));
  agterm.onPress = (s, k) => { if (k === "\x1b[B") agterm.screens.set(s, DIALOG(true)); if (k === "\r") agterm.screens.set(s, "claude is up"); };
  const { f } = await startFlowd(home, { agterm, claudeConfig: claudeConfig(home, ["/elsewhere"]), trustPollMs: 1 });
  await f.submit(start("p"));
  await settle(f);
  assert.deepEqual(pressed(agterm).filter((c) => c.startsWith("press S1 ")), ['press S1 "\\u001b[B"', 'press S1 "\\r"']);
  await f.close();
});

/** b, a review wait, c: approved and done, the agent's terminal closed, its conversation on disk */
async function endedAfterReview(name: string, closeSession = true) {
  const home = makeHome({ ...STEP_FILES, ...HIB("", name) });
  const t = await startFlowd(home);
  t.agterm.addSession("S1");
  await t.f.submit(start(name, { pm: "S1" }));
  await settle(t.f);
  for (const _ of ["b", "c"]) {
    await t.f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
    await t.f.submit({ type: "entry.report", data: { session: "S1", outcome: "done" }, source: "cli" });
    await t.f.submit({ type: "agterm.status", data: { session: "S1", status: "completed" }, source: "agterm" });
    await settle(t.f);
    if (t.f.store.getRun(`${name}#1`)!.current === "review") {
      await t.f.submit({ type: "signal.review", data: { id: 7 }, source: "test" });
      await settle(t.f);
      t.clock.t += 60_000;
      await settle(t.f);
    }
  }
  assert.equal(t.f.store.getRun(`${name}#1`)!.status, "done");
  if (closeSession) {
    await t.agterm.close("S1");
    await t.f.submit({ type: "agterm.closed", data: { session: "S1" }, source: "agterm" });
  }
  const projects = join(home, "claude", "projects", "-tmp");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "c1.jsonl"), JSON.stringify({ type: "user", sessionId: "c1", cwd: "/tmp/w", timestamp: new Date().toISOString(),
    message: { content: `▶ flow: step b · ${name}#1 it.1 — run \`flow show\` for the instructions` } }) + "\n");
  t.agterm.calls.length = 0;
  return t;
}

test("reopen: an ended run goes back to its wait with its vars; the agent sleeps with its conversation and the wait's event wakes it", async () => {
  const { f, agterm } = await endedAfterReview("ro");
  assert.equal((await f.submit({ type: "run.reopen", run: "ro#1", data: { entry: "review", note: "back to review" }, source: "test" })).error, undefined);
  await settle(f);
  let run = f.store.getRun("ro#1")!;
  assert.deepEqual([run.status, run.current, run.entries.review.status, run.entries.c.status, run.roles.pm, run.asleep?.pm?.conversation],
    ["running", "review", "waiting", "pending", null, "c1"]);
  assert.equal(run.entries.b.status, "done", "entries before it are left as they were");
  assert.deepEqual(agterm.calls.filter((c) => c.startsWith("spawn") || c.startsWith("focus")), [], "nothing spawned or focused");
  assert.ok(f.store.openRuns().some((r) => r.id === "ro#1"));
  await f.submit({ type: "signal.review", data: { id: 8 }, source: "test" });
  await settle(f);
  const spawn = agterm.calls.find((c) => c.startsWith("spawn"));
  assert.ok(spawn?.includes("claude --resume 'c1' '▶ flow: step c · ro#1 it.1"), agterm.calls.join("\n"));
  run = f.store.getRun("ro#1")!;
  assert.equal(run.asleep, undefined);
  assert.ok(run.roles.pm);
  await f.close();
});

test("reopen: an agent whose terminal is still open stays bound and is not closed as an ended run's agent", async () => {
  const { f, agterm, clock } = await endedAfterReview("rk", false);
  assert.equal((await f.submit({ type: "run.reopen", run: "rk#1", data: { entry: "c" }, source: "test" })).error, undefined);
  await settle(f);
  clock.t += 60_000;
  await settle(f);
  const run = f.store.getRun("rk#1")!;
  assert.deepEqual([run.status, run.current, run.roles.pm, run.asleep], ["running", "c", "S1", undefined]);
  assert.ok(agterm.calls.some((c) => c.startsWith("type S1") && c.includes("step c · rk#1")), agterm.calls.join("\n"));
  await f.submit({ type: "agterm.status", data: { session: "S1", status: "completed" }, source: "agterm" });
  await f.tickNow();
  await settle(f);
  assert.ok(!agterm.calls.includes("close S1"));
  await f.close();
});

test("reopen is refused for an open run and an unknown entry; goto on an ended run points to it", async () => {
  const { f } = await endedAfterReview("rr");
  assert.match((await f.submit({ type: "entry.goto", run: "rr#1", entry: "review", data: {}, source: "test" })).error ?? "", /flow reopen rr#1 --at review/);
  assert.match((await f.submit({ type: "run.reopen", run: "rr#1", data: { entry: "nope" }, source: "test" })).error ?? "", /no entry nope/);
  assert.equal((await f.submit({ type: "run.reopen", run: "rr#1", data: { entry: "review" }, source: "test" })).error, undefined);
  assert.match((await f.submit({ type: "run.reopen", run: "rr#1", data: { entry: "review" }, source: "test" })).error ?? "", /not ended: move it with goto/);
  await f.close();
});

test("a definition linked in from another directory is reloaded when it changes there (a git pull)", async () => {
  const repo = mkdtempSync(join(tmpdir(), "flows-repo-"));
  const home = makeHome({ ...STEP_FILES });
  mkdirSync(join(home, "processes"), { recursive: true });
  writeFileSync(join(repo, "lp.yaml"), "description: one\ncwd: /tmp\nroles: {pm: {spawn: claude}}\nsteps:\n  - {step: b, role: pm}\n");
  symlinkSync(join(repo, "lp.yaml"), join(home, "processes", "lp.yaml"));
  const { f } = await startFlowd(home, { watchDefs: true });
  // its watchers keep the process alive: a failed assertion must still close it, or the whole file hangs
  try {
    const desc = (): string | undefined => f.defs.processes.lp?.description;
    assert.equal(desc(), "one");
    writeFileSync(join(repo, "lp.yaml.tmp"), "description: two\ncwd: /tmp\nroles: {pm: {spawn: claude}}\nsteps:\n  - {step: b, role: pm}\n");
    renameSync(join(repo, "lp.yaml.tmp"), join(repo, "lp.yaml"));
    // the file event may come late or never on a busy machine: the tick's comparison does not depend on it
    await f.tickNow();
    for (let i = 0; i < 30 && desc() !== "two"; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(desc(), "two");
  } finally {
    await f.close();
  }
});

function conversationOn(home: string, name: string) {
  const projects = join(home, "claude", "projects", "-tmp");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "c1.jsonl"), JSON.stringify({ type: "user", sessionId: "c1", cwd: "/tmp/w", timestamp: new Date().toISOString(),
    message: { content: `▶ flow: step b · ${name}#1 it.1 — run \`flow show\` for the instructions` } }) + "\n");
}

test("hibernate never closes an agent waiting for the person: flow wait --human, a run that needs the person, a switch's pause", async () => {
  // flow wait --human on a 0s process: awake; once it goes on and parks on an event wait, it sleeps
  const home = makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n  - {id: review, wait_for: signal.review}\n", "hibernate: 0s\n", "hw") });
  const t = await startFlowd(home);
  t.agterm.addSession("S1");
  await t.f.submit(start("hw", { pm: "S1" }));
  await settle(t.f);
  conversationOn(home, "hw");
  await t.f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
  await t.f.submit({ type: "entry.wait", data: { session: "S1", note: "two questions for you", human: true }, source: "cli" });
  await t.f.submit({ type: "agterm.status", data: { session: "S1", status: "completed" }, source: "agterm" });
  for (let i = 0; i < 2; i++) { t.clock.t += 3_600_000; await t.f.tickNow(); await settle(t.f); }
  assert.deepEqual([t.f.store.getRun("hw#1")!.roles.pm, t.agterm.calls.includes("close S1")], ["S1", false]);
  await t.f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
  await t.f.submit({ type: "entry.report", data: { session: "S1", outcome: "done" }, source: "cli" });
  await t.f.submit({ type: "agterm.status", data: { session: "S1", status: "completed" }, source: "agterm" });
  await t.f.tickNow();
  await settle(t.f);
  assert.deepEqual([t.f.store.getRun("hw#1")!.current, t.f.store.getRun("hw#1")!.asleep?.pm?.conversation], ["review", "c1"]);
  await t.f.close();

  // a run that needs the person keeps its idle agent
  const h2 = makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm, on_fail: human}\n", "hibernate: 0s\n", "hn") });
  const n = await startFlowd(h2);
  n.agterm.addSession("S1");
  await n.f.submit(start("hn", { pm: "S1" }));
  await settle(n.f);
  conversationOn(h2, "hn");
  await n.f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
  await n.f.submit({ type: "entry.report", data: { session: "S1", outcome: "failed", note: "stuck" }, source: "cli" });
  await n.f.submit({ type: "agterm.status", data: { session: "S1", status: "completed" }, source: "agterm" });
  n.clock.t += 3_600_000;
  await n.f.tickNow();
  await settle(n.f);
  assert.deepEqual([n.f.store.getRun("hn#1")!.status, n.f.store.getRun("hn#1")!.roles.pm], ["needs-human", "S1"]);
  await n.f.close();

  // a switch's pause sleeps idle agents at once, but not one waiting for the person
  const h3 = makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n", "pause_on: {on: test.ping, where: {allowed: false}}\n", "hp") });
  const q = await startFlowd(h3, { pauseKeyDelayMs: 0 });
  q.agterm.addSession("S1");
  await q.f.submit(start("hp", { pm: "S1" }));
  await settle(q.f);
  conversationOn(h3, "hp");
  await q.f.submit({ type: "agterm.status", data: { session: "S1", status: "active" }, source: "agterm" });
  await q.f.submit({ type: "entry.wait", data: { session: "S1", note: "a question", human: true }, source: "cli" });
  await q.f.submit({ type: "agterm.status", data: { session: "S1", status: "completed" }, source: "agterm" });
  ctxOf(subs().filter((w) => w.type === "test.ping").at(-1)).emit({ type: "test.ping", data: { allowed: false } });
  await settle(q.f);
  await q.f.tickNow();
  await settle(q.f);
  assert.deepEqual([q.f.store.getRun("hp#1")!.status, q.f.store.getRun("hp#1")!.roles.pm], ["paused", "S1"]);
  await q.f.close();
  resetSubs();
});


test("two quick Done clicks on a repeating human step close one round, not two", async () => {
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {step: c, role: human}\n", "repeat: true\n") }));
  await f.submit(start("p"));
  await settle(f);
  const done = { type: "entry.report", data: { run: "p#1", entry: "c", outcome: "done", by: "human", iteration: 1, attempt: 1 }, source: "ui" };
  assert.deepEqual(await f.submit(done), { run: "p#1" });
  assert.match((await f.submit(done)).error!, /round 1 .*over/);
  const run = f.store.getRun("p#1")!;
  assert.equal(run.iteration, 2);
  assert.equal(run.entries.c.status, "active");
  await f.close();
});

test("a retry before the step's line went out types only the new line", async () => {
  const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  await f.submit(status("S1", "active")); // mid-turn: the first line waits in the outbox
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  assert.deepEqual(agterm.typed(), []);
  await f.submit({ type: "entry.retry", run: "p#1", entry: "b", data: {}, source: "ui" });
  await f.submit(status("S1", "completed"));
  for (let i = 0; i < 3; i++) { clock.t += 3_000; await settle(f); }
  assert.deepEqual(agterm.typed(), ["type S1 ▶ flow: step b · p#1 it.1 — run `flow show` for the instructions"]);
  assert.equal(f.store.getRun("p#1")!.entries.b.attempts, 2);
  assert.deepEqual(f.store.pendingOutbox(), []);
  await f.close();
});


test("a human report must name its run and step: from an agent's session without them it is refused", async () => {
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  await f.submit(status("S1", "active"));
  await f.submit(report({ session: "S1", outcome: "done", note: "b ok" }));
  await settle(f); // c is current, its line not typed yet: the agent has not seen it
  for (const outcome of ["done", "failed"]) {
    const r = await f.submit(report({ session: "S1", outcome, note: "x", by: "human" }));
    assert.equal(r.error, `flow ${outcome} --human closes a step as the person: name it with --run and --step (flow ls shows them); to report your own step, leave out --human`);
  }
  assert.equal(f.store.getRun("p#1")!.entries.c.status, "active");
  // the named form, and a wait for the person from the session, work as before
  assert.deepEqual(await f.submit({ type: "entry.wait", data: { session: "S1", note: "ask", human: true }, source: "cli" }), { error: "step c has not reached the agent yet", run: "p#1" });
  assert.deepEqual(await f.submit(report({ session: "S1", run: "p#1", entry: "c", outcome: "done", by: "human" })), { run: "p#1" });
  assert.equal(f.store.getRun("p#1")!.status, "done");
  await f.close();
});


test("a rebind may not give a session a second role of the same run; the same role again, or another run's lending, is as before", async () => {
  const pair = { "processes/pair.yaml": "description: d\ncwd: /tmp\nroles: {pm: {spawn: claude}, peer: {spawn: claude}}\nsteps:\n  - {step: b, role: pm}\n  - {step: c, role: peer}\n" };
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...pair }), { agterm: new FakeAgterm().addSession("S1", "S2") });
  await f.submit(start("pair", { pm: "S1" }));
  await settle(f);
  const bind = (role: string, session: string) => f.submit({ type: "role.bind", run: "pair#1", data: { role, session, by: "human" }, source: "ui" });
  assert.equal((await bind("peer", "S1")).error,
    "session S1 is already pm of pair#1: one session plays one role of a run; bind peer to another session or leave it for flowd to spawn");
  assert.equal(f.store.getRun("pair#1")!.roles.peer, null);
  assert.deepEqual(await bind("pm", "S1"), { run: "pair#1" });
  assert.deepEqual(await bind("peer", "S2"), { run: "pair#1" });
  assert.deepEqual(f.store.getRun("pair#1")!.roles, { pm: "S1", peer: "S2" });
  await f.close();
});


test("at start a report stored before a crash is processed before the session check finds its session gone", async () => {
  const home = makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n  - {step: c, role: human}\n") });
  const agterm = new FakeAgterm().addSession("S1");
  const A = await startFlowd(home, { agterm });
  await A.f.submit(start("p", { pm: "S1" }));
  await settle(A.f);
  await A.f.submit(status("S1", "active"));
  const stored = A.f.store.addEvent({ type: "entry.report", data: { session: "S1", outcome: "done", note: "b ok" }, source: "cli" });
  await A.f.close(); // the report is stored, never processed: as after a crash
  agterm.sessions = []; // and the agent's session closed while flowd was down
  const B = await startFlowd(home, { agterm });
  await settle(B.f);
  const run = B.f.store.getRun("p#1")!;
  assert.deepEqual([run.entries.b.status, run.entries.b.note, run.status, run.reason], ["done", "b ok", "running", undefined]);
  assert.equal(run.current, "c"); // before the fix: b still active, the report refused, the run stopped as "session closed"
  await later(B, 60);
  assert.equal(B.f.store.getRun("p#1")!.roles.pm, null); // the session check still unbinds the gone session, after the report
  assert.equal(B.f.store.event(stored)!.processed, true);
  assert.deepEqual(B.f.store.unprocessed(), []);
  await B.f.close();
});

test("a run whose steps loop at once is saved as needing a person, with its step, and nothing is typed", async () => {
  const { f, agterm } = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {id: a, do: type, role: pm, text: hi}\n  - {id: b, do: type, role: pm, text: again, after: {goto: a}}\n") }), { agterm: new FakeAgterm().addSession("S1") });
  const r = await f.submit({ type: "run.start", data: { process: "p", bind: { pm: "S1" } }, source: "test" });
  assert.equal(r.error, undefined);
  await settle(f);
  const run = f.store.getRun("p#1")!;
  assert.equal(run.status, "needs-human");
  assert.ok(run.current);
  assert.match(run.reason!, /go round without waiting for anything/);
  assert.deepEqual(agterm.calls.filter((c) => c.startsWith("type")), []);
  await f.close();
});

// --- a done run's zmx agents are closed once their last turn is confirmed over ---

const cs = (session: string, event: string, claude = "c1") => ({ type: "claude.status", data: { session, event, claude }, source: "claude" });
const ZMX_TYPE = proc("  - {step: b, role: pm}\n  - {do: type, role: pm, text: bye}\n", "terminal: zmx\n", "zt");

/** z#1 (b then c, terminal: zmx) driven to done through Claude's hooks; `after` runs once the run is done */
async function zmxRunDone(opts: Record<string, unknown> = {}) {
  const zmx = zmxFake();
  const home = makeHome({ ...STEP_FILES, ...ZMX });
  const t = await startFlowd(home, { zmx, zmxQuietMs: 0, ...opts });
  await t.f.submit(start("z"));
  await settle(t.f);
  await t.f.submit(cs("zmx:Z1", "start"));
  await t.f.submit(cs("zmx:Z1", "active"));
  await t.f.submit(report({ session: "zmx:Z1", outcome: "done" }));
  await t.f.submit(cs("zmx:Z1", "completed"));
  t.clock.t += 17_000;
  await settle(t.f); // c is typed
  return { ...t, zmx, home };
}
const closes = (zmx: FakeAgterm) => zmx.calls.filter((c) => c.startsWith("close "));

test("a done run's zmx agent is closed once, after a turn that began after its last line and ended after the run", async () => {
  const { f, zmx } = await zmxRunDone();
  assert.match(zmx.calls[0], / \| run=z\.1 role=pm flows_spawn=[0-9a-f]{24}$/);
  await f.submit(cs("zmx:Z1", "active"));
  await f.submit(report({ session: "zmx:Z1", outcome: "done" }));
  assert.equal(f.store.getRun("z#1")!.status, "done");
  await f.tickNow();
  assert.deepEqual(closes(zmx), [], "the turn that reported done has not ended yet");
  await f.submit(cs("zmx:Z1", "completed"));
  await f.tickNow();
  await f.tickNow();
  assert.deepEqual(closes(zmx), ["close zmx:Z1"]);
  assert.equal(f.store.zmxClose("zmx:Z1")!.state, "closed");
  await f.close();
});

test("no close without a confirmed turn: an old idle and hooks that never came, or an end older than the line", async () => {
  const { f, zmx, clock } = await zmxRunDone();
  // the run ends from the UI while the agent's hooks are silent: its status is the completed of long ago
  assert.equal((await f.submit({ type: "entry.report", data: { run: "z#1", entry: "c", outcome: "done", by: "human" }, source: "ui" })).error, undefined);
  assert.equal(f.store.getRun("z#1")!.status, "done");
  for (let i = 0; i < 3; i++) { clock.t += 3_600_000; await f.tickNow(); }
  assert.deepEqual(closes(zmx), []);
  assert.equal(f.store.zmxClose("zmx:Z1")!.state, "pending");
  // a lone completed, with no turn started after the line: still no
  await f.submit(cs("zmx:Z1", "completed"));
  await f.tickNow();
  assert.deepEqual(closes(zmx), []);
  assert.equal(f.store.sessionStatus("zmx:Z1"), "completed");
  await f.close();
});

test("a turn quick enough to end before the send is marked still counts: a final line, hooks arriving while it is typed", async () => {
  const zmx = zmxFake();
  const { f, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...ZMX_TYPE }), { zmx, zmxQuietMs: 0 });
  await f.submit(start("zt"));
  await settle(f);
  await f.submit(cs("zmx:Z1", "start"));
  await f.submit(cs("zmx:Z1", "active"));
  const type = zmx.type.bind(zmx);
  zmx.type = async (session, text) => {
    await type(session, text);
    // the agent's hooks reach flowd before type returns (and so before the line is marked sent)
    void f.submit(cs(session, "active"));
    void f.submit(cs(session, "completed"));
  };
  await f.submit(report({ session: "zmx:Z1", outcome: "done" })); // b done; the run is done, "bye" still to type
  await f.submit(cs("zmx:Z1", "completed"));
  assert.equal(f.store.getRun("zt#1")!.status, "done");
  clock.t += 17_000;
  await settle(f);
  assert.deepEqual(zmx.typed(), ["type zmx:Z1 bye"]);
  await f.tickNow();
  assert.deepEqual(closes(zmx), ["close zmx:Z1"]);
  await f.close();
});

test("the extra quiet: a confirmed end closes only after zmxQuietMs, and a new turn in between holds it", async () => {
  const { f, zmx, clock } = await zmxRunDone({ zmxQuietMs: 60_000 });
  await f.submit(cs("zmx:Z1", "active"));
  await f.submit(report({ session: "zmx:Z1", outcome: "done" }));
  await f.submit(cs("zmx:Z1", "completed"));
  clock.t += 30_000;
  await f.tickNow();
  assert.deepEqual(closes(zmx), []);
  await f.submit(cs("zmx:Z1", "active")); // the agent goes on (a person typed to it)
  clock.t += 60_000;
  await f.tickNow();
  assert.deepEqual(closes(zmx), []);
  await f.submit(cs("zmx:Z1", "completed"));
  await f.tickNow();
  assert.deepEqual(closes(zmx), ["close zmx:Z1"]);
  await f.close();
});

test("a run that stops for the person keeps its zmx agent, and /api/sessions still lists it", async () => {
  const { f, zmx } = await zmxRunDone();
  await f.submit({ type: "run.halt", run: "z#1", data: { reason: "stuck" }, source: "flowd" });
  assert.equal(f.store.getRun("z#1")!.status, "needs-human");
  await f.submit(cs("zmx:Z1", "completed"));
  await f.tickNow();
  assert.deepEqual(closes(zmx), []);
  assert.equal(f.store.zmxClose("zmx:Z1"), null);
  assert.ok((await f.sessions()).some((s) => s.id === "zmx:Z1"), "a kept session stays visible");
  await f.close();
});

test("closing again after a restart: closed stays closed; a kill not recorded is redone only on the same token", async () => {
  const { f, zmx, home, clock } = await zmxRunDone();
  await f.submit(cs("zmx:Z1", "active"));
  await f.submit(report({ session: "zmx:Z1", outcome: "done" }));
  await f.submit(cs("zmx:Z1", "completed"));
  await f.tickNow();
  assert.deepEqual(closes(zmx), ["close zmx:Z1"]);
  await f.close();
  const B = await startFlowd(home, { zmx, zmxQuietMs: 0 });
  B.clock.t = clock.t + 60_000; // the fake clock of a new flowd starts over: time goes on, not back
  await B.f.tickNow();
  assert.deepEqual(closes(zmx), ["close zmx:Z1"], "not again after a restart");
  // as after a crash between the kill and its mark
  const token = B.f.store.zmxClose("zmx:Z1")!.token;
  B.f.store.markZmxClose("zmx:Z1", "closing");
  zmx.sessions.push({ id: "zmx:Z1", name: "flows-z-1-pm-1", cwd: "/tmp", workspace: "zmx", labels: { flows_spawn: token } });
  await B.f.tickNow();
  assert.deepEqual(closes(zmx), ["close zmx:Z1", "close zmx:Z1"], "the same session (same token): killed again");
  B.f.store.markZmxClose("zmx:Z1", "closing");
  zmx.sessions.push({ id: "zmx:Z1", name: "flows-z-1-pm-1", cwd: "/tmp", workspace: "zmx", labels: { flows_spawn: "someone-else" } });
  await B.f.tickNow();
  assert.equal(closes(zmx).length, 2, "a new session under the old name is never touched");
  assert.equal(B.f.store.zmxClose("zmx:Z1")!.state, "skipped");
  B.f.store.markZmxClose("zmx:Z1", "closing");
  zmx.sessions = zmx.sessions.filter((s) => s.id !== "zmx:Z1");
  await B.f.tickNow();
  assert.equal(B.f.store.zmxClose("zmx:Z1")!.state, "closed", "gone meanwhile: closed without a kill");
  assert.equal(closes(zmx).length, 2);
  await B.f.close();
});

test("a failing kill is tried three times, then left open and logged", async () => {
  const logs: string[] = [];
  const { f, zmx } = await zmxRunDone({ log: (m: string) => logs.push(m) });
  zmx.close = async () => { throw new Error("zmx broke"); };
  await f.submit(cs("zmx:Z1", "active"));
  await f.submit(report({ session: "zmx:Z1", outcome: "done" }));
  await f.submit(cs("zmx:Z1", "completed"));
  for (let i = 0; i < 5; i++) await f.tickNow();
  assert.deepEqual([f.store.zmxClose("zmx:Z1")!.state, f.store.zmxClose("zmx:Z1")!.attempts], ["failed", 3]);
  assert.ok(logs.some((l) => /closing zmx:Z1 failed, left open: zmx broke/.test(l)), logs.join("\n"));
  await f.close();
});

test("sessions flowd did not make for the run are never closed: bound by hand, or bound elsewhere after the end", async () => {
  const zmx = zmxFake();
  zmx.sessions.push({ id: "zmx:mine", name: "mine", cwd: "/tmp", workspace: "zmx" });
  const { f, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...ZMX }), { zmx, zmxQuietMs: 0 });
  await f.submit(start("z", { pm: "zmx:mine" }));
  await settle(f);
  await f.submit(cs("zmx:mine", "active"));
  await f.submit(report({ session: "zmx:mine", outcome: "done" }));
  await f.submit(cs("zmx:mine", "completed"));
  clock.t += 17_000;
  await settle(f);
  await f.submit(cs("zmx:mine", "active"));
  await f.submit(report({ session: "zmx:mine", outcome: "done" }));
  await f.submit(cs("zmx:mine", "completed"));
  assert.equal(f.store.getRun("z#1")!.status, "done");
  assert.equal(f.store.zmxClose("zmx:mine"), null, "bound by hand: not recorded");
  await f.close();

  const t = await zmxRunDone();
  await t.f.submit(cs("zmx:Z1", "active"));
  await t.f.submit(report({ session: "zmx:Z1", outcome: "done" }));
  assert.equal(t.f.store.zmxClose("zmx:Z1")!.state, "pending");
  await t.f.submit(start("z")); // z#2, its own agent
  await settle(t.f);
  await t.f.submit({ type: "role.bind", run: "z#2", data: { role: "pm", session: "zmx:Z1", by: "human" }, source: "ui" });
  await t.f.submit(cs("zmx:Z1", "completed"));
  await t.f.tickNow();
  assert.deepEqual(closes(t.zmx), [], "handed to another run");
  assert.equal(t.f.store.zmxClose("zmx:Z1"), null);
  await t.f.close();
});

test("a closing left by a crash is redone only after the session's turn is still confirmed over; a new turn sends it back to waiting", async () => {
  const { f, zmx } = await zmxRunDone();
  await f.submit(cs("zmx:Z1", "active"));
  await f.submit(report({ session: "zmx:Z1", outcome: "done" }));
  await f.submit(cs("zmx:Z1", "completed"));
  f.store.markZmxClose("zmx:Z1", "closing"); // as after a crash right before the kill
  await f.submit(cs("zmx:Z1", "active")); // and the agent is working again (a person typed to it)
  await f.tickNow();
  assert.deepEqual(closes(zmx), []);
  assert.equal(f.store.zmxClose("zmx:Z1")!.state, "pending");
  await f.submit(cs("zmx:Z1", "completed"));
  await f.tickNow();
  assert.deepEqual(closes(zmx), ["close zmx:Z1"]);
  await f.close();
});

test("closing passes do not overlap, and stopping flowd waits for the one in flight", async () => {
  const { f, zmx } = await zmxRunDone();
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const close = zmx.close.bind(zmx);
  zmx.close = async (s: string) => { await gate; await close(s); };
  await f.submit(cs("zmx:Z1", "active"));
  await f.submit(report({ session: "zmx:Z1", outcome: "done" }));
  await f.submit(cs("zmx:Z1", "completed"));
  let entered = false;
  const close2 = zmx.close;
  zmx.close = async (s: string) => { entered = true; await close2(s); };
  const ticks = [f.tickNow(), f.tickNow(), f.tickNow()];
  while (!entered) await new Promise((r) => setTimeout(r, 1)); // the kill is under way
  const stopping = f.close();
  release();
  await Promise.all([...ticks, stopping]);
  assert.deepEqual(closes(zmx), ["close zmx:Z1"], "one kill");
  const { Store } = await import("../src/store.ts");
  const s = new Store((f as any).o.statePath);
  assert.equal(s.zmxClose("zmx:Z1")!.state, "closed", "recorded before the store closed");
  s.close();
});

test("a refused bind of the session leaves its closing in place", async () => {
  const { f, zmx } = await zmxRunDone();
  await f.submit(cs("zmx:Z1", "active"));
  await f.submit(report({ session: "zmx:Z1", outcome: "done" }));
  assert.ok((await f.submit({ type: "role.bind", run: "z#9", data: { role: "pm", session: "zmx:Z1", by: "human" }, source: "ui" })).error);
  assert.equal(f.store.zmxClose("zmx:Z1")!.state, "pending");
  await f.submit(cs("zmx:Z1", "completed"));
  await f.tickNow();
  assert.deepEqual(closes(zmx), ["close zmx:Z1"]);
  await f.close();
});


// a stale draft: rows are the person's text; the fake does Ctrl+U as Claude Code does with the caret at the end
const presses = (a: FakeAgterm) => a.calls.filter((c) => c === 'press S1 "\\u0015"').length;

test("a draft untouched for draftClearMs is cleared with Ctrl+U, read after each, then the line goes out; its text is kept nowhere", async () => {
  const logs: string[] = [];
  const home = makeHome({ ...STEP_FILES, ...TWO });
  const { f, agterm, clock } = await startFlowd(home, { agterm: new FakeAgterm().addSession("S1"), log: (m: string) => logs.push(m) });
  agterm.boxes.set("S1", draftBox(["secret note one", "secret note two"]));
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  clock.t += 9 * 60_000;
  await settle(f);
  assert.deepEqual([agterm.typed(), presses(agterm)], [[], 0]); // nine minutes: still the person's
  clock.t += 60_000;
  await settle(f);
  assert.equal(presses(agterm), 3); // the second row, the line break, the first row
  assert.equal(agterm.typed().length, 1);
  assert.equal(agterm.boxes.get("S1")!.state, "placeholder");
  assert.ok(logs.some((l) => /cleared a draft of 2 row\(s\) in S1, untouched for 10 min, with 3 Ctrl\+U/.test(l)), logs.join("\n"));
  assert.ok(!logs.join("\n").includes("secret"));
  await f.close();
  for (const db of ["state.db", "state.db-wal"]) if (existsSync(join(home, db))) assert.ok(!readFileSync(join(home, db), "latin1").includes("secret note"), db);
});

test("a draft that changes starts the clock again; draftClearMs 0 never clears", async () => {
  const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  agterm.boxes.set("S1", draftBox(["one"]));
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  clock.t += 8 * 60_000;
  agterm.boxes.set("S1", draftBox(["one more"])); // the person typed
  await settle(f);
  clock.t += 8 * 60_000;
  await settle(f);
  assert.equal(presses(agterm), 0); // sixteen minutes in all, but only eight since the change
  agterm.boxes.set("S1", { ...draftBox(["one more"]), caret: [3, 0], atEnd: false }); // the caret moved: a change too
  clock.t += 10 * 60_000;
  await settle(f);
  clock.t += 10 * 60_000;
  await settle(f);
  assert.equal(presses(agterm), 0); // ten minutes untouched, but the caret is not at the end: left alone
  assert.equal(agterm.typed().length, 0);
  await f.close();
  const off = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1"), draftClearMs: 0 });
  off.agterm.boxes.set("S1", draftBox(["x"]));
  await off.f.submit(start("p", { pm: "S1" }));
  for (let i = 0; i < 3; i++) { off.clock.t += 60 * 60_000; await settle(off.f); }
  assert.deepEqual([presses(off.agterm), off.agterm.typed()], [0, []]);
  await off.f.close();
});

test("clearing stops when the box changes under the keys, or is a suggestion or unknown: the line waits", async () => {
  const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  agterm.boxes.set("S1", draftBox(["first", "second"]));
  // the person types right after the first Ctrl+U
  let typedBack = false;
  agterm.onPress = (s) => { if (!typedBack) { typedBack = true; agterm.boxes.set(s, draftBox(["first", "x"])); } };
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  clock.t += 10 * 60_000;
  await settle(f);
  assert.equal(presses(agterm), 1);
  clock.t += 30 * 60_000;
  await settle(f);
  assert.deepEqual([presses(agterm), agterm.typed()], [1, []]); // no second series into a box that surprised it
  agterm.boxes.set("S1", draftBox(["first", "xy"])); // touched again: a new clock
  agterm.onPress = undefined;
  await settle(f);
  clock.t += 10 * 60_000;
  await settle(f);
  assert.equal(agterm.typed().length, 1);
  await f.close();
  for (const box of [{ state: "unknown", rows: ["?"], caret: [2, 0], atEnd: false }, { state: "placeholder", rows: ["Try"], caret: [2, 0], atEnd: false }] as const) {
    const o = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
    o.agterm.boxes.set("S1", { ...box, rows: [...box.rows], caret: [...box.caret] });
    o.agterm.sessions[0].overlay = box.state === "placeholder"; // something else holds the line; the suggestion is never cleared
    await o.f.submit(start("p", { pm: "S1" }));
    for (let i = 0; i < 3; i++) { o.clock.t += 20 * 60_000; await settle(o.f); }
    assert.deepEqual([presses(o.agterm), o.agterm.typed()], [0, []], box.state);
    await o.f.close();
  }
});


test("a line held for 10 minutes says why in the run's summary and once in the log, until it goes out", async () => {
  const cases: [string, (a: FakeAgterm) => void, (a: FakeAgterm) => void][] = [
    ["covered", (a) => { a.sessions[0].overlay = true; }, (a) => { a.sessions[0].overlay = false; }],
    ["draft", (a) => { a.boxes.set("S1", draftBox(["secret note"], false)); }, (a) => { a.boxes.clear(); }],
    ["unclear", (a) => { a.boxes.set("S1", { state: "unknown", rows: ["secret note"], caret: [2, 0], atEnd: false }); }, (a) => { a.boxes.clear(); }],
    ["unreachable", (a) => { a.down = true; }, (a) => { a.down = false; }],
    ["unreachable", (a) => { a.failType = 1_000; }, (a) => { a.failType = 0; }], // it answers, and takes no text
  ];
  for (const [reason, hold, free] of cases) {
    const logs: string[] = [];
    const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1"), log: (m: string) => logs.push(m) });
    const held = () => f.runSummary(f.store.getRun("p#1")!).lineHeld;
    hold(agterm);
    await f.submit(start("p", { pm: "S1" }));
    await settle(f);
    const since = clock.t;
    clock.t += 10 * 60_000 - 1;
    await settle(f);
    assert.equal(held(), null, reason);
    clock.t += 1;
    await settle(f);
    assert.deepEqual(held(), { role: "pm", reason, since }, reason);
    clock.t += 60_000;
    await settle(f);
    assert.equal(logs.filter((l) => /p#1 pm: a line has waited 10 min for S1/.test(l)).length, 1, logs.join("\n"));
    assert.ok(!logs.join("\n").includes("secret"));
    free(agterm);
    await settle(f);
    assert.deepEqual([held(), agterm.typed().length], [null, 1], reason);
    await f.close();
  }
});

test("an agent's turn is no hold: a line that waits for it says nothing", async () => {
  const { f, agterm, clock } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO }), { agterm: new FakeAgterm().addSession("S1") });
  await f.submit(status("S1", "active"));
  agterm.sessions[0].overlay = true;
  await f.submit(start("p", { pm: "S1" }));
  await settle(f);
  clock.t += 60 * 60_000;
  await settle(f);
  assert.equal(f.runSummary(f.store.getRun("p#1")!).lineHeld, null);
  await f.close();
});


/** A terminal whose session list hangs until the test lets it answer. */
function hangingList(t: FakeAgterm) {
  const answers: ((s: SessionInfo[]) => void)[] = [];
  let asked = 0;
  t.tree = async () => { asked++; return new Promise<SessionInfo[]>((r) => answers.push(r)); };
  return { asked: () => asked, answer: (s: SessionInfo[]) => answers.shift()!(s) };
}

test("a hung session list holds no tick and is not asked again while out; a session bound since it was asked is not closed by it", { timeout: 10_000 }, async () => {
  const zmx = zmxFake();
  const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO, ...ZMX }), { zmx });
  await f.submit(start("z"));
  await settle(f);
  assert.equal(f.store.getRun("z#1")!.roles.pm, "zmx:Z1");
  const list = hangingList(zmx);
  await f.tickNow(); // returns although the list does not
  await f.tickNow();
  await f.tickNow();
  assert.equal(list.asked(), 1);
  // while it hangs, the session is handed to another run
  await f.submit({ type: "run.stop", run: "z#1", data: {}, source: "ui" });
  await f.submit(start("z"));
  await f.submit({ type: "role.bind", run: "z#2", data: { role: "pm", session: "zmx:Z1", by: "human" }, source: "ui" });
  assert.equal(f.store.getRun("z#2")!.roles.pm, "zmx:Z1");
  assert.equal(list.asked(), 2, "the stop asked for itself: what may it close");
  list.answer([]); // the tick's late answer: zmx:Z1 missing, but it was bound after the question
  list.answer([]); // the stop's
  await settle(f);
  assert.equal(f.store.getRun("z#2")!.roles.pm, "zmx:Z1");
  assert.notEqual(f.store.sessionStatus("zmx:Z1"), "closed");
  // the next asking is a fresh question: now it really is gone
  await f.tickNow();
  assert.equal(list.asked(), 3);
  list.answer([]);
  await settle(f);
  assert.equal(f.store.getRun("z#2")!.roles.pm, null);
  await f.close();
});

test("close() does not wait for a hung session list, and its late answer writes nothing", { timeout: 10_000 }, async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  try {
    const zmx = zmxFake();
    const logs: string[] = [];
    const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...TWO, ...ZMX }), { zmx, log: (m: string) => logs.push(m) });
    await f.submit(start("z"));
    await settle(f);
    const list = hangingList(zmx);
    await f.tickNow();
    assert.equal(list.asked(), 1);
    await f.close(); // returns with the list still out
    let touched = 0;
    for (const k of ["openRuns", "sessionStatus", "addEvent", "lastBindIn"] as const) {
      const orig = (f.store as any)[k].bind(f.store);
      (f.store as any)[k] = (...a: unknown[]) => { touched++; return orig(...a); };
    }
    list.answer([]); // after the store is closed
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(unhandled, []);
    assert.equal(touched, 0, "the late answer reached the closed store");
    assert.deepEqual(logs.filter((l) => /database|not open|closed/i.test(l)), [], "a write was tried into the closed store");
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});
