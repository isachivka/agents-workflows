import { test } from "node:test";
import assert from "node:assert/strict";
import { serve } from "./http-helpers.ts";
import { settle, STEP_FILES } from "./daemon-helpers.ts";

const TASK = `description: d
cwd: /tmp
remark: take
roles: {dev: {spawn: claude}}
steps:
  - {id: take, sh: 'true', detour: true, after: {goto: b}}
  - {step: b, role: dev}
`;
const PLAIN = "description: d\ncwd: /tmp\nroles: {dev: {spawn: claude}}\nsteps: [{step: b, role: dev}]\n";

test("GET /api/done: one entry a finished task, with its last report, its first ending and the remarks it took", async () => {
  const s = await serve({ ...STEP_FILES, "processes/task.yaml": TASK, "processes/plain.yaml": PLAIN });
  const run = (id: string) => s.f.store.getRun(id)!;
  const until = async (what: string, ok: () => boolean) => {
    for (let i = 0; i < 200; i++) { await settle(s.f); if (ok()) return; await new Promise((r) => setTimeout(r, 10)); }
    assert.fail(`never: ${what}`);
  };
  const end = async (id: string, note?: string) => {
    await until(`${id} at b`, () => run(id).current === "b" && Boolean(run(id).roles.dev));
    s.clock.t += 60_000;
    assert.equal((await s.f.submit({ type: "entry.report", run: id, data: { run: id, entry: "b", outcome: "done", by: "human", note }, source: "ui" })).error, undefined);
    await until(`${id} done`, () => run(id).status === "done");
  };
  const list = async () => { const r = await s.call("GET", "/api/done"); assert.equal(r.status, 200); return r.body; };
  const vars = { title: "Export", project: "/home/me/code/shop", ask: "a long request", pr: "https://github.com/acme/shop/pull/1" };
  await s.call("POST", "/api/runs", { process: "task", vars });
  await s.call("POST", "/api/runs", { process: "plain" });
  await end("plain#1");
  assert.deepEqual(await list(), [], "still open, or of a process that takes no remarks");

  await end("task#1", "it exports");
  const [one] = await list();
  assert.deepEqual([one.id, one.process, one.remarks, one.finished.report, one.finished.accepted, one.first], ["task#1", "task", 0, "it exports", false, one.finished.at]);
  assert.deepEqual(one.vars, { title: vars.title, project: vars.project, pr: vars.pr }, "only what the page names it by");
  assert.ok(one.created < one.first);

  assert.equal((await s.call("POST", "/api/runs/task%231/remark", { text: "and PDF", ending: one.finished.ending })).status, 200);
  await until("back at work", () => run("task#1").status !== "done");
  assert.deepEqual(await list(), []);
  await end("task#1", "and PDF too");
  const [again, ...more] = await list();
  assert.deepEqual([more.length, again.remarks, again.finished.report, again.first], [0, 1, "and PDF too", one.first]);
  assert.ok(again.finished.at > again.first);

  assert.equal((await s.call("POST", "/api/runs/task%231/accept", { on: true, ending: again.finished.ending })).status, 200);
  assert.equal((await list())[0].finished.accepted, true, "accepted, it stays");
  await s.close();
});
