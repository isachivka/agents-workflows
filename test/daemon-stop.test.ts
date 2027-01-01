import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FakeAgterm, STEP_FILES, makeHome, proc, settle, startFlowd } from "./daemon-helpers.ts";

const BC = "  - {step: b, role: pm}\n  - {step: c, role: pm}\n";
const P = proc(BC);
const Z = proc(BC, "terminal: zmx\n", "z");
const SLEEPY = proc(BC, "hibernate: 1m\n", "sleepy");
const OUTER = proc("  - {step: b, role: pm}\n  - {inner: true, role: pm}\n  - {step: c, role: pm}\n", "", "outer");
const ZOUTER = proc("  - {step: b, role: pm}\n  - {inner: true, role: pm, on_fail: {goto: c}}\n  - {step: c, role: pm}\n", "terminal: zmx\n", "zouter");
const LEAF = proc("  - {step: b, role: pm}\n", "", "leaf");
const PAIR = { "processes/pair.yaml": "description: d\ncwd: /tmp\nroles: {lead: {spawn: claude}, peer: {spawn: claude, beside: lead}}\nsteps:\n  - {step: b, role: peer}\n  - {step: c, role: lead}\n" };
const SOLO_PEER = { "processes/solo.yaml": "description: d\ncwd: /tmp\nroles: {dev: {spawn: claude}}\nsteps:\n  - {step: b, role: dev}\n" };
const ALL = { ...STEP_FILES, ...P, ...Z, ...SLEEPY, ...OUTER, ...ZOUTER, ...LEAF, ...PAIR, ...SOLO_PEER };

const start = (process: string, bind: Record<string, string> = {}, extra: Record<string, unknown> = {}) => ({ type: "run.start", data: { process, bind, ...extra }, source: "test" });
const status = (session: string, s: string) => ({ type: "agterm.status", data: { session, status: s }, source: "agterm" });
const stop = (run: string) => ({ type: "run.stop", run, data: {}, source: "ui" });
const bind = (run: string, role: string, session: string) => ({ type: "role.bind", run, data: { role, session, by: "human" }, source: "ui" });
const reopen = (run: string) => ({ type: "run.reopen", run, data: { entry: "b" }, source: "test" });
/** what the stop did to the terminals */
const did = (t: FakeAgterm) => t.calls.filter((c) => /^(press|close) /.test(c));
const esc = (s: string) => `press ${s} "\\u001b"`;
const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok(), "never came"); };

async function up(process: string, o: { bind?: Record<string, string>; extra?: Record<string, unknown>; opts?: Record<string, unknown> } = {}) {
  const logs: string[] = [];
  const home = makeHome(ALL);
  const t = await startFlowd(home, { log: (m: string) => logs.push(m), ...o.opts });
  t.agterm.addSession("H1", "H2");
  assert.equal((await t.f.submit(start(process, o.bind, o.extra))).error, undefined);
  await settle(t.f);
  return { ...t, home, logs };
}

test("a stopped run's own agent: Esc in the middle of a turn, then its terminal closes, once", async () => {
  const { f, agterm } = await up("p");
  await f.submit(status("S1", "active"));
  await f.submit(stop("p#1"));
  await settle(f);
  assert.deepEqual(did(agterm), [esc("S1"), "close S1"]);
  assert.equal(f.store.getRun("p#1")!.status, "stopped");
  await f.tickNow();
  await settle(f);
  assert.equal(did(agterm).length, 2);
  await f.close();
});

test("an idle one closes without a key", async () => {
  const { f, agterm } = await up("p");
  await f.submit(status("S1", "completed"));
  await f.submit(stop("p#1"));
  await settle(f);
  assert.deepEqual(did(agterm), ["close S1"]);
  await f.close();
});

test("a terminal bound by hand stays open: Esc only in the middle of a turn", async () => {
  for (const [s, keys] of [["blocked", [esc("H1")]], ["idle", []]] as const) {
    const { f, agterm } = await up("p", { bind: { pm: "H1" } });
    await f.submit(status("H1", s));
    await f.submit(stop("p#1"));
    await settle(f);
    assert.deepEqual(did(agterm), keys);
    await f.close();
  }
});

