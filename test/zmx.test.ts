import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zmxTerminal } from "../src/zmx.ts";

/** A fake `zmx`: logs `$ZMX_DIR|$PWD|[arg]…<stdin>` per call, answers `list` and `screen` from files. */
function fakeZmx() {
  const dir = mkdtempSync(join(tmpdir(), "flows-zmx-"));
  const log = join(dir, "calls.log");
  const bin = join(dir, "zmx");
  writeFileSync(join(dir, "list"), "no sessions found in /x\n");
  writeFileSync(join(dir, "screen"), "44 120 24 2 10 0\n❯ \nline two\n");
  writeFileSync(bin, `#!/bin/sh
printf '%s|%s|' "$ZMX_DIR" "$PWD" >> '${log}'
[ -n "$FLOW_SESSION" ] && printf '{%s}{%s}' "$FLOW_SESSION" "$FLOW_PROMPT" >> '${log}'
for a in "$@"; do printf '[%s]' "$a" >> '${log}'; done
if [ "$1" = type ]; then printf '<' >> '${log}'; cat >> '${log}'; printf '>' >> '${log}'; fi
echo >> '${log}'
if [ -n "$FAKE_FAIL" ]; then echo boom >&2; exit 3; fi
case "$1" in
  list) cat '${join(dir, "list")}' ;;
  screen) cat '${join(dir, "screen")}' ;;
  history) [ -f '${join(dir, "vt")}' ] && cat '${join(dir, "vt")}' ;;
esac
`);
  chmodSync(bin, 0o755);
  return {
    bin, dir, sockets: join(dir, "sock"),
    calls: () => readFileSync(log, "utf8"),
    set: (file: "list" | "screen" | "vt", text: string) => writeFileSync(join(dir, file), text),
  };
}

test("spawn: zmx run in the role's cwd with FLOW_SESSION and the prompt in its environment, then labels; the id is zmx:<name>", async () => {
  const z = fakeZmx();
  const cwd = mkdtempSync(join(tmpdir(), "flows-cwd-"));
  const id = await zmxTerminal({ bin: z.bin, dir: z.sockets }).spawn({
    cwd, spawn: "claude --x", prompt: "it's\ngo", workspace: "zmx", name: "flows-pr loop#3-pm",
    labels: { run: "pr loop.3", role: "pm" },
  });
  assert.equal(id, "zmx:flows-pr-loop-3-pm");
  assert.ok(existsSync(z.sockets), "the socket directory is created");
  const real = (await import("node:fs")).realpathSync(cwd);
  assert.equal(z.calls(),
    // only a fixed command line is typed into the session's shell; the prompt never passes through it
    `${z.sockets}|${real}|{zmx:flows-pr-loop-3-pm}{it's\ngo}[run][flows-pr-loop-3-pm][-d][exec][/bin/zsh][-lc][p=$FLOW_PROMPT; unset FLOW_PROMPT; exec claude --x "$p"]\n` +
    `${z.sockets}|${process.cwd()}|[set][flows-pr-loop-3-pm][run=pr-loop.3][role=pm]\n`);
});

test("type sends the text, then a CR alone, through zmx type; press goes through zmx send", async () => {
  const z = fakeZmx();
  const t = zmxTerminal({ bin: z.bin, dir: z.sockets, submitDelayMs: 0 });
  await t.type("zmx:flows-a", "/clear\n");
  await t.press("zmx:flows-a", "\x1b[B");
  const p = `${z.sockets}|${process.cwd()}|`;
  // after the CR the input is read back (screen and its attributes, then the plain screen; no box here, no second CR)
  assert.equal(z.calls(), `${p}[type][flows-a]</clear>\n${p}[type][flows-a]<\r>\n${p}[screen][flows-a]\n${p}[history][flows-a][--vt][--screen]\n${p}[screen][flows-a]\n${p}[send][flows-a][\x1b[B]\n`);
});

test("type sends a CR again while a line of several lines is still in the composer; it stops once the composer is empty", async () => {
  const z = fakeZmx();
  z.set("screen", "44 120 24 9 10 0\n❯ [Pasted text +1 lines]\n"); // the caret past the prompt: text is there
  const t = zmxTerminal({ bin: z.bin, dir: z.sockets, submitDelayMs: 0 });
  await t.type("zmx:flows-a", "one\ntwo");
  const p = `${z.sockets}|${process.cwd()}|`;
  assert.equal(z.calls().split(`${p}[type][flows-a]<\r>`).length - 1, 4, z.calls());
  const e = fakeZmx(); // the caret at the empty prompt: the first CR went through
  const u = zmxTerminal({ bin: e.bin, dir: e.sockets, submitDelayMs: 0 });
  await u.type("zmx:flows-a", "one\ntwo");
  assert.equal(e.calls().split(`${e.sockets}|${process.cwd()}|[type][flows-a]<\r>`).length - 1, 1, e.calls());
});

