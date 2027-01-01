import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { writeFileSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { LOGIN_ON, STEP_FILES, proc, settle, resetSubs } from "./daemon-helpers.ts";
import { createHash } from "node:crypto";
import { serve } from "./http-helpers.ts";

const TWO = proc("  - {step: b, role: pm}\n  - {step: c, role: pm}\n");

test("runs: start, list, detail by an encoded id, overrides, refusals", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  assert.deepEqual((await s.call("POST", "/api/runs", { process: "p" })).body, { run: "p#1" });
  const list = await s.call("GET", "/api/runs");
  assert.deepEqual(list.body.map((r: any) => [r.id, r.current, r.needsYou]), [["p#1", "b", false]]);
  const detail = await s.call("GET", "/api/runs/p%231");
  assert.equal(detail.status, 200);
  assert.deepEqual(detail.body.plan.map((e: any) => e.id), ["b", "c"]);
  assert.ok(Array.isArray(detail.body.events));
  assert.equal((await s.call("GET", "/api/runs/nope")).status, 404);
  assert.equal((await s.call("POST", "/api/runs/p%231/pause")).status, 200);
  const again = await s.call("POST", "/api/runs/p%231/pause");
  assert.equal(again.status, 409);
  assert.match(again.body.error, /only a running run can be paused/);
  await s.call("POST", "/api/runs/p%231/resume");
  const restore = await s.call("POST", "/api/runs/p%231/roles/nope/restore");
  assert.deepEqual([restore.status, restore.body.error], [409, "no role nope in p"]);
  const ping = await s.call("POST", "/api/runs/p%231/ping");
  assert.deepEqual([ping.status, ping.body.error], [409, "p#1 is not waiting for anyone: step b is active"]);
  const skip = await s.call("POST", "/api/runs/p%231/entries/b/skip", {});
  assert.deepEqual([skip.status, skip.body.error], [409, "a skip needs a reason"]);
  assert.equal((await s.call("POST", "/api/runs/p%231/entries/b/done", { note: "by hand" })).status, 200);
  assert.equal((await s.call("GET", "/api/runs/p%231")).body.current, "c");
  const queued = await s.call("POST", "/api/runs", { process: "p" });
  assert.deepEqual([queued.status, queued.body], [200, { run: "p#2", queued: { position: 1, open: 1, max: 1 } }]);
  assert.equal((await s.call("POST", "/api/runs", { process: "nope" })).status, 409);
  await s.close();
});

test("runs by status: one server-side filter; no status is the old list; a bad status is a 400", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  for (let i = 0; i < 3; i++) await s.call("POST", "/api/runs", { process: "p" }); // p#1 running, p#2 and p#3 queued
  await settle(s.f);
  assert.equal((await s.call("POST", "/api/runs/p%233/stop")).status, 200);
  const ids = async (q: string) => { const r = await s.call("GET", `/api/runs${q}`); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.map((x: any) => `${x.id} ${x.status}`); };
  assert.deepEqual(await ids("?status=queued"), ["p#2 queued"]);
  assert.deepEqual(await ids("?status=queued,running"), ["p#1 running", "p#2 queued"]);
  assert.deepEqual(await ids("?status=queued&all=1"), ["p#2 queued"], "all is ignored with a status");
  assert.deepEqual(await ids("?status=stopped"), ["p#3 stopped"]);
  assert.deepEqual(await ids("?status=queued,,"), ["p#2 queued"]);
  assert.deepEqual(await ids("?status="), await ids(""));
  assert.deepEqual(await ids("?status=&all=1"), await ids("?all=1"));
  assert.deepEqual(await ids(""), ["p#1 running", "p#2 queued"]);
  assert.deepEqual(await ids("?all=1"), ["p#1 running", "p#2 queued", "p#3 stopped"]);
  const bad = await s.call("GET", "/api/runs?status=queued,bogus");
  assert.deepEqual([bad.status, bad.body], [400, { error: 'unknown run status "bogus": use queued, running, paused, needs-human, done or stopped' }]);
  await s.close();
});

test("runs by status: a finished status sees the ?all=1 list, one limit of 200 with the open runs first", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  await s.call("POST", "/api/runs", { process: "p" });
  await s.call("POST", "/api/runs", { process: "p" }); // p#1 running, p#2 queued
  await settle(s.f);
  const open = s.f.store.getRun("p#1")!;
  for (let n = 3; n <= 207; n++) s.f.store.createRun({ ...open, id: `p#${n}`, status: "done" }, n, 1_000 + n); // 205 finished, p#207 newest
  const all = (await s.call("GET", "/api/runs?all=1")).body;
  assert.equal(all.length, 200);
  assert.deepEqual(all.slice(0, 2).map((r: any) => r.status).sort(), ["queued", "running"]);
  const done = (await s.call("GET", "/api/runs?status=done")).body.map((r: any) => r.id);
  assert.equal(done.length, 198, "the 200 minus the open runs");
  assert.equal(done[0], "p#207");
  assert.equal(done.at(-1), "p#10");
  assert.ok(!done.includes("p#9"), "the oldest finished runs are past the limit");
  assert.deepEqual((await s.call("GET", "/api/runs?status=queued")).body.map((r: any) => r.id), ["p#2"]);
  await s.close();
});