test("hibernate does not close later what a stop left open", async () => {
  const { f, agterm, clock } = await up("sleepy", { bind: { pm: "H1" } });
  await f.submit(status("H1", "active"));
  await f.submit(stop("sleepy#1"));
  await settle(f);
  await f.submit(status("H1", "completed"));
  for (let i = 0; i < 3; i++) { clock.t += 3_600_000; await f.tickNow(); await settle(f); }
  assert.deepEqual(did(agterm), [esc("H1")]);
  await f.close();
});

test("a parent and its nested run on one terminal: stopping the parent closes it once; stopping the nested one leaves it", async () => {
  /** flowd opened S1 for outer#1, which lent it to leaf#1 */
  const lent = async () => {
    const t = await up("outer", { extra: { inner: ["leaf"] } });
    await t.f.submit(status("S1", "active"));
    await t.f.submit({ type: "entry.report", data: { session: "S1", outcome: "done" }, source: "cli" });
    await settle(t.f);
    assert.equal(t.f.store.runBySession("S1")?.run.id, "leaf#1");
    return t;
  };
  const a = await lent();
  await a.f.submit(stop("outer#1"));
  await settle(a.f);
  assert.deepEqual(["outer#1", "leaf#1"].map((id) => a.f.store.getRun(id)!.status), ["stopped", "stopped"]);
  assert.deepEqual(did(a.agterm), [esc("S1"), "close S1"]);
  await a.f.close();

  const b = await lent();
  await b.f.submit(stop("leaf#1"));
  await settle(b.f);
  assert.equal(b.f.store.getRun("outer#1")!.status, "needs-human");
  assert.deepEqual(did(b.agterm), [esc("S1")]);
  await b.f.close();
});

test("a split window closes only when both halves are the stopped run's own", async () => {
  const both = await up("pair");
  assert.deepEqual(both.f.store.getRun("pair#1")!.roles, { lead: "S1", peer: "S1:right" });
  await both.f.submit(stop("pair#1"));
  await settle(both.f);
  assert.deepEqual(did(both.agterm), ["close S1"]);
  await both.f.close();

  // the right half is another open run's
  const shared = await up("p");
  shared.agterm.addSession("S1:right");
  await shared.f.submit(start("solo", { dev: "S1:right" }));
  await settle(shared.f);
  await shared.f.submit(stop("p#1"));
  await settle(shared.f);
  assert.deepEqual(did(shared.agterm), []);
  await shared.f.close();

  // the left half is a person's
  const hand = await up("pair", { bind: { lead: "H1" } });
  assert.equal(hand.f.store.getRun("pair#1")!.roles.peer, "H1:right");
  await hand.f.submit(status("H1:right", "active"));
  await hand.f.submit(stop("pair#1"));
  await settle(hand.f);
  assert.deepEqual(did(hand.agterm), [esc("H1:right")]);
  await hand.f.close();

  // the right half is no run's: somebody split the window
  const split = await up("p");
  split.agterm.addSession("S1:right");
  await split.f.submit(status("S1", "active"));
  await split.f.submit(stop("p#1"));
  await settle(split.f);
  assert.deepEqual(did(split.agterm), [esc("S1")]);
  await split.f.close();
});

test("zmx: killed only while its label is the spawn's own token", async () => {
  const run = async (change: (z: FakeAgterm) => void) => {
    const zmx = Object.assign(new FakeAgterm(), { prefix: "zmx:Z" });
    const { f } = await up("z", { opts: { zmx } });
    await f.submit(status("zmx:Z1", "active"));
    change(zmx);
    await f.submit(stop("z#1"));
    await settle(f);
    await f.close();
    return did(zmx);
  };
  assert.deepEqual(await run(() => {}), [esc("zmx:Z1"), "close zmx:Z1"]);
  assert.deepEqual(await run((z) => { z.sessions[0].labels = { flows_spawn: "someone-else" }; }), []);
  assert.deepEqual(await run((z) => { z.sessions = []; }), []);
});

test("a half under an id the run once spawned, and held by no run now, keeps the window open", async () => {
  const { f, agterm } = await up("pair");
  await f.submit(bind("pair#1", "peer", "H1"));
  agterm.sessions = agterm.sessions.filter((s) => s.id !== "S1:right");
  agterm.addSession("S1:right"); // the person's own split, in the place of the one flowd made
  await f.submit(stop("pair#1"));
  await settle(f);
  assert.deepEqual(did(agterm), []);
  await f.close();
});