test("userInput: a screen whose caret cannot be read holds the line", async () => {
  const z = fakeZmx();
  z.set("screen", "garbled\n❯ \n");
  assert.equal(await zmxTerminal({ bin: z.bin, dir: z.sockets }).userInput("zmx:flows-a"), "unclear");
});

test("type sends no CR again after a paste into a box it cannot read for sure", async () => {
  const VR = "\x1b[0m" + "─".repeat(40);
  const rows = ["history", VR, "\x1b[38;2;153;153;153m❯ \x1b[0mfirst", "  second", VR, "  footer"];
  for (const [row, visible] of [[-1, 1], [2, 0]]) {
    const z = fakeZmx();
    z.set("vt", rows.join("\n") + "\n");
    z.set("screen", `1 80 ${rows.length} 2 ${row} ${visible}\n` + rows.map(() => "").join("\n") + "\n");
    const t = zmxTerminal({ bin: z.bin, dir: z.sockets, submitDelayMs: 0 });
    assert.equal(await t.userInput("zmx:flows-a"), "unclear");
    await t.type("zmx:flows-a", "first\nsecond");
    assert.equal(z.calls().split("[type][flows-a]<\r>").length - 1, 1, z.calls());
  }
});

test("text drops the screen header; userInput reads the caret column from it", async () => {
  const z = fakeZmx();
  const t = zmxTerminal({ bin: z.bin, dir: z.sockets });
  assert.equal(await t.text("zmx:flows-a"), "❯ \nline two\n");
  assert.equal(await t.userInput("zmx:flows-a"), null); // column 2: an empty input box
  z.set("screen", "45 120 24 9 10 0\n❯ draft\n");
  assert.equal(await t.userInput("zmx:flows-a"), "draft");
  process.env.FAKE_FAIL = "1";
  try {
    assert.equal(await t.userInput("zmx:flows-a"), "unreachable");
  } finally {
    delete process.env.FAKE_FAIL;
  }
});

test("tree parses zmx list; no sessions is an empty list", async () => {
  const z = fakeZmx();
  const t = zmxTerminal({ bin: z.bin, dir: z.sockets });
  assert.deepEqual(await t.tree(), []);
  z.set("list", "  name=flows-a\tpid=1\tclients=0\tcreated=1\tcwd=file://host/private/tmp/my%20dir\trun=p.1\trole=pm\n" +
    "  name=flows-b\tpid=2\tclients=1\tcreated=2\tcwd=/w\n");
  assert.deepEqual(await t.tree(), [
    { id: "zmx:flows-a", name: "flows-a", cwd: "/private/tmp/my dir", workspace: "zmx", labels: { run: "p.1", role: "pm" },
      attach: `env -u ZMX_SESSION ZMX_DIR='${z.sockets}' '${z.bin}' attach 'flows-a'` },
    { id: "zmx:flows-b", name: "flows-b", cwd: "/w", workspace: "zmx", labels: {}, attach: `env -u ZMX_SESSION ZMX_DIR='${z.sockets}' '${z.bin}' attach 'flows-b'` },
  ]);
});

test("close kills exactly the session's name in flows' own directory", async () => {
  const z = fakeZmx();
  await zmxTerminal({ bin: z.bin, dir: z.sockets }).close!("zmx:flows-z-1-pm-1");
  assert.equal(z.calls(), `${z.sockets}|${process.cwd()}|[kill][flows-z-1-pm-1]\n`);
});

test("focus opens a zmx attach in agterm and raises it; without agterm it says what to run", async () => {
  const z = fakeZmx();
  const ctl = join(z.dir, "agtermctl");
  const log = join(z.dir, "ctl.log");
  writeFileSync(ctl, `#!/bin/sh\nfor a in "$@"; do printf '[%s]' "$a" >> '${log}'; done; echo >> '${log}'\n[ -n "$FAKE_FAIL" ] && exit 3\nexit 0\n`);
  chmodSync(ctl, 0o755);
  const t = zmxTerminal({ bin: z.bin, dir: z.sockets, agtermctl: ctl, opener: ctl });
  await t.focus("zmx:flows-a");
  const attach = `env -u ZMX_SESSION ZMX_DIR='${z.sockets}' '${z.bin}' attach 'flows-a'`;
  assert.equal(readFileSync(log, "utf8"), `[session][new][--command][${attach}][--name][flows-a]\n[-a][agterm]\n`);
  process.env.FAKE_FAIL = "1";
  try {
    await assert.rejects(t.focus("zmx:flows-a"), (e: Error) => e.message.includes(attach));
  } finally {
    delete process.env.FAKE_FAIL;
  }
});


