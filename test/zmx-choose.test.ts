import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chooseZmx } from "../src/zmx.ts";

// the help of agterm's build, cut to what the probe reads, and of an upstream build without the patches
const FULL = `Commands:
  [r]un <name> [-d] [command...]                             Send command without attaching
  set <name> k=v ...                                         Set session labels (k= to remove)
  [hi]story <name> [--vt|--html] [--screen|--scrollback]     Output session scrollback
  screen <name> [--all]                                     Geometry and cursor on one line, then the screen text
  type <name>                                               Type stdin as keys (CR is Return) without taking the lead
`;
const UPSTREAM = `Commands:
  [r]un <name> [-d] [command...]                             Send command without attaching
  [hi]story <name> [--vt|--html]                             Output session scrollback
`;

const root = mkdtempSync(join(tmpdir(), "flows-zmx-choose-"));
let n = 0;
/** A fake zmx in a directory of its own: `help` prints `text` (to stderr with `stderr`), or hangs, or fails. */
function fake(text: string, o: { hang?: boolean; fail?: boolean; stderr?: boolean } = {}) {
  const dir = join(root, String(++n));
  mkdirSync(dir);
  const bin = join(dir, "zmx");
  const body = o.hang ? "exec sleep 30" : o.fail ? "exit 2" : `cat <<'EOF'${o.stderr ? " >&2" : ""}\n${text}EOF`;
  writeFileSync(bin, `#!/bin/sh\n[ "$1" = help ] || exit 9\n${body}\n`);
  chmodSync(bin, 0o755);
  return { dir, bin };
}
const PATHOF = (...dirs: string[]) => [...dirs, "/usr/bin", "/bin"].join(":");

test("FLOWS_ZMX is used as given, even a build without the commands flowd needs; the note says what it lacks", async () => {
  const up = fake(UPSTREAM), full = fake(FULL), bundle = fake(FULL);
  const r = await chooseZmx({ explicit: up.bin, path: PATHOF(full.dir), bundle: bundle.bin });
  assert.equal(r.bin, up.bin);
  assert.match(r.note, /FLOWS_ZMX/);
  assert.match(r.note, /type/);
  assert.match(r.note, /screen/);
});

test("a zmx on PATH with the commands flowd needs is taken before agterm's", async () => {
  const onPath = fake(FULL), bundle = fake(FULL);
  const r = await chooseZmx({ path: PATHOF(onPath.dir), bundle: bundle.bin });
  assert.equal(r.bin, onPath.bin);
});

test("a zmx on PATH without type and screen does not hide agterm's build; the note names the skipped one", async () => {
  const up = fake(UPSTREAM), bundle = fake(FULL);
  const r = await chooseZmx({ path: PATHOF(up.dir), bundle: bundle.bin });
  assert.equal(r.bin, bundle.bin);
  assert.ok(r.note.includes(up.bin), r.note);
  assert.match(r.note, /lacks type, screen/);
});

test("of several on PATH the first that can serve wins, as PATH order says", async () => {
  const up = fake(UPSTREAM), a = fake(FULL), b = fake(FULL, { stderr: true });
  assert.equal((await chooseZmx({ path: PATHOF(up.dir, a.dir, b.dir), bundle: "/nonexistent/zmx" })).bin, a.bin);
  assert.equal((await chooseZmx({ path: PATHOF(up.dir, b.dir), bundle: "/nonexistent/zmx" })).bin, b.bin, "help on stderr counts too");
});

test("with no zmx on PATH, agterm's build", async () => {
  const bundle = fake(FULL);
  assert.equal((await chooseZmx({ path: PATHOF(), bundle: bundle.bin })).bin, bundle.bin);
});

test("when none can serve, agterm's build if there is one, else the first found, else plain zmx; the note says so", async () => {
  const up = fake(UPSTREAM), oldBundle = fake(UPSTREAM);
  const a = await chooseZmx({ path: PATHOF(up.dir), bundle: oldBundle.bin });
  assert.equal(a.bin, oldBundle.bin);
  assert.match(a.note, /no zmx has/);
  const b = await chooseZmx({ path: PATHOF(up.dir), bundle: "/nonexistent/zmx" });
  assert.equal(b.bin, up.bin);
  const c = await chooseZmx({ path: PATHOF(), bundle: "/nonexistent/zmx" });
  assert.equal(c.bin, "zmx");
  assert.match(c.note, /no zmx found/);
});

test("a zmx that hangs or fails on help is skipped within the time limit", async () => {
  const hang = fake("", { hang: true }), bad = fake("", { fail: true }), bundle = fake(FULL);
  const t0 = Date.now();
  const r = await chooseZmx({ path: PATHOF(hang.dir, bad.dir), bundle: bundle.bin, timeoutMs: 300 });
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
  assert.equal(r.bin, bundle.bin);
  assert.ok(r.note.includes(hang.bin) && r.note.includes(bad.bin), r.note);
});