test("agents: show and report by session; vars by session", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  await s.call("POST", "/api/runs", { process: "p" });
  await settle(s.f);
  const shown = await s.call("GET", "/api/show?session=S1");
  assert.match(shown.body.text, /Do B for p#1/);
  assert.equal((await s.call("GET", "/api/show?session=S9")).status, 409);
  const bad = await s.call("POST", "/api/report", { session: "S1", outcome: "failed" });
  assert.deepEqual([bad.status, bad.body.error], [409, "a failure needs --note"]);
  assert.equal((await s.call("POST", "/api/vars", { session: "S1", vars: { pr: "https://x/pull/1" } })).status, 200);
  assert.deepEqual(s.f.store.getRun("p#1")!.vars, { pr: "https://x/pull/1" });
  assert.equal((await s.call("POST", "/api/vars", { session: "S9", vars: {} })).status, 409);
  assert.equal((await s.call("POST", "/api/report", { session: "S1", outcome: "done" })).status, 200);
  assert.equal(s.f.store.getRun("p#1")!.current, "c");
  assert.equal((await s.call("GET", "/api/runs/p%231/entries/c/prompt")).body.text.includes("Do C"), true);
  await s.close();
});

test("definitions: list, create, stale writes, invalid writes, delete", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const list = await s.call("GET", "/api/processes");
  assert.deepEqual(list.body.map((p: any) => [p.name, p.valid]), [["p", true]]);
  const obj = { description: "new one", cwd: "/tmp", roles: { pm: { spawn: "claude" } }, steps: [{ step: "b", role: "pm" }] };
  const created = await s.call("PUT", "/api/processes/fresh", { object: obj, mtime: null });
  assert.equal(created.status, 200);
  assert.equal((await s.call("PUT", "/api/processes/fresh", { object: obj, mtime: null })).status, 409);
  const invalid = await s.call("PUT", "/api/processes/fresh", { object: { cwd: "/tmp" }, mtime: created.body.mtime });
  assert.equal(invalid.status, 422);
  assert.ok(invalid.body.errors.includes("description is required"));
  const got = await s.call("GET", "/api/processes/fresh");
  assert.equal(got.body.object.description, "new one");
  assert.ok(s.f.defs.processes.fresh, "saving reloads the definitions");
  assert.equal((await s.call("DELETE", `/api/processes/fresh?mtime=${got.body.mtime + 1}`)).status, 409);
  assert.equal((await s.call("DELETE", `/api/processes/fresh?mtime=${got.body.mtime}`)).status, 200);
  assert.equal((await s.call("GET", "/api/processes/fresh")).status, 404);

  assert.equal((await s.call("PUT", "/api/steps/d", { summary: "Dee", body: "Do D", mtime: null })).status, 200);
  const step = await s.call("GET", "/api/steps/d");
  assert.deepEqual([step.body.summary, step.body.body, step.body.skills], ["Dee", "Do D", []]);
  // the editor keeps a step's skills
  assert.equal((await s.call("PUT", "/api/steps/e", { summary: "E", body: "Do E", skills: ["deliver", "bos:agterm-ask"], mtime: null })).status, 200);
  const e = await s.call("GET", "/api/steps/e");
  assert.deepEqual(e.body.skills, ["deliver", "bos:agterm-ask"]);
  assert.match(e.body.text, /^---\nsummary: "E"\nskills: \["deliver", "bos:agterm-ask"\]\n---\n/);
  const steps = await s.call("GET", "/api/steps");
  assert.deepEqual(steps.body.find((x: any) => x.id === "b").usedBy, ["p"]);
  assert.equal((await s.call("PUT", "/api/steps/d", { mtime: step.body.mtime })).status, 400);
  await s.call("POST", "/api/runs", { process: "p" });
  assert.deepEqual((await s.call("POST", "/api/steps/d/preview", { body: "x {{run.id}}", run: "p#1" })).body, { text: "x p#1" });
  assert.equal((await s.call("POST", "/api/steps/d/preview", { body: "{{vars.q}}" })).status, 409);
  await s.close();
});

test("hooks answer at once and land as events", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  assert.deepEqual((await s.call("POST", "/agterm", { kind: "status", status: "active", session: "S7" })).body, {});
  assert.deepEqual((await s.call("POST", "/agterm", { kind: "status", status: "active" })).body, {});
  assert.deepEqual((await s.call("POST", "/claude", { event: "compacted", session: "S7" })).body, {});
  await s.f.idle();
  assert.equal(s.f.store.sessionStatus("S7"), "active");
  await s.call("POST", "/agterm", { kind: "session.closed", session: "S7" });
  await s.f.idle();
  assert.equal(s.f.store.sessionStatus("S7"), "closed");
  await s.close();
});

