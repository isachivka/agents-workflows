import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer as httpServer } from "node:http";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHAT_ON, STEP_FILES, chatLog, proc, resetChat, settle } from "./daemon-helpers.ts";
import { serve } from "./http-helpers.ts";
import { sidebarProgram } from "./sidebar-helpers.ts";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.ts");

/**
 * Runs the CLI. AGTERM_SESSION_ID and FLOW_SESSION are always set explicitly: the test runner
 * itself may live in an agterm or a flows session.
 */
function flow(args: string[], env: Record<string, string>, stdin = "") {
  const started = Date.now();
  return new Promise<{ code: number; stdout: string; stderr: string; ms: number }>((resolve) => {
    const child = execFile(process.execPath, [CLI, ...args], { env: { ...process.env, AGTERM_SESSION_ID: "", AGTERM_PANE: "", FLOW_SESSION: "", ...env } }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
      resolve({ code, stdout, stderr, ms: Date.now() - started });
    });
    child.stdin?.end(stdin);
  });
}

const TWO = proc("  - {step: b, role: pm}\n  - {step: c, role: pm}\n");

test("an agent session shows, sets, reports, and cannot report twice", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  await s.call("POST", "/api/runs", { process: "p" });
  await settle(s.f);
  const env = { FLOWD_URL: s.base, AGTERM_SESSION_ID: "S1" };
  const shown = await flow(["show"], env);
  assert.equal(shown.code, 0);
  assert.match(shown.stdout, /Do B for p#1/);
  const noNote = await flow(["failed"], env);
  assert.deepEqual([noNote.code, noNote.stderr], [1, "flow: flow failed needs --note saying what went wrong\n"]);
  const set = await flow(["set", "pr=https://x/pull/1"], env);
  assert.deepEqual([set.code, set.stderr], [0, ""]);
  assert.deepEqual(s.f.store.getRun("p#1")!.vars, { pr: "https://x/pull/1" });
  const other = await flow(["set", "pull_request=https://github.com/o/r/pull/7", "thread=https://chat.example/x/1"], env);
  assert.equal(other.code, 0);
  assert.equal(other.stderr, "flow: hint: pull_request looks like a pull request — the standard name is pr (flow set pr=https://github.com/o/r/pull/7)\n");
  const slack = await flow(["set", "thread=https://acme.slack.com/archives/C1/p2"], env);
  assert.equal(slack.stderr, "flow: hint: thread looks like a Slack thread — the standard name is slack_thread (flow set slack_thread=https://acme.slack.com/archives/C1/p2)\n");
  const issue = await flow(["set", "issue=https://acme.example.net/browse/AB-7"], env);
  assert.equal(issue.stderr, "flow: hint: issue looks like an issue's page — the standard names are issue for its key and issue_url for the link (flow set issue=AB-7 issue_url=https://acme.example.net/browse/AB-7)\n");
  const done = await flow(["done", "--note", "ok"], env);
  assert.deepEqual([done.code, done.stdout], [0, "recorded done\n"]);
  const twice = await flow(["done"], env);
  assert.deepEqual([twice.code, twice.stderr], [1, "flow: step c has not reached the agent yet\n"]);
  await s.close();
});

