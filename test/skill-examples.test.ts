import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { STEP_FILES, proc, settle } from "./daemon-helpers.ts";
import { serve } from "./http-helpers.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const has = (bin: string) => { try { execFileSync("/bin/sh", ["-c", `command -v ${bin}`]); return true; } catch { return false; } };

/** The yaml block under "### Runs in a state" in the flow-author skill: its first step's sh, as written. */
function queuedStep(): string {
  const text = readFileSync(join(ROOT, "skills", "flow-author", "SKILL.md"), "utf8");
  const block = /### Runs in a state[\s\S]*?```yaml\n([\s\S]*?)```/.exec(text)?.[1];
  assert.ok(block, "the skill has the example");
  return (parse(block) as { sh: string }[])[0].sh;
}

// flowd runs sh steps in a login zsh; the example is checked in each shell this machine has, without rc files
const SHELLS = ([["zsh", "-f"], ["bash", "--noprofile", "--norc"]] as const).filter(([s]) => has(s));

function run(shell: readonly string[], script: string, env: Record<string, string>) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(shell[0], [...shell.slice(1), "-c", script], { env: { ...process.env, PATH: `${join(ROOT, "bin")}:${process.env.PATH}`, AGTERM_SESSION_ID: "", FLOW_SESSION: "", ...env } },
      (err, stdout, stderr) => resolve({ code: err ? Number((err as { code?: number }).code ?? 1) : 0, stdout, stderr }));
  });
}

const closedPort = () => new Promise<number>((resolve) => {
  const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => resolve(p)); });
});

test("the flow-author example for queued runs tells none, some, flowd down and a refusal apart", { skip: !has("curl") || !has("jq") ? "needs curl and jq" : false }, async () => {
  const sh = queuedStep();
  assert.ok(readFileSync(join(ROOT, "docs", "processes.md"), "utf8").includes(sh.trim().split("\n")[0]), "processes.md shows the same step");
  const s = await serve({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n  - {step: c, role: pm}\n") });
  await s.call("POST", "/api/runs", { process: "p" }); // p#1 running
  await settle(s.f);
  const env = { FLOWD_URL: s.base, FLOW_PROCESS: "p", FLOW_RUN: "p#1" };
  for (const shell of SHELLS) {
    const none = await run(shell, sh, env);
    assert.deepEqual([shell[0], none.code, none.stdout], [shell[0], 0, "nothing queued\n"]);
    assert.equal(s.f.store.getRun("p#1")!.vars.queued, undefined);
  }
  await s.call("POST", "/api/runs", { process: "p" });
  await s.call("POST", "/api/runs", { process: "p" }); // p#2, p#3 queued
  for (const shell of SHELLS) {
    const some = await run(shell, sh, env);
    assert.equal(some.code, 0, shell[0] + some.stderr);
    assert.equal(s.f.store.getRun("p#1")!.vars.queued, "p#2 p#3", shell[0]);
    const down = await run(shell, sh, { ...env, FLOWD_URL: `http://127.0.0.1:${await closedPort()}` });
    assert.equal(down.code, 2, shell[0]);
    assert.match(down.stderr, /could not ask flowd:/);
    const refused = await run(shell, sh.replace("status=queued", "status=bogus"), env);
    assert.equal(refused.code, 2, shell[0]);
    assert.match(refused.stderr, /could not ask flowd: \{"error":"unknown run status \\"bogus\\"/);
  }
  assert.ok(SHELLS.length > 0);
  await s.close();
});