test("sessions, focus, plugins, events", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  s.agterm.addSession("S5");
  assert.deepEqual((await s.call("GET", "/api/sessions")).body.map((x: any) => x.id), ["S5"]);
  await s.call("POST", "/api/sessions/S5/focus");
  assert.ok(s.agterm.calls.includes("focus S5"));
  const plugins = (await s.call("GET", "/api/plugins")).body;
  assert.ok(plugins.core.includes("flow.run.done"));
  assert.deepEqual(plugins.plugins.map((p: any) => p.name), ["test"]);
  assert.equal((await s.call("POST", "/api/events", { data: {} })).status, 400);
  assert.equal((await s.call("POST", "/api/events", { type: "signal.x", data: { a: 1 } })).status, 200);
  await s.close();
});

test("the switch: read it, turn it off and on, refuse anything but a boolean", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  assert.deepEqual((await s.call("GET", "/api/switch")).body, { off: null });
  assert.equal((await s.call("POST", "/api/switch", { on: "no" })).status, 400);
  const off = (await s.call("POST", "/api/switch", { on: false })).body.off;
  assert.equal(typeof off, "number");
  assert.deepEqual((await s.call("GET", "/api/switch")).body, { off });
  assert.deepEqual((await s.call("POST", "/api/switch", { on: true })).body, { off: null });
  await s.close();
});

test("a path segment with a broken % escape is a 400 naming the bad address, not a 500", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  await s.call("POST", "/api/runs", { process: "p" });
  assert.equal((await s.call("GET", "/api/runs/p%231")).status, 200); // a valid escape still decodes
  for (const [method, path] of [["GET", "/api/runs/%E0"], ["POST", "/api/runs/p%231/entries/%ZZ/done"]] as const) {
    const r = await s.call(method, path, method === "POST" ? {} : undefined);
    assert.deepEqual([r.status, r.body], [400, { error: `malformed address: ${path} has a % escape that does not decode; encode the id with encodeURIComponent` }]);
  }
  assert.equal((await s.call("GET", "/api/runs/nope")).status, 404); // other errors as before
  await s.close();
});

test("static files, unknown routes, bad JSON", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const index = await s.call("GET", "/");
  assert.equal(index.status, 200);
  assert.match(index.type, /text\/html/);
  assert.match((await s.call("GET", "/app.js")).type, /javascript/);
  assert.equal((await s.call("GET", "/../package.json")).status, 404);
  assert.equal((await s.call("GET", "/%2e%2e/package.json")).status, 404);
  assert.equal((await s.call("GET", "/api/nope")).status, 404);
  assert.equal((await s.call("POST", "/api/runs", "{not json")).status, 400);
  await s.close();
});

test("the SSE stream announces run changes", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const ac = new AbortController();
  const res = await fetch(`${s.base}/api/stream`, { signal: ac.signal });
  const reader = res.body!.getReader();
  await s.call("POST", "/api/runs", { process: "p" });
  let text = "";
  while (!text.includes("data: runs")) text += new TextDecoder().decode((await reader.read()).value);
  ac.abort();
  await s.close();
});

function rawRequest(base: string, path: string, headers: Record<string, string>, body = ""): Promise<number> {
  const u = new URL(base);
  return new Promise((resolve, reject) => {
    const req = request({ host: u.hostname, port: u.port, path, method: "POST", headers }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on("error", reject);
    req.end(body);
  });
}

// A page in the user's browser can POST text/plain to localhost without a preflight, and a
// DNS-rebinding page reaches flowd under its own Host name; neither may drive flowd.
test("cross-site and rebinding requests are refused", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const start = JSON.stringify({ process: "p" });
  assert.equal(await rawRequest(s.base, "/api/runs", { "content-type": "text/plain" }, start), 415);
  assert.equal(await rawRequest(s.base, "/api/runs", { "content-type": "application/json", host: "evil.example:7420" }, start), 403);
  assert.equal(await rawRequest(s.base, "/api/runs", { "content-type": "application/json", origin: "http://evil.example" }, start), 403);
  assert.deepEqual((await s.call("GET", "/api/runs")).body, []);
  assert.equal(await rawRequest(s.base, "/api/runs", { "content-type": "application/json", origin: s.base }, start), 200);
  await s.close();
});

test("on the LAN an IP-literal Host is flowd's own; a name still is not", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO }, {}, { lan: true });
  const ip = { "content-type": "application/json", host: "192.168.1.20:7420" };
  const start = JSON.stringify({ process: "p" });
  assert.equal(await rawRequest(s.base, "/api/runs", ip, start), 200);
  assert.equal(await rawRequest(s.base, "/api/runs", { ...ip, origin: "http://192.168.1.20:7420" }, start), 200); // past the guard: queued
  assert.equal(await rawRequest(s.base, "/api/runs", { ...ip, origin: "http://evil.example" }, start), 403);
  assert.equal(await rawRequest(s.base, "/api/runs", { ...ip, host: "evil.example:7420" }, start), 403);
  await s.close();
  const local = await serve({ ...STEP_FILES, ...TWO });
  assert.equal(await rawRequest(local.base, "/api/runs", ip, start), 403);
  await local.close();
});