test("flow route sends a message on by its number, flow inbox lists them, ls --names names the runs", async () => {
  const router = { "processes/router.yaml": "description: d\ncwd: /tmp\ninbox: true\nroles: {router: {spawn: claude}}\nsteps: [{step: b, role: router}]\n" };
  const s = await serve({ ...STEP_FILES, ...TWO, ...router });
  await s.call("POST", "/api/inbox", { text: "fix it" });
  await s.call("POST", "/api/inbox", { text: "hello" });
  await settle(s.f);
  const env = { FLOWD_URL: s.base, AGTERM_SESSION_ID: "S1" };
  assert.match((await flow(["route", "x", "--reply", "y"], env)).stderr, /usage: flow route ID/);
  const started = await flow(["route", "1", "--start", "p", "--var", "title=A title", "--note", "n"], env);
  assert.deepEqual([started.code, started.stdout], [0, "1 → p#1\n"], started.stderr);
  assert.deepEqual((await flow(["route", "2", "--reply", "hi"], env)).stdout, "2 answered\n");
  assert.equal((await flow(["inbox"], env)).stdout, "2  answered: hi\n  hello\n1  started p#1\n  fix it\n");
  assert.match((await flow(["ls", "--process", "p", "--names"], env)).stdout, /^p#1 {2}running {2}A title · p\n$/);
  await s.close();
});

test("from a plain terminal: start, ls, signal, human done", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO, ...proc("  - {id: w, wait_for: signal.go}\n  - {step: c, role: human}\n", "", "q") });
  const env = { FLOWD_URL: s.base };
  assert.deepEqual((await flow(["start", "q"], env)).stdout, "q#1\n");
  assert.match((await flow(["ls"], env)).stdout, /^q#1 {2}it\.1 {2}running {2}w \(waiting\) {2}waits signal\.go$/m);
  assert.equal((await flow(["signal", "go"], env)).stdout, "sent signal.go\n");
  await s.f.idle();
  assert.equal(s.f.store.getRun("q#1")!.current, "c");
  const noSession = await flow(["done"], env);
  assert.equal(noSession.code, 1);
  assert.match(noSession.stderr, /no session/);
  const unnamed = await flow(["done", "--human"], env);
  assert.deepEqual([unnamed.code, unnamed.stderr], [1, "flow: flow done --human closes a step as the person: name it with --run and --step (flow ls shows them); to report your own step, leave out --human\n"]);
  assert.equal((await flow(["done", "--human", "--run", "q#1", "--step", "c"], env)).code, 0);
  assert.equal(s.f.store.getRun("q#1")!.status, "done");
  await s.close();
});

test("flow off and flow on flip the switch; a start meanwhile queues", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const env = { FLOWD_URL: s.base };
  assert.equal((await flow(["off"], env)).stdout, "flows is off: nothing new starts, running runs are paused (flow on to go on)\n");
  assert.ok(s.f.offSince() !== null);
  assert.match((await flow(["start", "p"], env)).stdout, /^p#1 queued/);
  assert.equal((await flow(["on"], env)).stdout, "flows is on: the runs it paused go on\n");
  await s.f.idle();
  assert.equal(s.f.store.getRun("p#1")!.status, "running");
  await s.close();
});

test("usage errors and help", async () => {
  const env = { FLOWD_URL: "http://127.0.0.1:9" };
  assert.equal((await flow(["help"], env)).code, 0);
  const bad = await flow(["done", "--bogus"], env);
  assert.deepEqual([bad.code, bad.stderr], [1, "flow: unknown option --bogus\n"]);
  assert.equal((await flow(["set", "novalue"], env)).code, 1);
  assert.equal((await flow(["frobnicate"], env)).code, 1);
});

test("with flowd down, commands say so and hooks stay silent and fast", async () => {
  const down = { FLOWD_URL: "http://127.0.0.1:9" };
  const ls = await flow(["ls"], down);
  assert.equal(ls.code, 1);
  assert.match(ls.stderr, /^flow: flowd is not running: launchctl kickstart gui\/\d+\/local\.flows/);

  const sockets: Socket[] = [];
  const hang = createServer((sock) => { sockets.push(sock); }); // accepts and never answers
  await new Promise<void>((r) => hang.listen(0, "127.0.0.1", r));
  const hung = { FLOWD_URL: `http://127.0.0.1:${(hang.address() as AddressInfo).port}`, AGT_EVENT_KIND: "status", AGT_EVENT_STATUS: "idle", AGT_SESSION_ID: "S1" };
  for (const args of [["agterm-hook"], ["claude-hook", "compacted"]]) {
    const r = await flow(args, hung);
    assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
    assert.ok(r.ms < 3_500, `${args[0]} took ${r.ms} ms`);
  }
  for (const s of sockets) s.destroy();
  hang.close();
});

test("an agent waits on purpose: flow wait needs a note, and show and ls tell what it waits for", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  await s.call("POST", "/api/runs", { process: "p" });
  await settle(s.f);
  const env = { FLOWD_URL: s.base, AGTERM_SESSION_ID: "S1" };
  const noNote = await flow(["wait"], env);
  assert.deepEqual([noNote.code, noNote.stderr], [1, "flow: flow wait needs --note saying what you are waiting for\n"]);
  const waited = await flow(["wait", "--note", "review running"], env);
  assert.deepEqual([waited.code, waited.stdout], [0, "waiting: review running\n"]);
  const shown = (await flow(["show"], env)).stdout;
  assert.match(shown, /^waiting since .*: review running$/m);
  assert.match(shown, /`flow wait --note …`/);
  assert.match((await flow(["ls"], { FLOWD_URL: s.base })).stdout, /b \(active, waiting: review running\)/);
  await s.close();
});