test("a right half still opening when the run stops closes with the left one", async () => {
  const { f, agterm } = await up("pair", {});
  // as when the spawn's answer comes after the stop: the left half alone was left open
  const close = agterm.close.bind(agterm);
  agterm.close = async () => { throw new Error("busy"); };
  await f.submit(stop("pair#1"));
  await settle(f);
  agterm.close = close;
  await f.submit({ type: "role.bind", run: "pair#1", data: { role: "peer", session: "S1:right", by: "spawn" }, source: "flowd" });
  await settle(f);
  assert.deepEqual(did(agterm), ["close S1"]);
  await f.close();
});

/** zmx whose first list after `hold()` waits for `answer()` */
function slowList() {
  const zmx = Object.assign(new FakeAgterm(), { prefix: "zmx:Z" });
  const tree = zmx.tree.bind(zmx);
  let answer!: () => void;
  let asked = false;
  return { zmx, asked: () => asked, answer: () => answer(), hold: () => {
    const gate = new Promise<void>((r) => { answer = r; });
    zmx.tree = async () => { if (!asked) { asked = true; await gate; } return tree(); };
  } };
}

test("a zmx agent another run took while the list was coming gets no Esc", { timeout: 10_000 }, async () => {
  const { zmx, hold, asked, answer } = slowList();
  const { f } = await up("z", { opts: { zmx } });
  await f.submit(status("zmx:Z1", "active"));
  hold();
  await f.submit(stop("z#1"));
  await until(asked);
  assert.equal((await f.submit(start("z", { pm: "zmx:Z1" }))).error, undefined);
  assert.equal(f.store.runBySession("zmx:Z1")?.run.id, "z#2");
  answer();
  await settle(f);
  assert.deepEqual(did(zmx), []);
  await f.close();
});

test("a zmx agent lent to a stopped nested run gets its Esc, unless its parent has written to it meanwhile", { timeout: 10_000 }, async () => {
  for (const wrote of [false, true]) {
    const { zmx, hold, asked, answer } = slowList();
    const { f, clock } = await up("zouter", { opts: { zmx }, extra: { inner: ["leaf"] } });
    await f.submit(status("zmx:Z1", "active"));
    await f.submit({ type: "entry.report", data: { session: "zmx:Z1", outcome: "done" }, source: "cli" });
    await settle(f);
    assert.equal(f.store.runBySession("zmx:Z1")?.run.id, "leaf#1");
    clock.t += 60_000;
    hold();
    await f.submit(stop("leaf#1"));
    await until(asked);
    if (wrote) {
      await f.submit(status("zmx:Z1", "completed"));
      await until(() => f.store.getRun("zouter#1")!.current === "c");
      await f.flush();
      await until(() => zmx.typed().some((c) => c.includes("step c")));
      await f.submit(status("zmx:Z1", "active"));
    }
    answer();
    await settle(f);
    assert.deepEqual(did(zmx), wrote ? [] : [esc("zmx:Z1")]);
    await f.close();
  }
});

test("a terminal another run took between the Esc and the close stays open", async () => {
  const { f, agterm } = await up("p");
  await f.submit(status("S1", "active"));
  const tree = agterm.tree.bind(agterm);
  let taken = false;
  agterm.tree = async () => {
    if (!taken && did(agterm).length) { taken = true; await f.submit(start("p", { pm: "S1" })); }
    return tree();
  };
  await f.submit(stop("p#1"));
  await settle(f);
  assert.equal(f.store.getRun("p#2")!.roles.pm, "S1");
  assert.deepEqual(did(agterm), [esc("S1")]);
  await f.close();
});

test("the same run reopened before the close keeps its terminal", async () => {
  const { f, agterm } = await up("p");
  await f.submit(status("S1", "active"));
  const tree = agterm.tree.bind(agterm);
  let again = false;
  agterm.tree = async () => {
    if (!again && did(agterm).length) { again = true; assert.equal((await f.submit(reopen("p#1"))).error, undefined); }
    return tree();
  };
  await f.submit(stop("p#1"));
  await settle(f);
  assert.deepEqual([f.store.getRun("p#1")!.status, f.store.getRun("p#1")!.roles.pm], ["running", "S1"]);
  assert.deepEqual(did(agterm), [esc("S1")]);
  await f.close();
});