test("with a public URL, its Host and Origin are flowd's own too; a neighbour's are not", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO, ...LOGIN_ON }, {}, { publicUrl: "https://flows.example.net" });
  const token = String((await hit(s.base, "GET", "/auth/fakelogin?ok=1&id=5", { host: "flows.example.net" })).headers["set-cookie"]).split(";")[0];
  const pub = { "content-type": "application/json", host: "flows.example.net", cookie: token };
  const start = JSON.stringify({ process: "p" });
  assert.equal(await rawRequest(s.base, "/api/runs", pub, start), 200);
  assert.equal(await rawRequest(s.base, "/api/runs", { ...pub, origin: "https://flows.example.net" }, start), 200);
  assert.equal(await rawRequest(s.base, "/api/runs", { ...pub, origin: "http://flows.example.net" }, start), 403);
  assert.equal(await rawRequest(s.base, "/api/runs", { ...pub, origin: "https://reports.example.net" }, start), 403);
  assert.equal(await rawRequest(s.base, "/api/runs", { ...pub, host: "reports.example.net" }, start), 403);
  assert.equal((await s.call("GET", "/api/runs")).status, 200); // local clients as before
  await s.close();
});

/** A request with any headers, redirects not followed. */
function hit(base: string, method: string, path: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, any>; body: string }> {
  const u = new URL(base);
  return new Promise((resolve, reject) => {
    const req = request({ host: u.hostname, port: u.port, path, method, headers }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d)).on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("through the public name, a session from the login provider is needed; locally nothing changes", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO, ...LOGIN_ON }, {}, { publicUrl: "https://flows.example.net" });
  const pub = { host: "flows.example.net" };
  assert.equal((await hit(s.base, "GET", "/api/runs", pub)).status, 401);
  assert.equal((await hit(s.base, "GET", "/api/stream", pub)).status, 401);
  const root = await hit(s.base, "GET", "/", pub);
  assert.deepEqual([root.status, root.headers.location], [302, "/login"]);
  const page = await hit(s.base, "GET", "/login", pub);
  assert.equal(page.status, 200);
  assert.match(page.body, /<a href="\/auth\/fakelogin\?ok=1&id=5">log in<\/a> back to https:\/\/flows\.example\.net\/auth\/fakelogin/);

  const bad = await hit(s.base, "GET", "/auth/fakelogin?ok=0", pub);
  assert.equal(bad.status, 403);
  assert.match(bad.body, /bad signature/);
  assert.equal(bad.headers["set-cookie"], undefined);
  assert.equal((await hit(s.base, "GET", "/auth/other?ok=1&id=5", pub)).status, 404);

  const ok = await hit(s.base, "GET", "/auth/fakelogin?ok=1&id=5", pub);
  assert.deepEqual([ok.status, ok.headers.location], [302, "/"]);
  const cookie = String(ok.headers["set-cookie"]);
  assert.match(cookie, /^flows_session=[A-Za-z0-9_-]{43}; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=2592000$/);
  const token = cookie.split(";")[0].split("=")[1];
  const withCookie = { ...pub, cookie: `other=1; flows_session=${token}` };
  assert.equal((await hit(s.base, "GET", "/api/runs", withCookie)).status, 200);
  assert.equal((await hit(s.base, "GET", "/", withCookie)).status, 200);
  assert.equal(s.f.store.login(createHash("sha256").update(token).digest("hex"))?.name, "Ann");
  assert.equal((await hit(s.base, "GET", "/api/runs", { ...pub, cookie: "flows_session=nope" })).status, 401);

  const out = await hit(s.base, "POST", "/logout", withCookie);
  assert.equal(out.status, 200);
  assert.match(String(out.headers["set-cookie"]), /^flows_session=; .*Max-Age=0/);
  assert.equal((await hit(s.base, "GET", "/api/runs", withCookie)).status, 401);

  assert.equal((await s.call("GET", "/api/runs")).status, 200); // local: no login
  await s.close();
});

test("a request from the reverse proxy's address needs a session whatever its Host (a proxy that rewrites Host)", async () => {
  // the test's requests come from 127.0.0.1: here that is the proxy
  const s = await serve({ ...STEP_FILES, ...TWO, ...LOGIN_ON }, {}, { lan: true, publicUrl: "https://flows.example.net", publicFrom: ["127.0.0.1"] });
  const proxied = { host: "192.168.1.128" };
  assert.equal((await hit(s.base, "GET", "/api/runs", proxied)).status, 401);
  assert.equal((await hit(s.base, "GET", "/api/runs", { host: "127.0.0.1" })).status, 401);
  const page = await hit(s.base, "GET", "/login", proxied);
  assert.match(page.body, /back to https:\/\/flows\.example\.net\/auth\/fakelogin/);
  const ok = await hit(s.base, "GET", "/auth/fakelogin?ok=1&id=5", proxied);
  const cookie = String(ok.headers["set-cookie"]).split(";")[0];
  assert.equal((await hit(s.base, "GET", "/api/runs", { ...proxied, cookie })).status, 200);
  // the proxy drops Origin; one that does come must be the public address
  assert.equal(await rawRequest(s.base, "/api/runs", { "content-type": "application/json", ...proxied, cookie }, JSON.stringify({ process: "p" })), 200);
  assert.equal(await rawRequest(s.base, "/api/runs", { "content-type": "application/json", ...proxied, cookie, origin: "https://evil.example" }, JSON.stringify({ process: "p" })), 403);
  await s.close();
});