test("flow ls --status passes the status to flowd: its filter, its limit, its refusal", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const env = { FLOWD_URL: s.base };
  await flow(["start", "p"], env);
  await flow(["start", "p"], env); // p#1 running, p#2 queued
  await settle(s.f);
  const queued = await flow(["ls", "--status", "queued"], env);
  assert.equal(queued.code, 0);
  assert.match(queued.stdout, /^p#2 {2}it\.1 {2}queued /m);
  assert.doesNotMatch(queued.stdout, /p#1/);
  assert.deepEqual(await flow(["ls", "--status", "done"], env).then((r) => [r.code, r.stdout]), [1, "no runs\n"]);
  assert.equal((await flow(["ls", "--status", "queued", "--process", "other"], env)).code, 1);
  const bad = await flow(["ls", "--status", "bogus"], env);
  assert.deepEqual([bad.code, bad.stderr], [1, 'flow: unknown run status "bogus": use queued, running, paused, needs-human, done or stopped\n']);
  await s.close();
});

test("flow ls --process and --where find runs by a variable; no match exits 1", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO, ...proc("  - {id: w, wait_for: signal.go}\n", "", "q") });
  const env = { FLOWD_URL: s.base };
  await flow(["start", "p"], env);
  await flow(["start", "q"], env);
  await settle(s.f);
  await flow(["set", "pr=https://github.com/o/r/pull/7", "--run", "p#1"], env);
  await flow(["set", "pr=https://github.com/o/r/pull/7", "--run", "q#1"], env);
  const hit = await flow(["ls", "--all", "--process", "p", "--where", "pr=https://github.com/o/r/pull/7"], env);
  assert.equal(hit.code, 0);
  assert.match(hit.stdout, /^p#1 /);
  assert.doesNotMatch(hit.stdout, /q#1/);
  const miss = await flow(["ls", "--all", "--where", "pr=https://github.com/o/r/pull/8"], env);
  assert.deepEqual([miss.code, miss.stdout], [1, "no runs\n"]);
  assert.equal((await flow(["ls", "--all", "--process", "nope"], env)).code, 1);
  await s.close();
});

test("after its flow failed stopped the run, the agent finishes the step once the user steered it", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  await s.call("POST", "/api/runs", { process: "p" });
  await settle(s.f);
  const env = { FLOWD_URL: s.base, AGTERM_SESSION_ID: "S1" };
  assert.equal((await flow(["failed", "--note", "red"], env)).code, 0);
  assert.equal(s.f.store.getRun("p#1")!.status, "needs-human");
  assert.equal((await flow(["done", "--note", "fixed the way the user asked: green"], env)).code, 0);
  await settle(s.f);
  const run = s.f.store.getRun("p#1")!;
  assert.deepEqual([run.status, run.current], ["running", "c"]);
  await s.close();
});

