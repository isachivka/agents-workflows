import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDefs } from "../src/defs.ts";
import { renderTemplate } from "../src/template.ts";
import { PluginHost } from "../src/plugins.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("the shipped examples are valid against the built-in plugins", async () => {
  const host = new PluginHost({ dirs: [join(ROOT, "plugins")], config: {}, sink: () => {}, log: () => {} });
  await host.load();
  const defs = loadDefs(join(ROOT, "examples"), host.eventTypes(), host.actionNames());
  assert.deepEqual(defs.invalid, {});
  assert.deepEqual(Object.keys(defs.processes).sort(), ["demo", "merged-followup", "pr-loop", "router", "task"]);
  assert.equal(defs.processes.router.inbox, true);
  assert.equal(defs.processes.task.talk, "dev");
  assert.equal(defs.processes.task.remark, "take-remark");
  const { restore, entries } = defs.processes.task;
  const talk = entries.find((e) => e.id === restore)!;
  assert.deepEqual([restore, talk.kind, talk.detour, talk.after], ["task-talk", "human", true, { goto: entries.filter((e) => !e.detour).at(-1)!.id }]);
});

test("the sample task shows the plan to the person, and on autopilot goes straight to the work", () => {
  const { entries } = loadDefs(join(ROOT, "examples"), new Set(), new Set()).processes.task;
  const at = entries.findIndex((e) => e.id === "ask-person");
  assert.deepEqual([entries[at + 1].id, entries[at].onFail], ["task-show", { goto: "task-work" }]);
  const asks = (env: Record<string, string>) => {
    try { execFileSync("/bin/zsh", ["-c", entries[at].sh!], { env, stdio: "pipe" }); return true; } catch { return false; }
  };
  assert.deepEqual([asks({}), asks({ FLOW_VAR_AUTOPILOT: "" }), asks({ FLOW_VAR_AUTOPILOT: "yes" })], [true, true, false]);
});

test("task-grill tells a first round from a remark by the remarks var, and renders in both", () => {
  const body = loadDefs(join(ROOT, "examples"), new Set(), new Set()).steps["task-grill"].body;
  for (const vars of [{ task_dir: "/t", project: "/p" }, { task_dir: "/t", project: "/p", remarks: "2" }]) {
    const text = renderTemplate(body, { vars });
    assert.match(text, /not there: the first round\. The request is all of `ask\.md`/);
    assert.match(text, /`remarks=<n>`: the task had ended/);
  }
});

/** A finished task's folder, and the sample's take-remark run on it as flowd does, with a fake `flow` on PATH. */
function finished() {
  const sh = loadDefs(join(ROOT, "examples"), new Set(), new Set()).processes.task.entries.find((e) => e.id === "take-remark")!.sh!;
  const root = mkdtempSync(join(tmpdir(), "flows-remark-"));
  const dir = join(root, "task-1");
  const bin = join(root, "bin");
  mkdirSync(dir);
  mkdirSync(bin);
  const put = (name: string, text: string) => writeFileSync(join(dir, name), text);
  const get = (name: string) => readFileSync(join(dir, name), "utf8");
  put("ask.md", "the button\n");
  for (const f of ["brief.md", "plan.md", "debate.md", "answers.md", "deviations.md", "check.md"]) put(f, `old ${f}`);
  put("note.md", "old note");
  const vars: Record<string, string> = { task_dir: dir, project: "/p", worktree: "/gone", small: "yes", pr: "https://example.com/pull/1" };
  const take = (remark: string, n: number, note = "", cut = false) => {
    // flow set is the script's last act: a cut before it is a flow that fails
    writeFileSync(join(bin, "flow"), cut ? "#!/bin/sh\nexit 1\n" : `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > '${root}/set'\n`);
    chmodSync(join(bin, "flow"), 0o755);
    Object.assign(vars, { remark, note, remarks: String(n) });
    const env = { PATH: [bin, process.env.PATH].join(delimiter), FLOW_RUN: "task#1", ...Object.fromEntries(Object.entries(vars).map(([k, v]) => [`FLOW_VAR_${k.toUpperCase()}`, v])) };
    const run = () => execFileSync("/bin/zsh", ["-c", sh], { env, stdio: "pipe" });
    if (cut) { assert.throws(run); return; }
    run();
    const [cmd, flag, id, ...set] = readFileSync(join(root, "set"), "utf8").trimEnd().split("\n");
    assert.deepEqual([cmd, flag, id], ["set", "--run", "task#1"]);
    for (const kv of set) vars[kv.slice(0, kv.indexOf("="))] = kv.slice(kv.indexOf("=") + 1);
  };
  return { dir, put, get, take, vars, files: () => readdirSync(dir).sort() };
}
const times = (text: string, what: string) => text.split(what).length - 1;

test("take-remark files the remark word for word, puts the last round away and resets its vars", () => {
  const t = finished();
  const remark = "make 'it' \"red\"\n  $(and that) `x` %s \\n";
  t.take(remark, 1, "the button on the home page");
  assert.ok(t.get("ask.md").startsWith("the button\n"));
  assert.ok(t.get("ask.md").endsWith(`\n${remark}\n`), t.get("ask.md"));
  assert.match(t.get("ask.md"), /\n## Remark 1, \d{4}-\d\d-\d\d\n/);
  assert.deepEqual(t.files(), ["ask.md", "before-1", "note.md"]);
  assert.equal(t.get("note.md"), "the button on the home page\n");
  assert.deepEqual([t.get("before-1/answers.md"), t.get("before-1/note.md"), t.get("before-1/ask.md")], ["old answers.md", "old note", "the button\n"]);
  assert.equal(t.get("before-1/vars"), "small=yes\npr=https://example.com/pull/1\nworktree=/gone\n");
  assert.deepEqual([t.vars.small, t.vars.pr, t.vars.worktree], ["", "", "/p"]);
});

test("take-remark run again after a cut, before or after its flow set, or among its moves, changes nothing twice", () => {
  const t = finished();
  mkdirSync(join(t.dir, "before-1"));
  renameSync(join(t.dir, "plan.md"), join(t.dir, "before-1", "plan.md")); // cut while it moved the files
  t.take("red", 1, "a note", true); // cut before flow set
  t.take("red", 1, "a note");
  t.take("red", 1, "a note"); // cut after flow set, before the entry was reported
  assert.deepEqual(t.files(), ["ask.md", "before-1", "note.md"]);
  assert.equal(times(t.get("ask.md"), "red"), 1);
  assert.equal(t.get("before-1/note.md"), "old note");
  assert.equal(t.get("before-1/plan.md"), "old plan.md");
  assert.match(t.get("before-1/vars"), /small=yes\n.*\nworktree=\/gone\n/);
});

test("take-remark: the same words sent again are a second remark; a note goes away with its remark", () => {
  const t = finished();
  t.take("red", 1, "first");
  t.put("brief.md", "second brief");
  t.take("red", 2, "second");
  assert.equal(t.get("note.md"), "second\n");
  assert.equal(times(t.get("ask.md"), "red"), 2);
  assert.deepEqual([t.get("before-2/brief.md"), t.get("before-2/note.md")], ["second brief", "first\n"]);
  t.take("blue", 3);
  assert.equal(existsSync(join(t.dir, "note.md")), false);
  assert.deepEqual(t.files(), ["ask.md", "before-1", "before-2", "before-3"]);
  assert.match(t.get("ask.md"), /Remark 1[^]*Remark 2[^]*Remark 3[^]*blue\n$/);
});