test("a public name without a login provider serves only the page that says how to set one up", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO }, {}, { publicUrl: "https://flows.example.net" });
  const pub = { host: "flows.example.net" };
  const page = await hit(s.base, "GET", "/login", pub);
  assert.equal(page.status, 200);
  assert.match(page.body, /no login is set up/);
  assert.equal((await hit(s.base, "GET", "/api/runs", pub)).status, 401);
  assert.equal((await hit(s.base, "GET", "/auth/telegram?id=5", pub)).status, 404);
  await s.close();
});

test("a malformed request target gets 400 and flowd keeps answering", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const u = new URL(s.base);
  const code = await new Promise<number>((resolve, reject) => {
    const req = request({ host: u.hostname, port: u.port, path: "//[", method: "GET" }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on("error", reject);
    req.end();
  });
  assert.equal(code, 400);
  assert.equal((await s.call("GET", "/api/runs")).status, 200);
  await s.close();
});

test("a failing subscription shows on the process and in the plugin status", async () => {
  resetSubs();
  const s = await serve({ ...STEP_FILES, ...proc("  - {step: c, role: human}\n", "triggers:\n  - {on: test.ping, with: {fail: listen}}\n", "a") });
  const procs = (await s.call("GET", "/api/processes")).body;
  assert.deepEqual(procs[0].triggerErrors, ["test.ping: test cannot listen"]);
  const plugins = (await s.call("GET", "/api/plugins")).body.plugins;
  assert.deepEqual(plugins[0].watches, [{ run: null, entry: null, type: "test.ping", processes: ["a"], error: "test cannot listen" }]);
  await s.close();
});

test("POST /api/wait resolves the step by session and shows on the run", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const missing = await s.call("POST", "/api/wait", { session: "S9", note: "x" });
  assert.deepEqual([missing.status, missing.body.error], [409, "no open run is bound to this session"]);
  await s.call("POST", "/api/runs", { process: "p" });
  await settle(s.f);
  assert.equal((await s.call("POST", "/api/wait", { session: "S1", note: "x" })).status, 200);
  assert.equal((await s.call("GET", "/api/runs")).body[0].agentWait.note, "x");
  await s.close();
});

test("the process list carries what the read-only process page shows", async () => {
  const s = await serve({ ...STEP_FILES, ...proc("  - {step: b, role: pm, on_fail: retry}\n  - {id: ci, wait_for: test.ping}\n  - {step: c, role: human}\n", "max_runs: 2\n") });
  const [p] = (await s.call("GET", "/api/processes")).body;
  assert.deepEqual([p.maxRuns, p.cwd], [2, "/tmp"]);
  assert.deepEqual(p.entries.map((e: any) => [e.id, e.step, e.summary, e.do, e.onFail, e.after]), [
    ["b", "b", "b", null, "retry", null],
    ["ci", null, null, null, "human", null],
    ["c", "c", "c", null, "human", null],
  ]);
  await s.close();
});

test("icons, the manifest and fonts are served with their content types", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  for (const f of ["icon.png", "favicon.ico", "manifest.webmanifest", "font.woff2"]) writeFileSync(join(s.ui, f), "x");
  assert.equal((await s.call("GET", "/icon.png")).type, "image/png");
  assert.equal((await s.call("GET", "/favicon.ico")).type, "image/x-icon");
  assert.equal((await s.call("GET", "/manifest.webmanifest")).type, "application/manifest+json");
  const font = await fetch(`${s.base}/font.woff2`);
  assert.deepEqual([font.headers.get("content-type"), font.headers.get("cache-control")], ["font/woff2", "public, max-age=2592000"], "a font never changes: a phone need not fetch it on every visit");
  await s.close();
});

test("every file the real index.html, manifest and stylesheet point at exists in ui/", () => {
  const ui = join(dirname(fileURLToPath(import.meta.url)), "..", "ui");
  const index = readFileSync(join(ui, "index.html"), "utf8");
  const css = readFileSync(join(ui, "style.css"), "utf8");
  const manifest = JSON.parse(readFileSync(join(ui, "manifest.webmanifest"), "utf8"));
  const refs = [
    ...[...index.matchAll(/(?:href|src)="\/([^"]+)"/g)].map((m) => m[1]),
    ...[...css.matchAll(/url\(\/([^)]+)\)/g)].map((m) => m[1]),
    ...manifest.icons.map((i: { src: string }) => i.src.slice(1)),
  ];
  for (const must of ["icons/favicon.svg", "favicon.ico", "icons/apple-touch-icon.png", "manifest.webmanifest", "vendor/fonts/ibm-plex-sans-cyrillic-400.woff2"]) {
    assert.ok(refs.includes(must), `${must} is not linked`);
  }
  assert.deepEqual(refs.filter((r) => !existsSync(join(ui, r))), []);
});