test("flow start --var seeds the run's vars before its first step renders", async () => {
  const s = await serve({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n", "", "q") });
  const env = { FLOWD_URL: s.base };
  const started = await flow(["start", "q", "--var", "title=Fix the login timeout", "--var", "query=a=b c"], env);
  assert.deepEqual([started.code, started.stdout], [0, "q#1\n"]);
  await settle(s.f);
  assert.deepEqual(s.f.store.getRun("q#1")!.vars, { title: "Fix the login timeout", query: "a=b c" });
  const bad = await flow(["start", "q", "--var", "novalue"], env);
  assert.deepEqual([bad.code, bad.stderr], [1, "flow: expected key=value, got novalue\n"]);
  await s.close();
});

test("flow start over max_runs prints the run and its place in line", async () => {
  const s = await serve({ ...STEP_FILES, ...proc("  - {id: w, wait_for: signal.go}\n", "", "q") });
  const env = { FLOWD_URL: s.base };
  assert.equal((await flow(["start", "q"], env)).stdout, "q#1\n");
  const queued = await flow(["start", "q"], env);
  assert.deepEqual([queued.code, queued.stdout], [0, "q#2 queued: 1st in line, 1 of 1 runs open\n"]);
  assert.match((await flow(["ls"], env)).stdout, /^q#2 {2}it\.1 {2}queued {2}1st in line$/m);
  await s.close();
});

test("claude-hook: turn events go out only from a flows session, with Claude's session id; compacted from either", async (t) => {
  const bodies: unknown[] = [];
  const srv = httpServer((req, res) => {
    let b = "";
    req.on("data", (c) => { b += c; });
    req.on("end", () => { bodies.push({ path: req.url, ...JSON.parse(b) }); res.end("{}"); });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  t.after(() => { srv.closeAllConnections(); srv.close(); }); // a failed assert must not leave it listening
  const FLOWD_URL = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const quiet = (r: { code: number; stdout: string; stderr: string }) => assert.deepEqual([r.code, r.stdout, r.stderr], [0, "", ""]);
  quiet(await flow(["claude-hook", "completed"], { FLOWD_URL, AGTERM_SESSION_ID: "S1" }, '{"session_id":"c0"}'));
  assert.deepEqual(bodies, []);
  quiet(await flow(["claude-hook", "start"], { FLOWD_URL, AGTERM_SESSION_ID: "S1", FLOW_SESSION: "zmx:flows-z-1-pm" }, '{"session_id":"c1","source":"clear"}'));
  quiet(await flow(["claude-hook", "active"], { FLOWD_URL, FLOW_SESSION: "zmx:flows-z-1-pm" }, "not json"));
  quiet(await flow(["claude-hook", "compacted"], { FLOWD_URL, AGTERM_SESSION_ID: "S1", FLOW_SESSION: "zmx:flows-z-1-pm" }));
  quiet(await flow(["claude-hook", "compacted"], { FLOWD_URL, AGTERM_SESSION_ID: "S1" }));
  assert.deepEqual(bodies, [
    { path: "/claude", event: "start", session: "zmx:flows-z-1-pm", claude: "c1", source: "clear" },
    { path: "/claude", event: "active", session: "zmx:flows-z-1-pm" },
    { path: "/claude", event: "compacted", session: "zmx:flows-z-1-pm" },
    { path: "/claude", event: "compacted", session: "S1" },
  ]);
});

test("FLOW_SESSION names the session over AGTERM_SESSION_ID (a zmx session inside an agterm pane)", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  await s.call("POST", "/api/runs", { process: "p" });
  await settle(s.f);
  const shown = await flow(["show"], { FLOWD_URL: s.base, FLOW_SESSION: "S1", AGTERM_SESSION_ID: "S-pane" });
  assert.equal(shown.code, 0, shown.stderr);
  assert.match(shown.stdout, /Do B for p#1/);
  await s.close();
});

test("in a split pane flow is that pane's session, and agterm's hook carries the pane", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  await s.call("POST", "/api/runs", { process: "p", bind: { pm: "S1:right" } });
  await settle(s.f);
  const shown = await flow(["show"], { FLOWD_URL: s.base, AGTERM_SESSION_ID: "S1", AGTERM_PANE: "right" });
  assert.match(shown.stdout, /^flow · p#1 · iteration 1 · step b/m);
  const hooked = await flow(["agterm-hook"], { FLOWD_URL: s.base, AGT_EVENT_KIND: "status", AGT_EVENT_STATUS: "active", AGT_SESSION_ID: "S1" },
    JSON.stringify({ kind: "status", session: "S1", payload: { status: "active", pane: "right" } }));
  assert.equal(hooked.code, 0);
  await settle(s.f);
  assert.equal(s.f.store.sessionStatus("S1:right"), "active");
  await s.close();
});

test("flow start --inner nests the chain; flow skip skips the current step of this session's run or a named one", async () => {
  const s = await serve({ ...STEP_FILES, ...proc("  - {inner: true, role: pm}\n  - {step: c, role: pm}\n", "max_runs: 3\n", "outer"), ...proc("  - {step: b, role: pm}\n", "", "leaf") });
  const env = { FLOWD_URL: s.base };
  assert.equal((await flow(["start", "outer", "--bind", "pm=S1", "--inner", "none"], env)).stdout, "outer#1\n");
  await settle(s.f);
  assert.equal(s.f.store.getRun("outer#1")!.entries.inner.status, "skipped");
  assert.equal((await flow(["start", "outer", "--bind", "pm=S2", "--inner", "leaf"], env)).stdout, "outer#2\n");
  await settle(s.f);
  assert.match((await flow(["ls"], env)).stdout, /^leaf#1 .* ↳ outer#2$/m);
  const noNote = await flow(["skip"], { ...env, AGTERM_SESSION_ID: "S2" });
  assert.deepEqual([noNote.code, noNote.stderr], [1, "flow: flow skip needs --note saying why\n"]);
  assert.equal((await flow(["skip", "--note", "not needed"], { ...env, AGTERM_SESSION_ID: "S2" })).stdout, "skipped\n");
  assert.equal(s.f.store.getRun("leaf#1")!.entries.b.status, "skipped");
  assert.equal((await flow(["skip", "outer#1", "--note", "not needed"], env)).stdout, "skipped\n");
  assert.equal(s.f.store.getRun("outer#1")!.entries.c.status, "skipped");
  await s.close();
});

test("flow say sends the text and the file's absolute path for this session's run", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO, ...CHAT_ON });
  resetChat();
  await s.call("POST", "/api/runs", { process: "p" });
  await settle(s.f);
  const env = { FLOWD_URL: s.base, AGTERM_SESSION_ID: "S1" };
  const r = await flow(["say", "plan ready", "--file", "test/cli.test.ts"], env);
  assert.deepEqual([r.code, r.stdout], [0, "sent\n"]);
  assert.deepEqual(chatLog(), ["open p#1 ", `post T1 plan ready +${join(process.cwd(), "test/cli.test.ts")}`]);
  const linked = await flow(["say", "the plan", "--link", "https://a.example/1", "--link", "https://a.example/2"], env);
  assert.deepEqual([linked.code, chatLog().at(-1)], [0, "post T1 the plan\nhttps://a.example/1\nhttps://a.example/2"]);
  const notLink = await flow(["say", "x", "--link", "a.example/1"], env);
  assert.deepEqual([notLink.code, notLink.stderr], [1, "flow: a.example/1: a link starts with https:// or http://\n"]);
  const bad = await flow(["say"], env);
  assert.equal(bad.code, 1);
  await s.close();
});

test("flow wait --human sends links and the file's absolute path with the question; without --human they are refused", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO, ...CHAT_ON });
  resetChat();
  await s.call("POST", "/api/runs", { process: "p" });
  await settle(s.f);
  const env = { FLOWD_URL: s.base, AGTERM_SESSION_ID: "S1" };
  const bad = await flow(["wait", "--note", "x", "--link", "https://a.example/1"], env);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /--human/);
  const r = await flow(["wait", "--human", "--note", "the plan?", "--link", "https://a.example/1", "--file", "test/cli.test.ts"], env);
  assert.deepEqual([r.code, r.stdout], [0, "waiting: the plan?\n"]);
  await settle(s.f);
  assert.equal(chatLog().at(-1), `post T1 p#1 waits for you: the plan?\nhttps://a.example/1 +${join(process.cwd(), "test/cli.test.ts")}`);
  await s.close();
});

