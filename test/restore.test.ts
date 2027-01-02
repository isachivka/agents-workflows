import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FakeAgterm, STEP_FILES, makeHome, settle, startFlowd } from "./daemon-helpers.ts";
import { parseProcess } from "../src/defs.ts";

const work = (o: { restore?: boolean; name?: string } = {}) => `description: d
cwd: /tmp
max_runs: 5
${o.restore === false ? "" : "restore: talk\n"}roles: {dev: {spawn: claude, name: "${o.name ?? "{{run.id}} dev"}"}, peer: {spawn: claude, beside: dev}}
steps:
  - {step: b, role: dev}
  - {step: c, role: peer}
  - {id: close, sh: 'true'}
  - {id: talk, step: a, role: human, detour: true, after: {goto: close}}
`;
const PLAIN = "description: d\ncwd: /tmp\nroles: {dev: {spawn: claude}}\nsteps: [{step: b, role: dev}]\n";
const files = (w = work()) => ({ ...STEP_FILES, "steps/a.md": "---\nsummary: talk\n---\ntalk\n", "processes/work.yaml": w, "processes/plain.yaml": PLAIN });
const ID = "work#1";

async function up(w?: string, opts: Record<string, unknown> = {}, home = makeHome(files(w))) {
  const logs: string[] = [];
  const t = await startFlowd(home, { log: (m: string) => logs.push(m), ...opts });
  const run = (id = ID) => t.f.store.getRun(id)!;
  const status = (session: string, s: string) => t.f.submit({ type: "agterm.status", data: { session, status: s }, source: "agterm" });
  const done = async (entry: string, id = ID) => {
    const r = await t.f.submit({ type: "entry.report", run: id, data: { run: id, entry, outcome: "done", by: "human" }, source: "ui" });
    assert.equal(r.error, undefined);
    await until(() => run(id).current !== entry);
    t.clock.t += 60_000;
    await settle(t.f);
  };
  const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) { await settle(t.f); await new Promise((r) => setTimeout(r, 5)); } assert.ok(ok(), "never came"); };
  const tick = async () => { await t.f.tickNow(); await settle(t.f); await new Promise((r) => setTimeout(r, 20)); await settle(t.f); };
  const begin = async (bind: Record<string, string> = {}, process = "work") => {
    assert.equal((await t.f.submit({ type: "run.start", data: { process, bind }, source: "test" })).error, undefined);
    await settle(t.f);
  };
  /** the run's work to its end; its agents' turns are over unless said otherwise */
  const finish = async (id = ID) => { await done("b", id); await until(() => Boolean(run(id).roles.peer)); await done("c", id); await until(() => run(id).status === "done"); };
  const talk = (id = ID) => {
    const projects = join(home, "claude", "projects", "-tmp");
    mkdirSync(projects, { recursive: true });
    writeFileSync(join(projects, "c1.jsonl"), JSON.stringify({ type: "user", sessionId: "c1", cwd: "/tmp", timestamp: new Date().toISOString(),
      message: { content: `▶ flow: step b · ${id} it.1 — run \`flow show\` for the instructions` } }) + "\n");
  };
  return { ...t, home, logs, run, status, done, until, tick, begin, finish, talk };
}
type T = Awaited<ReturnType<typeof up>>;
const did = (t: FakeAgterm, what: RegExp) => t.calls.filter((c) => what.test(c));
const closes = (t: T) => did(t.agterm, /^close /);
/** ended, its window closed by flowd, its conversation on disk */
async function ended(w?: string) {
  const t = await up(w);
  await t.begin();
  await t.finish();
  await t.tick();
  assert.deepEqual(closes(t), ["close S1"]);
  t.agterm.sessions = [];
  t.agterm.calls = [];
  t.talk();
  return t;
}