test("sessions: flows' zmx sessions are listed (whoever holds them), and focus goes to the session's terminal", async () => {
  const { FakeAgterm } = await import("./daemon-helpers.ts");
  const zmx = Object.assign(new FakeAgterm(), { prefix: "zmx:Z" });
  const s = await serve({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n", "terminal: zmx\n", "z") }, { zmx });
  s.agterm.addSession("S5");
  assert.deepEqual((await s.call("GET", "/api/sessions")).body.map((x: any) => x.id), ["S5"]);
  await s.call("POST", "/api/runs", { process: "z" });
  await settle(s.f);
  const listed = (await s.call("GET", "/api/sessions")).body;
  assert.deepEqual(listed.map((x: any) => x.id), ["S5", "zmx:Z1"]);
  // the UI's fields only: the spawn token and other zmx labels stay inside flowd
  assert.ok(zmx.sessions[0].labels?.flows_spawn, "the session does carry a token");
  for (const x of listed) assert.deepEqual(Object.keys(x).filter((k) => !["id", "name", "cwd", "workspace", "status", "title", "attach"].includes(k)), [], JSON.stringify(x));
  assert.equal((await s.call("POST", `/api/sessions/${encodeURIComponent("zmx:Z1")}/focus`)).status, 200);
  assert.ok(zmx.calls.includes("focus zmx:Z1"));
  assert.ok(!s.agterm.calls.includes("focus zmx:Z1"));
  await s.close();
});

test("/claude: a repeated active is not stored (PostToolUse fires on every tool call)", async () => {
  const { FakeAgterm } = await import("./daemon-helpers.ts");
  const zmx = Object.assign(new FakeAgterm(), { prefix: "zmx:Z" });
  const s = await serve({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n", "terminal: zmx\n", "z") }, { zmx });
  await s.call("POST", "/api/runs", { process: "z" });
  await settle(s.f);
  for (const event of ["active", "active", "active", "completed", "active"]) {
    await s.call("POST", "/claude", { event, session: "zmx:Z1", claude: "c1" });
    await settle(s.f);
  }
  const n = (s.f.store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'claude.status'").get() as { n: number }).n;
  assert.equal(n, 3);
  assert.equal(s.f.store.sessionStatus("zmx:Z1"), "active");
  await s.close();
});

test("nested runs: --inner in the start body, /api/skip by session or run, parent and child in summaries", async () => {
  const s = await serve({ ...STEP_FILES, ...proc("  - {inner: true, role: pm}\n  - {step: c, role: pm}\n", "", "outer"), ...proc("  - {step: b, role: pm}\n", "", "leaf") });
  assert.equal((await s.call("POST", "/api/runs", { process: "outer", inner: "leaf" })).status, 400);
  assert.deepEqual((await s.call("POST", "/api/runs", { process: "outer", bind: { pm: "S1" }, inner: ["leaf"] })).body, { run: "outer#1" });
  await settle(s.f);
  const runs = (await s.call("GET", "/api/runs")).body;
  assert.deepEqual(runs.map((r: any) => [r.id, r.parent, r.child]), [["outer#1", null, "leaf#1"], ["leaf#1", "outer#1", null]]);
  assert.deepEqual((await s.call("POST", "/api/skip", { session: "S1" })).body.error, "a skip needs a reason");
  assert.equal((await s.call("POST", "/api/skip", { session: "S1", note: "x" })).status, 200); // the top run: leaf#1
  assert.equal(s.f.store.getRun("leaf#1")!.entries.b.status, "skipped");
  await settle(s.f);
  assert.equal(s.f.store.getRun("outer#1")!.current, "c");
  assert.deepEqual((await s.call("POST", "/api/skip", { note: "x" })).body.error, "no session: run this inside a flow session, or pass a run");
  await s.close();
});

test("POST /api/runs/:id/nest starts a process in the run's inner; a refusal is 409", async () => {
  const s = await serve({ ...STEP_FILES, ...proc("  - {inner: true, role: pm}\n", "", "outer"), ...proc("  - {step: b, role: pm}\n", "", "leaf") });
  await s.call("POST", "/api/runs", { process: "outer", bind: { pm: "S1" } });
  await settle(s.f);
  const bad = await s.call("POST", "/api/runs/outer%231/nest", { process: "nope" });
  assert.deepEqual([bad.status, bad.body.error], [409, "no valid process nope"]);
  assert.deepEqual((await s.call("POST", "/api/runs/outer%231/nest", { process: "leaf" })).body, { run: "leaf#1" });
  await s.close();
});

test("a process named in two languages carries both, and so do its runs", async () => {
  const s = await serve({ ...STEP_FILES, "processes/p.yaml": "label: {ru: Ошибки, en: Errors}\ndescription: d\ncwd: /tmp\nroles: {pm: {spawn: claude}}\nsteps:\n  - {step: b, role: pm}\n" });
  const [p] = (await s.call("GET", "/api/processes")).body;
  assert.deepEqual([p.label, p.labels], ["Ошибки", { ru: "Ошибки", en: "Errors" }]);
  await s.call("POST", "/api/runs", { process: "p", vars: { title: "T" } });
  const [r] = (await s.call("GET", "/api/runs")).body;
  assert.deepEqual([r.name, r.label, r.labels], ["T · Ошибки", "Ошибки", { ru: "Ошибки", en: "Errors" }]);
  await s.close();
});

test("a process described in two languages carries both; one line has no translations", async () => {
  const of = (description: string) => `description: ${description}\ncwd: /tmp\nroles: {pm: {spawn: claude}}\nsteps:\n  - {step: b, role: pm}\n`;
  const s = await serve({ ...STEP_FILES, "processes/p.yaml": of("{en: Finds errors, ru: Ищет ошибки}"), "processes/q.yaml": of("One line") });
  const all = (await s.call("GET", "/api/processes")).body;
  const got = (name: string) => { const p = all.find((x: { name: string }) => x.name === name); return [p.valid, p.description, p.descriptions]; };
  assert.deepEqual(got("p"), [true, "Finds errors", { en: "Finds errors", ru: "Ищет ошибки" }]);
  assert.deepEqual(got("q"), [true, "One line", null]);
  await s.close();
});

test("processes and steps carry what the reading view shows", async () => {
  const s = await serve({
    ...STEP_FILES,
    "steps/c.md": "---\nsummary: c\nskills: [gh-cli]\n---\nDo C\n",
    "processes/p.yaml": `description: d
cwd: /tmp
label: Daily errors
workspace: W
roles:
  pm: {spawn: claude}
  peer: {spawn: codex, beside: pm, cwd: /var}
steps:
  - {step: b, role: pm, timeout: 1h, hold: desk}
  - {id: ci, wait_for: {on: signal.ci, where: {repo: x}, with: {from: requested}}, on_fail: retry, retries: 5}
  - {step: c, role: pm}
  - {id: hi, do: type, role: peer, text: hello}
  - {id: sh1, sh: 'echo hi', cwd: /tmp, timeout: 5m}
`,
  });
  const [p] = (await s.call("GET", "/api/processes")).body;
  assert.equal(p.path, join(s.home, "processes", "p.yaml"));
  assert.deepEqual([p.workspace, p.terminal, p.label], ["W", "agterm", "Daily errors"]);
  assert.deepEqual(p.roleDefs, [
    { name: "pm", agent: "claude", beside: null, cwd: null },
    { name: "peer", agent: "codex", beside: "pm", cwd: "/var" },
  ]);
  const [b, ci, c, hi, sh1] = p.entries;
  assert.deepEqual([b.timeoutMs, b.hold, b.skills], [3_600_000, "desk", []]);
  assert.deepEqual([ci.waitFor, ci.waitWith, ci.waitWhere, ci.onFail, ci.retries], ["signal.ci", { from: "requested" }, { repo: "x" }, "retry", 5]);
  assert.deepEqual(c.skills, ["gh-cli"]);
  assert.deepEqual([hi.do, hi.text, hi.role], ["type", "hello", "peer"]);
  assert.deepEqual([sh1.sh, sh1.cwd, sh1.timeoutMs], ["echo hi", "/tmp", 300_000]);
  assert.equal((await s.call("GET", "/api/steps/c")).body.path, join(s.home, "steps", "c.md"));
  assert.equal((await s.call("GET", "/api/processes/p")).body.path, join(s.home, "processes", "p.yaml"));
  await s.close();
});

test("translate a step's prompt: the translator's text, refusals, a failure says why", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const ok = await s.call("POST", "/api/steps/b/translate", { lang: "ru" });
  assert.deepEqual([ok.status, ok.body], [200, { text: "[translated] Do B for {{run.id}}" }]);
  assert.equal((await s.call("POST", "/api/steps/nope/translate", { lang: "ru" })).status, 404);
  assert.equal((await s.call("POST", "/api/steps/__proto__/translate", { lang: "ru" })).status, 404);
  const de = await s.call("POST", "/api/steps/b/translate", { lang: "de" });
  assert.deepEqual([de.status, de.body.error], [400, "lang must be ru or en"]);
  await s.close();
  const bad = await serve({ ...STEP_FILES, ...TWO }, { translate: [process.execPath, "-e", 'process.stderr.write("not logged in"); process.exit(1)'] });
  const r = await bad.call("POST", "/api/steps/b/translate", { lang: "ru" });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /exit 1[\s\S]*not logged in[\s\S]*original text is still there/);
  await bad.close();
});

test("paths under the home directory read with ~", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const saved = process.env.HOME;
  process.env.HOME = dirname(s.home); // os.homedir() follows $HOME on POSIX
  try {
    const [p] = (await s.call("GET", "/api/processes")).body;
    assert.equal(p.path, `~/${basename(s.home)}/processes/${p.name}.yaml`);
    assert.equal((await s.call("GET", "/api/steps/b")).body.path, `~/${basename(s.home)}/steps/b.md`);
  } finally {
    if (saved === undefined) delete process.env.HOME; else process.env.HOME = saved;
    await s.close();
  }
});

test("POST /api/say needs text and answers a refusal with 409", async () => {
  const s = await serve({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n") });
  assert.equal((await s.call("POST", "/api/say", { session: "S1" })).status, 400);
  assert.equal((await s.call("POST", "/api/say", { session: "S1", text: "x", file: 3 })).status, 400);
  const r = await s.call("POST", "/api/say", { session: "S1", text: "x" });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /no chat is set up/);
  await s.close();
});

test("a message from the run's page is typed into its agent; an ended run or one without an agent refuses it", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  await s.call("POST", "/api/runs", { process: "p" });
  await settle(s.f);
  assert.equal((await s.call("POST", "/api/runs/p%231/message", { text: " " })).status, 400);
  assert.equal((await s.call("POST", "/api/runs/p%239/message", { text: "x" })).status, 409);
  assert.deepEqual((await s.call("POST", "/api/runs/p%231/message", { text: "Use the red one\n" })).body, { run: "p#1" });
  s.clock.t += 60_000;
  await settle(s.f);
  assert.ok(s.agterm.calls.some((c) => c.includes("The person wrote on the run's page in flows (p#1):\nUse the red one\n↳ Answer here as usual.")), s.agterm.calls.join("\n"));
  await s.call("POST", "/api/runs/p%231/stop");
  const gone = await s.call("POST", "/api/runs/p%231/message", { text: "x" });
  assert.deepEqual([gone.status, gone.body.error], [409, "p#1 has ended"]);
  await s.close();
});

const PNG = Buffer.from("89504e470d0a1a0a00000000", "hex");
const drop = JSON.stringify({ name: "shot.png", data: PNG.toString("base64") });
const dropped = (dir: string) => (existsSync(dir) ? readdirSync(dir) : []);

test("a dropped file is kept and its path comes back; one too big is refused", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const r = await s.call("POST", "/api/drops", drop);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body), ["path"]);
  assert.ok(r.body.path.startsWith(`${s.dropDir}/`) && r.body.path.endsWith("/shot.png"), r.body.path);
  assert.deepEqual(readFileSync(r.body.path), PNG);
  for (const b of [{}, { name: "a.png" }, { name: 1, data: "x" }]) assert.equal((await s.call("POST", "/api/drops", b)).status, 400);
  const text = await s.call("POST", "/api/drops", { name: "a.png", data: Buffer.from("text").toString("base64") });
  assert.deepEqual([text.status, readFileSync(text.body.path, "utf8")], [200, "text"]);
  assert.equal((await s.call("POST", "/api/drops", { name: "empty.log", data: "" })).status, 200);
  const big = await s.call("POST", "/api/drops", { name: "a.png", data: Buffer.concat([PNG, Buffer.alloc(16 * 1024 * 1024)]).toString("base64") });
  assert.deepEqual([big.status, /at most 16 MB/.test(big.body.error)], [413, true]);
  const most = await s.call("POST", "/api/drops", { name: "a.png", data: Buffer.concat([PNG, Buffer.alloc(16 * 1024 * 1024 - PNG.length)]).toString("base64") });
  assert.equal(most.status, 200, "16 MB itself goes through");
  assert.equal(dropped(s.dropDir).length, 4);
  await s.close();
});