test("flow publish prints the report's link; POST /api/publish needs a file", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO }, { reports: { dir: join(mkdtempSync(join(tmpdir(), "flows-r-")), "reports"), url: "https://r.example.net" } });
  const env = { FLOWD_URL: s.base, AGTERM_SESSION_ID: "" };
  const r = await flow(["publish", "test/cli.test.ts"], env);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^https:\/\/r\.example\.net\/r\/[0-9a-f]{32}\/cli\.test\.ts\n$/);
  assert.equal((await s.call("POST", "/api/publish", {})).status, 400);
  const missing = await s.call("POST", "/api/publish", { file: "/nope.html" });
  assert.deepEqual([missing.status, missing.body], [409, { error: "no file /nope.html" }]);
  await s.close();
});

test("flow start on a busy agent before its inner says the process will run inside it later", async () => {
  const s = await serve({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n  - {inner: true, role: pm}\n", "", "outer"), ...proc("  - {step: c, role: pm}\n", "", "leaf") });
  s.agterm.addSession("S1");
  await s.call("POST", "/api/runs", { process: "outer", bind: { pm: "S1" } });
  await settle(s.f);
  const r = await flow(["start", "leaf", "--bind", "pm=S1"], { FLOWD_URL: s.base, AGTERM_SESSION_ID: "S1" });
  assert.deepEqual([r.code, r.stdout], [0, "leaf will run inside outer#1 when it reaches inner\n"]);
  await s.close();
});

test("flow reopen puts an ended run back at an entry through the API; a refusal comes back", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const env = { FLOWD_URL: s.base };
  await s.call("POST", "/api/runs", { process: "p" });
  await settle(s.f);
  await s.call("POST", "/api/runs/p%231/stop", {});
  await settle(s.f);
  const usage = await flow(["reopen", "p#1"], env);
  assert.deepEqual([usage.code, usage.stderr], [1, "flow: usage: flow reopen RUN --at ENTRY [--note T]\n"]);
  assert.equal((await flow(["reopen", "p#1", "--at", "c", "--note", "again"], env)).stdout, "p#1 reopened at c\n");
  await settle(s.f);
  assert.deepEqual([s.f.store.getRun("p#1")!.status, s.f.store.getRun("p#1")!.current], ["running", "c"]);
  const again = await flow(["reopen", "p#1", "--at", "c"], env);
  assert.equal(again.code, 1);
  assert.match(again.stderr, /p#1 is running, not ended: move it with goto/);
  await s.close();
});

test("flow ask prints the question page's link and says when the messenger could not take it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "flows-ask-"));
  const s = await serve({ ...STEP_FILES, ...TWO }, { reports: { dir: join(dir, "reports"), url: "https://reports.example.net" } });
  await s.call("POST", "/api/runs", { process: "p" });
  await settle(s.f);
  writeFileSync(join(dir, "q.html"), '<input type="radio" name="choice" value="a">');
  const env = { FLOWD_URL: s.base, AGTERM_SESSION_ID: "S1" };
  const usage = await flow(["ask", join(dir, "q.html")], env);
  const USAGE = 'flow: usage: flow ask FILE --note "the question, in a line"   (or: flow ask --link URL --note "…" for a page you made)\n';
  assert.deepEqual([usage.code, usage.stderr], [1, USAGE]);
  const both = await flow(["ask", join(dir, "q.html"), "--link", "https://a.example/1", "--note", "x"], env);
  assert.deepEqual([both.code, both.stderr], [1, USAGE]);
  // the listener serves only its own pages: a link needs a pages plugin
  const linked = await flow(["ask", "--link", "https://a.example/1", "--note", "x"], env);
  assert.equal(linked.code, 1);
  assert.match(linked.stderr, /a page of your own needs a pages adapter/);
  const r = await flow(["ask", join(dir, "q.html"), "--note", "Pick one"], env);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^https:\/\/reports\.example\.net\/r\/[0-9a-f]{32}\/ask\.html\n$/);
  assert.match(r.stderr, /the link was not posted to the messenger: no chat is set up/);
  assert.equal(s.f.store.getRun("p#1")!.entries.b.wait?.human, true);
  await s.close();
});