test("restore: names a human step of the process, in agterm", () => {
  const ctx = { steps: { b: { id: "b", summary: "s", body: "x", skills: [], source: "" } }, eventTypes: new Set<string>(), actionNames: new Set<string>() };
  const p = (key: string) => parseProcess("p", `description: d\ncwd: /tmp\n${key}\nroles: {dev: {spawn: claude}}\nsteps: [{step: b, role: dev}, {id: talk, step: b, role: human}]\n`, ctx);
  assert.equal(p("restore: talk").restore, "talk");
  assert.equal(p("").restore, undefined);
  for (const bad of ["restore: b", "restore: nope", "restore: [talk]"]) assert.throws(() => p(bad), /restore must name one of the process's human steps/);
  assert.throws(() => p("restore: talk\nterminal: zmx"), /restore brings back agterm windows/);
});

test("restoring an ended run's session brings the run back, and the window is the run's", async () => {
  const t = await ended();
  assert.deepEqual(await t.f.restoreSession(ID, "dev"), { session: "S2" });
  assert.deepEqual([t.run().status, t.run().current, t.run().roles.dev], ["running", "talk", "S2"]);
  assert.deepEqual(did(t.agterm, /^spawn/), ["spawn S2 work | work#1 dev | /tmp | claude --resume 'c1'"]);
  assert.ok(t.agterm.calls.includes("focus S2"));
  assert.deepEqual(t.agterm.typed(), []);
  await t.tick();
  assert.deepEqual(closes(t), [], "an open run holds it");
  await t.done("talk");
  await t.until(() => t.run().status === "done");
  await t.tick();
  assert.deepEqual(closes(t), ["close S2"]);
  await t.f.close();
});

test("two restores at once open one window", async () => {
  const t = await ended();
  assert.deepEqual(await Promise.all([t.f.restoreSession(ID, "dev"), t.f.restoreSession(ID, "dev")]), [{ session: "S2" }, { session: "S2" }]);
  assert.equal(did(t.agterm, /^spawn/).length, 1);
  await t.f.close();
});

test("a window that does not open leaves the run open with its agent asleep, to wake", async () => {
  const t = await ended();
  t.agterm.failSpawn = 1;
  assert.match((await t.f.restoreSession(ID, "dev") as { error: string }).error, /did not open: no agterm/);
  assert.deepEqual([t.run().status, t.run().roles.dev, t.run().asleep?.dev?.conversation], ["running", null, "c1"]);
  assert.deepEqual(await t.f.restoreSession(ID, "dev"), { session: "S2" });
  assert.deepEqual([t.run().roles.dev, t.run().asleep?.dev], ["S2", undefined]);
  await t.f.close();
});

test("no conversation on disk, or flows off: the run stays ended and nothing opens", async () => {
  const t = await up();
  await t.begin();
  await t.finish();
  await t.tick();
  t.agterm.sessions = [];
  assert.match((await t.f.restoreSession(ID, "dev") as { error: string }).error, /no conversation of work#1 dev/);
  assert.equal(t.run().status, "done");
  t.talk();
  await t.f.turnOff();
  assert.match((await t.f.restoreSession(ID, "dev") as { error: string }).error, /flows is off/);
  assert.equal(t.run().status, "done");
  await t.f.close();
});

test("the agent of a split pane is not restored by itself, ended or asleep", async () => {
  const t = await ended();
  for (let i = 0; i < 2; i++) {
    assert.match((await t.f.restoreSession(ID, "peer") as { error: string }).error, /dev's split pane/);
    assert.deepEqual(did(t.agterm, /^(spawn|beside)/).length, i);
    assert.deepEqual(t.f.runSummary(t.run()).resumable, ["dev"]);
    if (i === 0) await t.f.restoreSession(ID, "dev");
  }
  await t.f.close();
});

test("a window closed while the person talks can be restored again, and after Done too", async () => {
  const t = await ended();
  const shut = async (session: string) => {
    t.agterm.sessions = [];
    await t.f.submit({ type: "agterm.closed", data: { session }, source: "agterm" });
    await settle(t.f);
    assert.equal(t.run().roles.dev, null);
  };
  await t.f.restoreSession(ID, "dev");
  await shut("S2");
  assert.deepEqual(await t.f.restoreSession(ID, "dev"), { session: "S3" });
  assert.deepEqual([t.run().current, t.run().roles.dev], ["talk", "S3"]);
  await shut("S3");
  await t.done("talk");
  await t.until(() => t.run().status === "done");
  assert.deepEqual(t.f.runSummary(t.run()).resumable, ["dev"]);
  assert.deepEqual(await t.f.restoreSession(ID, "dev"), { session: "S4" });
  assert.equal(t.run().status, "running");
  await t.f.close();
});

test("when agterm cannot list all sessions nothing is opened and the run stays as it is", async () => {
  const t = await ended();
  const tree = t.agterm.tree.bind(t.agterm);
  t.agterm.tree = async () => Object.assign([], { partial: true });
  assert.match((await t.f.restoreSession(ID, "dev") as { error: string }).error, /one window only/);
  t.agterm.tree = tree;
  t.agterm.down = true;
  assert.match((await t.f.restoreSession(ID, "dev") as { error: string }).error, /did not say which sessions are open/);
  assert.deepEqual([t.run().status, did(t.agterm, /^spawn/)], ["done", []]);
  await t.f.close();
});

test("an ended run's window that is still open is taken back, not opened twice", async () => {
  const t = await up();
  t.agterm.addSession("H1");
  await t.begin({ dev: "H1" });
  await t.finish();
  await t.tick();
  assert.deepEqual(await t.f.restoreSession(ID, "dev"), { session: "H1" });
  assert.deepEqual([t.run().status, t.run().roles.dev, did(t.agterm, /^spawn/)], ["running", "H1", []]);
  await t.f.close();
});

test("an ended run's window waits for its agents' turns, in either half", async () => {
  for (const half of ["S1", "S1:right"]) {
    const t = await up();
    await t.begin();
    await t.until(() => t.run().roles.dev === "S1");
    await t.done("b");
    await t.until(() => Boolean(t.run().roles.peer));
    await t.status(half, "active");
    await t.done("c");
    await t.until(() => t.run().status === "done");
    await t.tick();
    assert.deepEqual(closes(t), []);
    await t.status(half, "completed");
    await t.tick();
    assert.deepEqual(closes(t), ["close S1"]);
    await t.f.close();
  }
});

test("a pane agterm shows at work keeps the window, whatever status flowd has: after a restart, or before the hook came", async () => {
  for (const restart of [true, false]) {
    let t = await up();
    await t.begin();
    await t.finish();
    if (restart) await t.status("S1:right", "active");
    const half = (id: string) => t.agterm.sessions.find((s) => s.id === id)!;
    Object.assign(half("S1"), { status: "completed", split: { working: false, blocked: false } });
    Object.assign(half("S1:right"), { split: { working: true, blocked: false } });
    if (restart) {
      await t.f.close();
      t = await up(undefined, { agterm: t.agterm }, t.home);
    }
    assert.notEqual(t.f.store.sessionStatus("S1:right"), "active", "the store alone would let it close");
    await t.tick();
    assert.deepEqual(closes(t), [], `restart: ${restart}`);
    half("S1:right").split = { working: false, blocked: false };
    await t.tick();
    assert.deepEqual(closes(t), ["close S1"]);
    await t.f.close();
  }
});

test("a close that failed is tried again, and said once; a restart of flowd forgets none", async () => {
  const t = await up();
  await t.begin();
  await t.finish();
  const close = t.agterm.close.bind(t.agterm);
  t.agterm.close = async () => { throw new Error("busy"); };
  await t.tick();
  await t.tick();
  assert.equal(t.logs.filter((l) => /closing S1 failed: busy/.test(l)).length, 1);
  await t.f.close();
  t.agterm.close = close;
  const again = await up(undefined, { agterm: t.agterm }, t.home);
  await again.tick();
  assert.deepEqual(did(t.agterm, /^close /), ["close S1"]);
  await again.f.close();
});

test("a definition that gains the key while flowd runs covers the runs already there", async () => {
  const t = await up(work({ restore: false }));
  await t.begin();
  await t.finish();
  await t.tick();
  assert.deepEqual(closes(t), []);
  writeFileSync(join(t.home, "processes", "work.yaml"), work());
  t.f.reloadDefs();
  await t.tick();
  assert.deepEqual(closes(t), ["close S1"]);
  await t.f.close();
});

const bind = (t: T, role: string, session: string, run = ID) => t.f.submit({ type: "role.bind", run, data: { role, session, by: "human" }, source: "ui" });
/** the person's own window, in the workspace of the process unless said otherwise */
const own = (t: T, id: string, workspace = "work") => t.agterm.sessions.push({ id, name: id, cwd: "/", workspace });

test("a window replaced in an open run closes", async () => {
  const t = await up();
  own(t, "H1");
  await t.begin();
  await t.until(() => t.run().roles.dev === "S1");
  await bind(t, "dev", "H1");
  await t.tick();
  assert.deepEqual(closes(t), ["close S1"]);
  await t.f.close();
});

test("a window bound by hand in the process's workspace closes with its run, once its agent's turn is over", async () => {
  for (const how of ["end", "stop", "restart"]) {
    let t = await up();
    own(t, "H1");
    await t.begin();
    await t.until(() => t.run().roles.dev === "S1");
    await bind(t, "dev", "H1");
    await t.tick();
    t.agterm.calls = [];
    if (how === "stop") await t.f.submit({ type: "run.stop", run: ID, data: {}, source: "ui" });
    else await t.finish();
    await t.status("H1", "active");
    await t.tick();
    assert.deepEqual(closes(t), [], `${how}: at work`);
    await t.status("H1", "completed");
    if (how === "restart") {
      await t.f.close();
      t = await up(undefined, { agterm: t.agterm }, t.home);
    }
    await t.tick();
    assert.deepEqual(closes(t), ["close H1"], how);
    await t.f.close();
  }
});

test("one half flowd's, the other bound by hand: the window closes with the run", async () => {
  const t = await up();
  await t.begin();
  await t.until(() => t.run().roles.dev === "S1");
  own(t, "S1:right");
  await bind(t, "peer", "S1:right");
  await t.finish();
  await t.tick();
  assert.deepEqual(closes(t), ["close S1"]);
  await t.f.close();
});

test("a window bound by hand stays: in another workspace, replaced in its run, or beside a half nobody bound", async () => {
  for (const how of ["elsewhere", "replaced", "half"]) {
    const t = await up();
    own(t, "H1", how === "elsewhere" ? "W" : "work");
    await t.begin();
    await t.until(() => t.run().roles.dev === "S1");
    await bind(t, "dev", "H1");
    if (how === "replaced") await bind(t, "dev", "S1");
    if (how === "half") own(t, "H1:right");
    await t.f.submit({ type: "run.stop", run: ID, data: {}, source: "ui" });
    await t.tick();
    assert.ok(!closes(t).includes("close H1"), how);
    await t.f.close();
  }
  const t = await up();
  own(t, "H1", "plain");
  await t.begin({}, "plain");
  await t.until(() => t.run("plain#1").roles.dev === "S1");
  await bind(t, "dev", "H1", "plain#1");
  await t.done("b", "plain#1");
  await t.tick();
  assert.deepEqual(closes(t), [], "no restore");
  await t.f.close();
});

test("a window known only by its name stays after a bind of it that did not take: refused, queued, or refused before refusals were marked", async () => {
  for (const how of ["refused", "queued", "queued for its own role", "unmarked"]) {
    const t = await up(work({ name: "mine" }));
    t.agterm.sessions.push({ id: "H1", name: "mine", cwd: "/", workspace: "work" });
    t.agterm.failSpawn = 1;
    await t.begin();
    await t.until(() => t.run().roles.dev === "H1");
    if (how === "refused") assert.match((await bind(t, "peer", "H1")).error ?? "", /already dev/);
    await t.f.submit({ type: "run.stop", run: ID, data: {}, source: "ui" });
    if (how !== "refused") {
      const id = t.f.store.addEvent({ type: "role.bind", run: ID, data: { role: how === "queued for its own role" ? "dev" : "peer", session: "H1", by: "human" }, source: "ui" }, t.clock.t);
      if (how === "unmarked") t.f.store.markProcessed(id);
    }
    await t.tick();
    assert.deepEqual(closes(t), [], how);
    await t.f.close();
  }
});

test("a refused bind to another run does not take flowd's window from the run that has it", async () => {
  const t = await up();
  await t.begin();
  await t.until(() => t.run().roles.dev === "S1");
  await t.begin();
  await t.until(() => t.run("work#2").roles.dev === "S2");
  assert.match((await bind(t, "dev", "S1", "work#2")).error ?? "", /already bound to work#1/);
  await t.finish();
  await t.tick();
  assert.deepEqual(closes(t), ["close S1"]);
  await t.f.close();
});

test("a split the person opened where the agent's pane had been keeps the window open", async () => {
  const t = await up();
  await t.begin();
  await t.done("b");
  await t.until(() => t.run().roles.peer === "S1:right");
  t.agterm.sessions = t.agterm.sessions.filter((s) => s.id !== "S1:right");
  await t.f.submit({ type: "agterm.closed", data: { session: "S1:right" }, source: "agterm" });
  t.agterm.addSession("S1:right");
  await t.f.submit({ type: "entry.goto", run: ID, entry: "close", data: {}, source: "ui" });
  await t.until(() => t.run().status === "done");
  await t.tick();
  assert.deepEqual(closes(t), []);
  await t.f.close();
});

test("a window a retried spawn knew only by its name is not closed, by an end or by a stop", async () => {
  for (const how of ["end", "stop"]) {
    const t = await up(work({ name: "mine" }));
    t.agterm.sessions.push({ id: "H1", name: "mine", cwd: "/", workspace: "work" });
    t.agterm.failSpawn = 1;
    await t.begin();
    await t.until(() => t.run().roles.dev === "H1");
    if (how === "end") await t.finish();
    else await t.f.submit({ type: "run.stop", run: ID, data: {}, source: "ui" });
    await t.tick();
    assert.deepEqual(closes(t), [], how);
    await t.f.close();
  }
});

test("flows off closes nothing, and a process without the key keeps its windows", async () => {
  const t = await up();
  await t.begin({}, "plain");
  await t.done("b", "plain#1");
  await t.tick();
  assert.equal(t.run("plain#1").status, "done");
  await t.begin();
  await t.finish();
  await t.f.turnOff();
  await t.tick();
  assert.deepEqual(closes(t), []);
  await t.f.close();
});