/** p#1's conversation as Claude keeps it */
function transcript(home: string) {
  const projects = join(home, "claude", "projects", "-tmp");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "c1.jsonl"), JSON.stringify({ type: "user", sessionId: "c1", cwd: "/tmp/w", timestamp: new Date().toISOString(),
    message: { content: "▶ flow: step b · p#1 it.1 — run `flow show` for the instructions" } }) + "\n");
}

test("a run reopened while its terminal is closing does not take it for a live one: the role wakes into its conversation", { timeout: 10_000 }, async () => {
  const { f, agterm, home } = await up("p");
  transcript(home);
  const close = agterm.close.bind(agterm);
  let finish!: () => void;
  const held = new Promise<void>((r) => { finish = r; });
  let closing = false;
  agterm.close = async (s) => { closing = true; await held; await close(s); };
  await f.submit(stop("p#1"));
  await until(() => closing);
  assert.equal((await f.submit(reopen("p#1"))).error, undefined);
  const run = f.store.getRun("p#1")!;
  assert.notEqual(run.roles.pm, "S1");
  assert.equal(run.asleep?.pm?.conversation, "c1");
  finish();
  await settle(f);
  assert.ok(agterm.calls.some((c) => c.startsWith("spawn S2") && c.includes("--resume 'c1'")), agterm.calls.join("\n"));
  await f.close();
});

test("stop, then reopen: the conversation comes back in a new terminal", async () => {
  const { f, agterm, home } = await up("p");
  transcript(home);
  await f.submit(stop("p#1"));
  await settle(f);
  assert.deepEqual(did(agterm), ["close S1"]);
  await f.submit(reopen("p#1"));
  await settle(f);
  assert.ok(agterm.calls.some((c) => c.startsWith("spawn S2") && c.includes("--resume 'c1'")), agterm.calls.join("\n"));
  await f.close();
});

test("a session list that hangs holds nothing up, and nothing is closed without one", { timeout: 10_000 }, async () => {
  const { f, agterm } = await up("p");
  agterm.tree = () => new Promise(() => {});
  await f.submit(stop("p#1"));
  assert.equal((await f.submit(start("p", { pm: "H1" }))).error, undefined);
  assert.equal(f.store.getRun("p#1")!.status, "stopped");
  await f.close();
  assert.deepEqual(did(agterm), []);
});

test("a session list that fails closes nothing and is logged", async () => {
  const { f, agterm, logs } = await up("p");
  agterm.tree = async () => { throw new Error("no answer"); };
  await f.submit(stop("p#1"));
  await settle(f);
  assert.deepEqual(did(agterm), []);
  assert.ok(logs.some((l) => l.includes("p#1") && l.includes("no answer")), logs.join("\n"));
  await f.close();
});

test("a terminal still opening when the run stops is closed once it is there", async () => {
  const t = await startFlowd(makeHome(ALL));
  const spawn = t.agterm.spawn.bind(t.agterm);
  let open!: () => void;
  const gate = new Promise<void>((r) => { open = r; });
  let asked = false;
  t.agterm.spawn = async (o) => { asked = true; await gate; return spawn(o); };
  await t.f.submit(start("p"));
  void t.f.flush();
  await until(() => asked);
  await t.f.submit(stop("p#1"));
  open();
  await settle(t.f);
  assert.deepEqual(did(t.agterm), ["close S1"]);
  await t.f.close();
});

test("a close that fails is logged; the run is stopped all the same", async () => {
  const { f, agterm, logs } = await up("p");
  agterm.close = async () => { throw new Error("will not close"); };
  await f.submit(stop("p#1"));
  await settle(f);
  assert.equal(f.store.getRun("p#1")!.status, "stopped");
  assert.ok(logs.some((l) => l.includes("S1") && l.includes("will not close")), logs.join("\n"));
  await f.close();
});

test("pausing a run or switching flows off closes nothing", async () => {
  const { f, agterm } = await up("p");
  await f.submit({ type: "run.pause", run: "p#1", data: {}, source: "ui" });
  await f.turnOff();
  await settle(f);
  assert.deepEqual(agterm.calls.filter((c) => c.startsWith("close")), []);
  await f.close();
});