test("flow review sends the file or the diff and prints the review's id", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  await s.call("POST", "/api/runs", { process: "p" });
  await settle(s.f);
  const env = { FLOWD_URL: s.base, AGTERM_SESSION_ID: "S1" };
  for (const args of [["review", "a.md"], ["review", "--note", "x"], ["review", "a", "b", "--note", "x"], ["review", "--diff", "a", "b", "c", "--note", "x"]]) {
    const r = await flow(args, env);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /usage: flow review FILE --note/);
  }
  assert.match((await flow(["review", "--diff", "-x", "--note", "x"], env)).stderr, /-x is not a revision/);
  assert.match((await flow(["done", "--", "x"], env)).stderr, /unknown option --/);
  const r = await flow(["review", "--diff", "main", "--note", "Look", "--", "src", "--odd"], env);
  assert.deepEqual([r.code, r.stdout], [0, "R1\n"], r.stderr);
  const sent = JSON.parse(s.agterm.calls.at(-1)!.replace(/^review S1 /, ""));
  assert.deepEqual([sent.title, sent.diff.revs, sent.diff.paths], ["Look", ["main"], ["src", "--odd"]]);
  assert.equal(s.f.store.getRun("p#1")!.entries.b.wait?.human, true);
  await s.close();
});

/** An agterm with the router's session S1 in a workspace. */
const sidebarCtl = (router: object = {}) => sidebarProgram({ spaces: [{ name: "", sessions: [] }, { name: "p", sessions: [{ id: "S1", name: "r", ...router }] }] });