const LINE = "▶ flow: step b · p#1 it.1 — run `flow show` for the instructions";
const RULE = "─".repeat(40);
const claude = (input: string) => `history\n${RULE}\n❯ ${input}\n${RULE}\n  ? for shortcuts\n`;
async function crs(screen: string): Promise<number> {
  const z = fakeZmx();
  z.set("screen", screen);
  await zmxTerminal({ bin: z.bin, dir: z.sockets, submitDelayMs: 0 }).type("zmx:flows-a", LINE);
  return z.calls().split("[type][flows-a]<\r>").length - 1;
}

test("one line: a CR again only while the screen shows flowd's own line in the composer, at most twice", async () => {
  // header: <revision> <cols> <rows> <cursorCol> <cursorRow> <n>; the caret past the prompt
  assert.equal(await crs(`44 120 24 40 10 0\n${claude(LINE)}`), 3);
  // the CR was taken: an empty composer, the caret at the prompt
  assert.equal(await crs(`44 120 24 2 10 0\n${claude("")}`), 1);
  // a person's draft, a header that cannot be read, a screen with no composer: no CR again
  assert.equal(await crs(`44 120 24 13 10 0\n${claude("my own note")}`), 1);
  assert.equal(await crs(`garbled\n${claude(LINE)}`), 1);
  assert.equal(await crs(`44 120 24 40 10 0\n❯ ${LINE}\n`), 1);
});


test("userInput: a wrapped draft holds the line with the caret at a line's start; a greyed suggestion does not", async () => {
  const z = fakeZmx();
  const t = zmxTerminal({ bin: z.bin, dir: z.sockets, submitDelayMs: 0 });
  const long = "please also check the reviewer's last comment about the retry loop, and keep the old flag";
  z.set("screen", `44 120 24 2 10 0\n${RULE}\n❯ ${long.slice(0, 40)}\n  ${long.slice(40)}\n${RULE}\n`);
  assert.equal(await t.userInput("zmx:flows-a"), "draft");
  z.set("screen", `44 120 24 2 10 0\n${claude('Try "fix lint errors"')}`);
  assert.equal(await t.userInput("zmx:flows-a"), null);
});


test("with attributes (history --vt): a one-row draft at its start holds; a dim suggestion does not; CR again only for flowd's own line", async () => {
  const VR = "\x1b[0m" + "─".repeat(40);
  const G = "\x1b[38;2;153;153;153m❯ \x1b[0m";
  const box = (row: string) => ["history", VR, row, VR, "  footer"];
  const at = (z: ReturnType<typeof fakeZmx>, rows: string[], col: number, visible = 1) => {
    z.set("vt", rows.join("\n") + "\n");
    z.set("screen", `1 80 ${rows.length} ${col} 2 ${visible}\n` + rows.map(() => "").join("\n") + "\n");
  };
  const z = fakeZmx();
  const t = zmxTerminal({ bin: z.bin, dir: z.sockets, submitDelayMs: 0 });
  at(z, box(G + "my own note"), 2);
  assert.equal(await t.userInput("zmx:flows-a"), "draft");
  at(z, box(G + "\x1b[2mTry this\x1b[0m"), 2);
  assert.equal(await t.userInput("zmx:flows-a"), null);
  const y = fakeZmx();
  at(y, box(G + LINE), 2 + LINE.length);
  await zmxTerminal({ bin: y.bin, dir: y.sockets, submitDelayMs: 0 }).type("zmx:flows-a", LINE);
  assert.equal(y.calls().split("[type][flows-a]<\r>").length - 1, 3);
  const w = fakeZmx();
  at(w, box(G + "\x1b[2m" + LINE + "\x1b[0m"), 2);
  await zmxTerminal({ bin: w.bin, dir: w.sockets, submitDelayMs: 0 }).type("zmx:flows-a", LINE);
  assert.equal(w.calls().split("[type][flows-a]<\r>").length - 1, 1);
});


test("inputBox: the box with the caret and whether it is at the draft's end, from the same reading as userInput", async () => {
  const VR = "\x1b[0m" + "─".repeat(40);
  const G = "\x1b[38;2;153;153;153m❯ \x1b[0m";
  const rows = ["history", VR, G + "a note", "  and more", VR, "  footer"];
  const z = fakeZmx();
  z.set("vt", rows.join("\n") + "\n");
  z.set("screen", `1 80 ${rows.length} 10 3 1\n` + rows.map(() => "").join("\n") + "\n");
  const t = zmxTerminal({ bin: z.bin, dir: z.sockets, submitDelayMs: 0 });
  assert.deepEqual(await t.inputBox!("zmx:flows-a"), { state: "draft", rows: ["a note", "and more"], caret: [10, 3], atEnd: true });
  z.set("screen", `1 80 ${rows.length} 4 3 1\n` + rows.map(() => "").join("\n") + "\n");
  assert.equal((await t.inputBox!("zmx:flows-a"))!.atEnd, false);
  z.set("screen", "garbage\n");
  assert.equal(await t.inputBox!("zmx:flows-a"), null);
});