test("a drop's body past the limit is refused while it still comes in, with no length announced", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO });
  const u = new URL(s.base);
  const chunk = Buffer.alloc(1024 * 1024, "A");
  let sent = 0;
  const answer = await new Promise<{ status?: number; body: string }>((resolve, reject) => {
    const req = request({ host: u.hostname, port: u.port, path: "/api/drops", method: "POST", headers: { "content-type": "application/json" } }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d)).on("end", () => { resolve({ status: res.statusCode, body }); req.destroy(); });
    });
    // never ended: an answer can only come from a server that did not wait for the end
    const more = () => { if (!req.destroyed && sent < 40) { sent++; req.write(chunk, () => setImmediate(more)); } };
    req.on("error", reject);
    req.write('{"name":"a.png","data":"');
    more();
  });
  assert.equal(answer.status, 413);
  assert.match(answer.body, /at most 16 MB/);
  assert.deepEqual(dropped(s.dropDir), []);
  await s.close();
});

test("a drop passes the same guards as any write, and nothing is kept when one refuses it", async () => {
  const s = await serve({ ...STEP_FILES, ...TWO, ...LOGIN_ON }, {}, { publicUrl: "https://flows.example.net" });
  const json = { "content-type": "application/json" };
  assert.equal(await rawRequest(s.base, "/api/drops", { "content-type": "text/plain" }, drop), 415);
  assert.equal(await rawRequest(s.base, "/api/drops", { ...json, origin: "https://evil.example" }, drop), 403);
  assert.equal(await rawRequest(s.base, "/api/drops", { ...json, host: "evil.example" }, drop), 403);
  assert.equal(await rawRequest(s.base, "/api/drops", { ...json, host: "flows.example.net", origin: "https://flows.example.net" }, drop), 401);
  assert.deepEqual(dropped(s.dropDir), []);
  await s.close();
});