test("flow sidebar makes flowd's row in the agterm that called it, and says when the router is left in sight", async () => {
  const router = { "processes/router.yaml": "description: d\ncwd: /tmp\ninbox: true\nroles: {router: {spawn: claude}}\nsteps: [{step: b, role: router}]\n" };
  const s = await serve({ ...STEP_FILES, ...router });
  const ctl = sidebarCtl();
  const env = { FLOWD_URL: s.base, FLOWS_AGTERMCTL: ctl.bin, AGT_SOCKET: "", AGTERM_SOCKET: "/own" };
  const none = await flow(["sidebar"], env);
  assert.deepEqual([none.code, none.stderr], [1, "flow: there is no router yet: it starts with the first message on the home screen; then run flow sidebar\n"]);
  assert.deepEqual(ctl.all(), []);
  await s.call("POST", "/api/inbox", { text: "hello" });
  await settle(s.f);
  // flowd does not see the row in its own agterm: another one
  const other = await flow(["sidebar"], env);
  assert.deepEqual([other.code, other.stderr], [1, "flow: flowd sees no session NEW in its agterm\n"]);
  assert.deepEqual([ctl.session("NEW"), s.f.sidebar().row], [undefined, null]);
  s.agterm.addSession("NEW");
  const r = await flow(["sidebar"], env);
  assert.deepEqual([r.code, r.stdout, r.stderr], [0, "flows is the first row in agterm\n", ""]);
  assert.equal(s.f.sidebar().row, "NEW");
  assert.ok(ctl.acts().includes(`session overlay open --url ${s.base}/ --pane left --js --persistent --chromeless --file-drops --target NEW`));
  assert.ok(ctl.all().every((a) => a.slice(-2).join() === "--socket,/own"));
  // a hook's own agterm comes before the one its environment was started from
  ctl.forget();
  await flow(["sidebar"], { ...env, AGT_SOCKET: "/hook" });
  assert.ok(ctl.all().length > 0 && ctl.all().every((a) => a.slice(-2).join() === "--socket,/hook"));
  assert.deepEqual(ctl.acts(), []);
  const asking = sidebarCtl({ status: "blocked" });
  const left = await flow(["sidebar"], { ...env, FLOWS_AGTERMCTL: asking.bin });
  assert.deepEqual([left.code, left.stdout], [0, "flows is the first row in agterm\nthe router waits for your answer in its terminal, so it stays in the sidebar: answer it, then run flow sidebar again\n"]);
  await s.close();
});

test("flow sidebar waits for flowd to come up, and touches nothing when it does not", async () => {
  const ctl = sidebarCtl();
  const late = httpServer((_q, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ row: null, router: { session: "S1", name: "r" } })); });
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const port = (probe.address() as AddressInfo).port;
  await new Promise((r) => probe.close(r));
  const env = { FLOWD_URL: `http://127.0.0.1:${port}`, FLOWS_AGTERMCTL: ctl.bin, AGT_SOCKET: "", AGTERM_SOCKET: "" };
  const down = await flow(["sidebar"], { ...env, FLOWD_WAIT_MS: "1" });
  assert.equal(down.code, 1);
  assert.match(down.stderr, /^flow: flowd is not running/);
  assert.deepEqual(ctl.all(), []);
  const waiting = flow(["sidebar"], { ...env, FLOWD_WAIT_MS: "10000" });
  await new Promise((r) => setTimeout(r, 400));
  await new Promise<void>((r) => late.listen(port, "127.0.0.1", r));
  assert.equal((await waiting).code, 0);
  assert.ok(ctl.all().every((a) => !a.includes("--socket")));
  late.closeAllConnections();
  await new Promise((r) => late.close(r));
});
