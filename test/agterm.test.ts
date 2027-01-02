import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeAgterm, STEP_FILES, makeHome, proc, settle, startFlowd } from "./daemon-helpers.ts";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeSidebar, sidebarProgram, type FakeState } from "./sidebar-helpers.ts";
import { pinPage, realAgterm, shq, agentLine, expandHome } from "../src/agterm.ts";

function fakeAgtermctl() {
  const dir = mkdtempSync(join(tmpdir(), "flows-agterm-"));
  const log = join(dir, "calls.log");
  const bin = join(dir, "agtermctl");
  writeFileSync(bin, `#!/bin/sh
# the n-th read of a file answers <file>.<n> when there is one, else <file>, else the default
pick() { n=$(cat '${dir}/'$1'.n' 2>/dev/null || echo 0); n=$((n+1)); echo $n > '${dir}/'$1'.n'; if [ -f '${dir}/'$1'.'$n ]; then cat '${dir}/'$1'.'$n; elif [ -f '${dir}/'$1 ]; then cat '${dir}/'$1; else printf '%s\\n' "$2"; fi; }
for a in "$@"; do printf '[%s]' "$a" >> '${log}'; done
case " $* " in *" --stdin "*) printf '<' >> '${log}'; cat >> '${log}'; printf '>' >> '${log}' ;; esac
echo >> '${log}'
if [ -n "$FAKE_FAIL" ]; then echo boom >&2; exit 3; fi
# the split's shell runs a program once a command was typed into it (unless FAKE_STUCK)
case " $* " in *" --pane right "*) [ "$1 $2" = "session type" ] && [ -z "$FAKE_STUCK" ] && tail -c 200 '${log}' | grep -q 'zsh -lc' && touch '${dir}/started' ;; esac
shell='"splitForegroundShell":"zsh",'; [ -f '${dir}/started' ] && shell=''
case "$1 $2" in
  "window list") printf '%s' "$FAKE_WINDOWS" ;;
  "window new") echo '{"ok":true,"result":{"id":"W-NEW"}}' ;;
  "session text") pick screen '➜ ~' ;;
  "session new") echo '{"ok":true,"result":{"id":"S-NEW"}}' ;;
  "surface cursor") [ -f '${dir}/nocursor' ] && exit 4; [ -f '${dir}/undrawn' ] && { echo '{"ok":false,"error":"surface not available: surface:S1:left"}'; exit 1; }; echo '{"ok":true,"result":{"id":"surface:S1:left","cursor":{"column":'$(pick col 7)'}}}' ;;
  "tree --json") [ -f '${dir}/tree' ] && { cat '${dir}/tree'; exit 0; }; echo '{"ok":true,"result":{"tree":{"workspaces":[{"name":"W","sessions":[{"id":"S1","name":"one","cwd":"/x","status":"active","title":"t","surfaces":[{"id":"surface:S1:right","kind":"right"},{"id":"surface:S1:left","kind":"left"}]},{"id":"S2","name":"two","cwd":"/y"},{"id":"S3","name":"three","cwd":"/z","status":"active","statusPane":"right","hasSplit":true,'"$shell"'"surfaces":[{"id":"surface:S3:left","kind":"left"},{"id":"surface:S3:right","kind":"right"}]}]}]}}}' ;;
esac
`);
  chmodSync(bin, 0o755);
  return { bin, dir, calls: () => readFileSync(log, "utf8"), set: (name: string, text: string) => writeFileSync(join(dir, name), text) };
}

test("spawn passes every flag, runs the command in a login zsh and returns the new session id", async () => {
  const f = fakeAgtermctl();
  const id = await realAgterm(f.bin).spawn({ cwd: "/w", spawn: "claude", prompt: "x", workspace: "pr-loop", name: "pr-loop#1 pm" });
  assert.equal(id, "S-NEW");
  // first: which open window holds the workspace (one window or none listed: the frontmost)
  assert.equal(f.calls(), `[window][list][--json]\n[session][new][--cwd][/w][--command][/bin/zsh -lc 'claude '\\''x'\\'''][--workspace-name][pr-loop][--create-workspace][--no-select][--name][pr-loop#1 pm][--json]\n`);
});

// Live on 2026-10-04: a line typed together with its newline landed in Claude's composer
// unsubmitted, and a newline passed as an argument did not submit either; Enter on stdin did.
test("type sends the text, then Enter on its own, both on stdin; focus selects and raises agterm", async () => {
  const f = fakeAgtermctl();
  const a = realAgterm(f.bin, 0, f.bin); // the fake also stands in for `open`
  await a.type("S1", "it's `x` $HOME");
  await a.type("S1", "/clear\n");
  await a.focus("S1");
  const T = "[session][type][--stdin][--target][S1]";
  // each line is read back after its Enter (S1 is mid-turn here, so no second Enter): keystrokes and focus only
  const acts = f.calls().replace(/^\[(window|tree|surface)\][^\n]*\n/gm, "").replace(/^\[session\]\[text\][^\n]*\n/gm, "");
  assert.equal(acts, `${T}<it's \`x\` $HOME>\n${T}<\n>\n${T}</clear>\n${T}<\n>\n[session][select][--target][S1]\n[-a][agterm]\n`);
});

// Live on 2026-10-29: a line of several lines (an answer, a person's message) sat in Claude's composer:
// it came as a paste, and Claude swallows the first Enter after one.
test("type presses Enter again while a line of several lines is still in the composer, up to three times; one line never", async () => {
  const f = fakeAgtermctl(); // its cursor sits at column 7: the composer is never empty
  const a = realAgterm(f.bin, 0);
  await a.type("S1", "one\ntwo");
  const T = "[session][type][--stdin][--target][S1]";
  assert.equal(f.calls().split(`${T}<\n>`).length - 1, 4, f.calls());
  assert.ok(f.calls().startsWith(`${T}<one\ntwo>\n${T}<\n>\n`), f.calls());
  assert.equal(f.calls().match(/\[surface\]\[cursor\]/g)?.length, 3);
  const g = fakeAgtermctl(); // one line on a screen with no composer: read back, never Enter again
  await realAgterm(g.bin, 0).type("S1", "one line");
  assert.equal(g.calls().replace(/^\[(window|tree|surface)\][^\n]*\n/gm, "").replace(/^\[session\]\[text\][^\n]*\n/gm, ""), `${T}<one line>\n${T}<\n>\n`);
});

test("a spawn with a window goes into the open window of that name, else a new minimized one (a closed one is deleted)", async () => {
  const f = fakeAgtermctl();
  const list = (ws: unknown[]) => JSON.stringify({ ok: true, result: { windows: ws } });
  process.env.FAKE_WINDOWS = list([{ id: "W1", name: "window 1", open: true }, { id: "WOLD", name: "Reels", open: false }]);
  try {
    const a = realAgterm(f.bin);
    // two spawns at once make one window
    await Promise.all([1, 2].map((i) => a.spawn({ cwd: "/w", spawn: "claude", prompt: "x", workspace: "Reels", window: "Reels", name: `reel ${i}` })));
    const calls = f.calls().trim().split("\n");
    assert.deepEqual(calls.slice(0, 3), ["[window][list][--json]", "[window][delete][WOLD]", "[window][new][Reels][--minimized][--json]"]);
    assert.equal(calls.filter((c) => c.startsWith("[window]")).length, 3);
    assert.ok(calls.slice(3).every((c) => c.startsWith("[session][new][--window][W-NEW][--cwd][/w]")), calls.join("\n"));
    process.env.FAKE_WINDOWS = list([{ id: "W1", name: "window 1", open: true }, { id: "W2", name: "Reels", open: true }]);
    const g = fakeAgtermctl();
    await realAgterm(g.bin).spawn({ cwd: "/w", spawn: "claude", prompt: "x", workspace: "Reels", window: "Reels", name: "reel 3" });
    assert.deepEqual(g.calls().trim().split("\n").map((c) => c.slice(0, 39)), ["[window][list][--json]", "[session][new][--window][W2][--cwd][/w]"]);
  } finally {
    delete process.env.FAKE_WINDOWS;
  }
});

test("without a window, a spawn goes to the open window that holds its workspace, not the frontmost", async () => {
  const f = fakeAgtermctl();
  // the fake answers every window's tree with workspace W
  process.env.FAKE_WINDOWS = JSON.stringify({ ok: true, result: { windows: [{ id: "REC", name: "reels", open: true }, { id: "W1", name: "window 1", open: true }] } });
  try {
    await realAgterm(f.bin).spawn({ cwd: "/w", spawn: "claude", prompt: "x", workspace: "W", name: "one" });
    await realAgterm(f.bin).spawn({ cwd: "/w", spawn: "claude", prompt: "x", workspace: "Elsewhere", name: "two" });
    const calls = f.calls().trim().split("\n");
    assert.ok(calls.some((c) => c.startsWith("[session][new][--window][REC][--cwd]")), calls.join("\n"));
    assert.ok(calls.some((c) => c.startsWith("[session][new][--cwd]") && c.includes("[two]")), calls.join("\n"));
  } finally {
    delete process.env.FAKE_WINDOWS;
  }
});

test("with several open windows, tree reads each one's", async () => {
  const f = fakeAgtermctl();
  process.env.FAKE_WINDOWS = JSON.stringify({ ok: true, result: { windows: [{ id: "W1", open: true }, { id: "W2", open: true }, { id: "W3", open: false }] } });
  try {
    const sessions = await realAgterm(f.bin).tree();
    assert.equal(sessions.filter((s) => s.id === "S1").length, 2); // the fake answers the same tree for each
    assert.equal(sessions.partial, undefined);
    const [list, ...trees] = f.calls().trim().split("\n");
    assert.equal(list, "[window][list][--json]");
    // the trees are read at once: their calls land in any order
    assert.deepEqual(trees.sort(), ["[tree][--json][--window][W1]", "[tree][--json][--window][W2]"]);
  } finally {
    delete process.env.FAKE_WINDOWS;
  }
});

test("tree flattens workspaces into sessions", async () => {
  const f = fakeAgtermctl();
  const tree = await realAgterm(f.bin).tree();
  assert.equal(tree.partial, true, "the windows could not be listed: this is the front one's tree");
  assert.deepEqual([...tree], [
    { id: "S1", name: "one", cwd: "/x", workspace: "W", status: "active", title: "t", overlay: false, surface: "surface:S1:left" },
    { id: "S2", name: "two", cwd: "/y", workspace: "W", status: undefined, title: undefined, overlay: false, surface: undefined },
    { id: "S3", name: "three", cwd: "/z", workspace: "W", status: undefined, title: undefined, overlay: false, surface: "surface:S3:left" },
    // the split pane is a session of its own, `<id>:right`, with the status agterm says is its
    { id: "S3:right", name: "three (right)", cwd: "/z", workspace: "W", status: "active", title: undefined, overlay: false, surface: "surface:S3:right", atShell: true },
  ]);
});

test("a split session's panes say whether they work, by agterm's activePanes; an agterm without it says nothing", async () => {
  const f = fakeAgtermctl();
  const s = { id: "S3", name: "three", status: "active", statusPane: "right", hasSplit: true, activePanes: ["right"] };
  const works = async (node: object) => {
    f.set("tree", JSON.stringify({ result: { tree: { workspaces: [{ name: "W", sessions: [node] }] } } }));
    return (await realAgterm(f.bin).tree()).map((x) => [x.id, x.split]);
  };
  assert.deepEqual(await works(s), [["S3", { working: false, blocked: false }], ["S3:right", { working: true, blocked: false }]]);
  assert.deepEqual(await works({ ...s, status: "blocked", statusPane: "left" }), [["S3", { working: false, blocked: true }], ["S3:right", { working: true, blocked: true }]]);
  assert.deepEqual(await works({ ...s, activePanes: undefined }), [["S3", undefined], ["S3:right", undefined]]);
  assert.deepEqual(await works({ ...s, hasSplit: false }), [["S3", undefined]]);
});

test("a failing agtermctl rejects with its stderr", async () => {
  const f = fakeAgtermctl();
  process.env.FAKE_FAIL = "1";
  try {
    await assert.rejects(realAgterm(f.bin).type("S1", "x"), /agtermctl session type: boom/);
  } finally {
    delete process.env.FAKE_FAIL;
  }
});

const NASTY = `it's \`flow show\` "now" $HOME ▶ \\n end`;

test("shq survives quotes, backticks, dollars and backslashes", () => {
  assert.equal(execFileSync("/bin/sh", ["-c", `printf %s ${shq(NASTY)}`], { encoding: "utf8" }), NASTY);
});

test("agentLine hands the prompt to the agent as one verbatim argument", () => {
  assert.equal(execFileSync("/bin/sh", ["-c", agentLine("printf [%s]", NASTY)], { encoding: "utf8" }), `[${NASTY}]`);
});

test("expandHome", () => {
  assert.equal(expandHome("~/a", "/h"), "/h/a");
  assert.equal(expandHome("~", "/h"), "/h");
  assert.equal(expandHome("/abs", "/h"), "/abs");
});

test("cursorColumn reads a surface's caret column", async () => {
  const f = fakeAgtermctl();
  assert.equal(await realAgterm(f.bin).cursorColumn("surface:S1:left"), 7);
  assert.match(f.calls(), /\[surface\]\[cursor\]\[--target\]\[surface:S1:left\]\[--json\]/);
});

test("agtermctl exiting before it reads its stdin (EPIPE) is no crash", async () => {
  // `true` never reads stdin; a big write hits a closed pipe
  await realAgterm("/usr/bin/true", 0).press("S1", "x".repeat(4_000_000));
  await realAgterm("/usr/bin/true", 0).type("S1", "y".repeat(4_000_000));
});

test("userInput: the caret past the prompt is a draft; no surface, no answer or no such session holds", async () => {
  const f = fakeAgtermctl();
  assert.equal(await realAgterm(f.bin).userInput("S1"), "draft"); // column 7
  assert.equal(await realAgterm(f.bin).userInput("S2"), "unclear"); // no left surface: nothing was read
  assert.equal(await realAgterm(f.bin).userInput("S9"), "missing");
  process.env.FAKE_FAIL = "1";
  try {
    assert.equal(await realAgterm(f.bin).userInput("S1"), "unreachable");
  } finally {
    delete process.env.FAKE_FAIL;
  }
  f.set("nocursor", ""); // the list came, the caret did not
  assert.equal(await realAgterm(f.bin).userInput("S1"), "unreachable");
});

// Live on 2027-01-01: a hidden split pane agterm had not drawn since its restart gives no caret until it is shown.
test("userInput: a pane not drawn yet is read through its zmx daemon; with no reading at all it holds the line", async () => {
  const f = fakeAgtermctl();
  f.set("undrawn", "");
  assert.equal(await realAgterm(f.bin).userInput("S1"), "unclear");
  await withDaemon(async (d, g) => {
    g.set("undrawn", "");
    d.set(["codex", "› "], 2, 1);
    assert.equal(await realAgterm(g.bin, 0).userInput("S4"), null);
    d.set(["codex", "› a note"], 8, 1);
    assert.equal(await realAgterm(g.bin, 0).userInput("S4"), "draft");
  });
});

test("a session agterm lists without a surface holds its line until its input can be read, then gets it once", async () => {
  await withDaemon(async (d, g) => {
    const bare = JSON.parse(TREEZ);
    delete bare.result.tree.workspaces[0].sessions[0].surfaces[0].id; // the pane is known, its surface is not
    g.set("tree", JSON.stringify(bare));
    d.set(["codex", "› a note"], 8, 1);
    assert.equal(await realAgterm(g.bin, 0).userInput("S4"), "draft");
    d.set(["codex", "› "], 2, 1);
    assert.equal(await realAgterm(g.bin, 0).userInput("S4"), null);

    delete bare.result.tree.workspaces[0].sessions[0].surfaces; // nothing to read at all
    g.set("tree", JSON.stringify(bare));
    const agterm = new FakeAgterm().addSession("S4");
    agterm.userInput = (s) => realAgterm(g.bin, 0).userInput(s);
    const { f } = await startFlowd(makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n") }), { agterm });
    await f.submit({ type: "run.start", data: { process: "p", bind: { pm: "S4" } }, source: "test" });
    await settle(f);
    await settle(f);
    assert.deepEqual(agterm.typed(), []);
    g.set("tree", TREEZ);
    d.set(box(G), 2, 2);
    await settle(f);
    await settle(f);
    assert.equal(agterm.typed().length, 1);
    await f.close();
  });
});

test("type presses no second Enter after a paste into a box it cannot read for sure", async () => {
  // the caret off the screen: nothing read; the caret hidden: text, and no telling whose
  for (const [row, visible] of [[-1, 1], [2, 0]]) await withDaemon(async (d, f) => {
    d.set(box(G + "first", "  second"), 2, row, visible);
    const a = realAgterm(f.bin, 0);
    assert.equal(await a.userInput("S4"), "unclear");
    await a.type("S4", "first\nsecond");
    assert.equal(f.calls().split("[session][type][--stdin][--target][S4]<\n>").length - 1, 1, f.calls());
  });
});

test("type presses no second Enter after a paste over a page, without an answer, or in a session that is gone", async () => {
  for (const set of [(f: ReturnType<typeof fakeAgtermctl>) => f.set("tree", TREE4.replace('"cwd":"/w"', '"cwd":"/w","overlay":true')),
    (f: ReturnType<typeof fakeAgtermctl>) => { f.set("tree", TREE4); f.set("nocursor", ""); },
    (f: ReturnType<typeof fakeAgtermctl>) => f.set("tree", TREE4.replace('"S4"', '"S9"'))]) {
    const f = fakeAgtermctl();
    set(f);
    await realAgterm(f.bin, 0).type("S4", "one\ntwo");
    assert.equal(f.calls().split("[session][type][--stdin][--target][S4]<\n>").length - 1, 1, f.calls());
  }
});

test("a split pane is addressed as <session>:right: typing, reading, keys and focus go to that pane", async () => {
  const f = fakeAgtermctl();
  const a = realAgterm(f.bin, 0, f.bin);
  await a.type("S3:right", "hi");
  await a.press("S3:right", "\r");
  await a.text("S3:right");
  await a.focus("S3:right");
  const T = "[session][type][--stdin][--target][S3][--pane][right]";
  // after "hi" the pane's state is read back (mid-turn here, so no second Enter); the rest is as before
  assert.equal(f.calls().replace(/^\[(window|tree|surface)\][^\n]*\n/gm, ""), `${T}<hi>\n${T}<\n>\n${T}<\r>\n[session][text][--target][S3][--pane][right]\n[session][select][--target][S3]\n[session][focus][split][--target][S3]\n[-a][agterm]\n`);
});

test("spawnBeside opens the split, waits for its settled prompt, types the agent's command, sees it start", async () => {
  const f = fakeAgtermctl();
  const id = await realAgterm(f.bin, 0, f.bin, 1).spawnBeside({ cwd: "/w", spawn: "codex", prompt: "x", workspace: "W", name: "n" }, "S3");
  assert.equal(id, "S3:right");
  const T = "[session][type][--stdin][--target][S3][--pane][right]";
  const calls = f.calls().split("\n").filter(Boolean);
  assert.equal(calls[0], "[session][split][on][--target][S3]");
  // the prompt is read twice, the same both times, before anything is typed
  const typed = calls.indexOf(`${T}<cd '/w' && /bin/zsh -lc 'codex '\\''x'\\'''>`);
  assert.ok(typed > 0, calls.join("\n"));
  assert.equal(calls.slice(0, typed).filter((c) => c === "[session][text][--target][S3][--pane][right]").length, 2);
  assert.equal(calls[typed + 1], `${T}<`);
  assert.equal(calls.at(-1), "[tree][--json]");
});

test("spawnBeside fails when the agent never starts in the split", async () => {
  const f = fakeAgtermctl();
  process.env.FAKE_STUCK = "1";
  try {
    await assert.rejects(realAgterm(f.bin, 0, f.bin, 1).spawnBeside({ cwd: "/w", spawn: "codex", prompt: "x", workspace: "W", name: "n" }, "S3"),
      /the agent did not start in the split pane of S3/);
  } finally {
    delete process.env.FAKE_STUCK;
  }
});

// Seen live: a split session's main pane read without --pane gave the focused split's screen.
test("text of a main pane names the pane: agterm would read whichever pane has focus", async () => {
  const f = fakeAgtermctl();
  await realAgterm(f.bin).text("S1");
  assert.equal(f.calls(), "[session][text][--target][S1][--pane][left]\n");
});


const LINE = "▶ flow: step b · p#1 it.1 — run `flow show` for the instructions";
const RULE = "─".repeat(40);
const claude = (input: string) => `some history\n${RULE}\n❯ ${input}\n${RULE}\n  ? for shortcuts\n`;
const TREE4 = JSON.stringify({ ok: true, result: { tree: { workspaces: [{ name: "W", sessions: [{ id: "S4", name: "four", cwd: "/w", surfaces: [{ id: "surface:S4:left", kind: "left" }] }] }] } } });
const enters = (calls: string) => calls.split("\n").filter((l) => l === "[session][type][--stdin][--target][S4]<").length;
async function typeOne(setup: (f: ReturnType<typeof fakeAgtermctl>) => void) {
  const f = fakeAgtermctl();
  f.set("tree", TREE4);
  setup(f);
  await realAgterm(f.bin, 0).type("S4", LINE);
  return f.calls().split("[session][type][--stdin][--target][S4]<\n>").length - 1;
}

// One line typed into an open session (the step lines, reminders): its Enter can be dropped by a busy
// terminal, and nothing but the start watch noticed. Enter again only on seeing flowd's own line there.
test("one line: a dropped first Enter is pressed again once the composer is seen to hold that very line", async () => {
  assert.equal(await typeOne((f) => { f.set("screen.1", claude(LINE)); f.set("col.1", "40"); f.set("screen.2", claude("")); f.set("col.2", "2"); }), 2);
  // never more than two more, however long it stays
  assert.equal(await typeOne((f) => { f.set("screen", claude(LINE)); f.set("col", "40"); }), 3);
});

test("one line: no second Enter when the first was taken, a person's text is there, or the state cannot be told", async () => {
  // taken: the composer is empty, the caret at the prompt (a greyed suggestion may show)
  assert.equal(await typeOne((f) => { f.set("screen", claude("")); f.set("col", "2"); }), 1);
  assert.equal(await typeOne((f) => { f.set("screen", claude("Try \"fix lint errors\"")); f.set("col", "2"); }), 1);
  // a person typed after the Enter landed: their draft, not flowd's line
  assert.equal(await typeOne((f) => { f.set("screen", claude("my own note")); f.set("col", "13"); }), 1);
  // the line is in the history above an empty composer, the caret past the prompt by a stray key
  assert.equal(await typeOne((f) => { f.set("screen", `> ${LINE}\n${claude("x")}`); f.set("col", "3"); }), 1);
  // the caret cannot be read, the screen is no composer, the turn has started, the session is gone
  assert.equal(await typeOne((f) => { f.set("screen", claude(LINE)); f.set("nocursor", ""); }), 1);
  assert.equal(await typeOne((f) => { f.set("screen", `~/w\n❯ ${LINE}\n`); f.set("col", "40"); }), 1);
  assert.equal(await typeOne((f) => { f.set("screen", claude(LINE)); f.set("col", "40"); f.set("tree", TREE4.replace('"cwd":"/w"', '"cwd":"/w","status":"active"')); }), 1);
  assert.equal(await typeOne((f) => { f.set("screen", claude(LINE)); f.set("col", "40"); f.set("tree", TREE4.replace('"S4"', '"S9"')); }), 1);
});


// Seen live: a long draft already in the composer, the caret at the start of one of its wrapped lines
// (column 2, as an empty input's): the column alone let flowd type its line into the draft.
test("userInput: a draft that wraps holds the line even with the caret at a line's start; a greyed suggestion does not", async () => {
  const input = async (screen: string, col: string) => {
    const f = fakeAgtermctl();
    f.set("tree", TREE4);
    f.set("screen", screen);
    f.set("col", col);
    return realAgterm(f.bin, 0).userInput("S4");
  };
  const long = "please also check the reviewer's last comment about the retry loop, and keep the old flag";
  assert.equal(await input(`${RULE}\n❯ ${long.slice(0, 40)}\n  ${long.slice(40)}\n${RULE}\n`, "2"), "draft");
  assert.equal(await input(`${RULE}\n❯ first line of a note\n  \n${RULE}\n`, "2"), "draft");
  assert.equal(await input(claude('Try "fix lint errors"'), "2"), null);
  assert.equal(await input(claude(""), "2"), null);
  assert.equal(await input(claude("short"), "7"), "draft");
});


// The pane's own zmx daemon gives the input box with its attributes and the caret's row: a suggestion is
// dim, typed text is not. A fake daemon here: `screen` and `history --vt --screen` answer from files.
const VRULE = "\x1b[0m\x1b[38;2;136;136;136m" + "─".repeat(60);
const G = "\x1b[38;2;153;153;153m❯ \x1b[0m";
const DIMT = (s: string) => `\x1b[2m${s}\x1b[0m`;
function fakePaneDaemon(paneID: string) {
  const root = mkdtempSync(join(tmpdir(), "flows-azmx-"));
  const dir = join(root, "agterm-zmx-test");
  mkdirSync(dir);
  writeFileSync(join(dir, `agterm-${paneID.replace(/-/g, "").toLowerCase()}`), "");
  const bin = join(root, "zmx");
  writeFileSync(bin, `#!/bin/sh
case "$1" in
  screen) cat '${root}/screen' ;;
  history) cat '${root}/vt' ;;
esac
`);
  chmodSync(bin, 0o755);
  return { root, bin, set: (rows: string[], col: number, row: number, visible = 1) => {
    writeFileSync(join(root, "vt"), rows.join("\n") + "\n");
    writeFileSync(join(root, "screen"), `1 80 ${rows.length} ${col} ${row} ${visible}\n` + rows.map(() => "").join("\n") + "\n");
  } };
}
const TREEZ = JSON.stringify({ ok: true, result: { tree: { workspaces: [{ name: "W", sessions: [{ id: "S4", name: "four", cwd: "/w",
  surfaces: [{ id: "surface:S4:left", kind: "left", backedByZmx: true, paneID: "AB-CD" }] }] }] } } });
async function withDaemon<T>(fn: (d: ReturnType<typeof fakePaneDaemon>, f: ReturnType<typeof fakeAgtermctl>) => Promise<T>): Promise<T> {
  const d = fakePaneDaemon("AB-CD");
  const f = fakeAgtermctl();
  f.set("tree", TREEZ);
  const saved = [process.env.FLOWS_AGTERM_ZMX, process.env.FLOWS_AGTERM_ZMX_ROOT];
  process.env.FLOWS_AGTERM_ZMX = d.bin;
  process.env.FLOWS_AGTERM_ZMX_ROOT = d.root;
  try {
    return await fn(d, f);
  } finally {
    [process.env.FLOWS_AGTERM_ZMX, process.env.FLOWS_AGTERM_ZMX_ROOT] = saved;
    if (saved[0] === undefined) delete process.env.FLOWS_AGTERM_ZMX;
    if (saved[1] === undefined) delete process.env.FLOWS_AGTERM_ZMX_ROOT;
  }
}
const box = (...rows: string[]) => ["history", VRULE, ...rows, VRULE, "  footer"]; // the box's first row is 2

test("with the pane's attributes: a one-row draft with the caret at its start holds the line; a wrapped suggestion does not", async () => {
  const input = (rows: string[], col: number, row: number, visible = 1) => withDaemon(async (d, f) => {
    d.set(rows, col, row, visible);
    return realAgterm(f.bin, 0).userInput("S4");
  });
  assert.equal(await input(box(G + "fix the flag too"), 2, 2), "draft"); // Ctrl-A: the column alone read it empty
  assert.equal(await input(box(G + "a long draft that", "  wraps on"), 2, 3), "draft");
  assert.equal(await input(box(G + DIMT("Try running the tests and"), "  " + DIMT("fix what fails")), 2, 2), null);
  assert.equal(await input(box(G), 2, 2), null);
  const preview = ["╭────✕─╮", "│  ❯ Plan                                         │", "│    type to comment · ↑/↓ to move · esc to go back │", "╰──────╯"];
  assert.equal(await input([...preview, ...box(G)], 3, 1), "preview"); // past column 2, and no draft
  assert.equal(await input(box(G + DIMT("Try this")), 2, 2, 0), "unclear"); // the caret hidden
});

test("with the pane's attributes: Enter again only for a draft that is exactly flowd's line", async () => {
  const enters = (rows: string[], col: number) => withDaemon(async (d, f) => {
    d.set(rows, col, 2);
    await realAgterm(f.bin, 0).type("S4", LINE);
    return f.calls().split("[session][type][--stdin][--target][S4]<\n>").length - 1;
  });
  assert.equal(await enters(box(G + LINE), 2 + LINE.length), 3); // stays there: two more, no more
  assert.equal(await enters(box(G + LINE.replace("step b", "step  b")), 2 + LINE.length), 1); // spaces count
  assert.equal(await enters(box(G + DIMT(LINE)), 2), 1); // the same words, dim: a suggestion
  assert.equal(await enters(box(G), 2), 1);
});


test("inputBox through the pane's zmx daemon: the draft, its caret, whether the caret is at its end; an overlay reads nothing", async () => {
  const read = (rows: string[], col: number, row: number, overlay = false) => withDaemon(async (d, f) => {
    d.set(rows, col, row);
    if (overlay) f.set("tree", TREEZ.replace('"cwd":"/w"', '"cwd":"/w","overlay":true'));
    return realAgterm(f.bin, 0).inputBox!("S4");
  });
  assert.deepEqual(await read(box(G + "a note", "  more"), 6, 3), { state: "draft", rows: ["a note", "more"], caret: [6, 3], atEnd: true });
  assert.equal((await read(box(G + "a note", "  more"), 2, 2))!.atEnd, false);
  assert.equal(await read(box(G + "a note"), 8, 2, true), null);
});

/** An agtermctl for reviews: logs its directory and arguments, answers from the environment. */
function fakeReviews(body: string) {
  const dir = mkdtempSync(join(tmpdir(), "flows-review-"));
  const bin = join(dir, "agtermctl"), log = join(dir, "log");
  writeFileSync(bin, `#!/bin/sh
case "$1" in tree) echo '{"result":{"tree":{"workspaces":[{"sessions":[{"id":"S1"},{"id":"S3","hasSplit":true}]}]}}}'; exit 0 ;; window) exit 1 ;; esac
{ pwd; printf '[%s]' "$@"; echo; } >> '${log}'
${body}
`);
  chmodSync(bin, 0o755);
  return { a: realAgterm(bin, 0), dir, last: () => readFileSync(log, "utf8").trim().split("\n").slice(-2) };
}

test("a review opens over the agent's own pane, a diff in its directory with paths after --", async () => {
  const f = fakeReviews("echo 4C16-A");
  assert.equal(await f.a.openReview!("S1", { title: "-x", file: "/p.md", cards: "/c.json" }), "4C16-A");
  assert.equal(f.last()[1], "[review][open][--target][S1][--title=-x][--cards][/c.json][/p.md]");
  await f.a.openReview!("S3", { title: "t", file: "/p.md" });
  assert.equal(f.last()[1], "[review][open][--target][S3][--pane][left][--title=t][/p.md]");
  await f.a.openReview!("S3:right", { title: "t", diff: { cwd: f.dir, revs: ["main", "HEAD"], paths: ["src"] } });
  assert.equal(f.last()[1], "[review][open][--target][S3][--pane][right][--title=t][--diff][main][HEAD][--][src]");
  assert.ok(f.last()[0].endsWith(f.dir));
  await assert.rejects(fakeReviews("echo \"Error: 3 unexpected arguments: 'review'\" >&2; exit 64").a.openReview!("S1", { title: "t", file: "/p" }), /update agterm/);
});

test("a review's end: submitted, cancelled, unknown to agterm; anything else is no end", async () => {
  const end = (body: string) => fakeReviews(body).a.reviewResult!("R", new AbortController().signal);
  assert.deepEqual(await end(`echo '{"outcome":"submitted","by":"user","notes":[{"text":"n"}]}'`), { outcome: "submitted", by: "user", notes: [{ text: "n" }], replies: [] });
  assert.deepEqual(await end(`echo '{"outcome":"cancelled","by":"user"}'; exit 2`), { outcome: "cancelled" });
  assert.deepEqual(await end(`echo '{"outcome":"submitted"}'; exit 2`), { outcome: "cancelled" });
  assert.deepEqual(await end("echo 'error: review.result: no such review: R' >&2; exit 1"), { outcome: "lost" });
  await assert.rejects(end("echo 'cannot connect' >&2; exit 1"), /cannot connect/);
  await assert.rejects(end("echo oops"), /not JSON/);
  await assert.rejects(end("echo '{}'"), /unknown outcome/);
  const stop = new AbortController();
  const p = fakeReviews("exec sleep 5").a.reviewResult!("R", stop.signal);
  stop.abort();
  await assert.rejects(p);
});

test("a banner goes to the session, a split pane's to its session; only a repeat that macOS showed plays a sound", async () => {
  const asked: string[] = [];
  const banner = (answer: string, shown: boolean | null = true) => {
    const dir = mkdtempSync(join(tmpdir(), "flows-banner-"));
    const log = join(dir, "log"), bin = join(dir, "bin");
    writeFileSync(bin, `#!/bin/sh\n{ printf '[%s]' "$@"; echo; } >> '${log}'\n${answer}\n`);
    chmodSync(bin, 0o755);
    return { a: realAgterm(bin, 0, "open", 200, bin, async (s) => { asked.push(s); return shown; }), log: () => readFileSync(log, "utf8") };
  };
  const ok = banner(`echo '{"ok":true,"result":{"id":"S3"}}'`);
  assert.equal(await ok.a.notify!("S3:right", { title: "The thing", body: "-x?", sound: false }), true);
  assert.equal(ok.log(), "[notify][--json][--target][S3][--title=The thing][--][-x?]\n");
  assert.equal(await ok.a.notify!("S1", { title: "t", body: "b", sound: true }), true);
  assert.match(ok.log(), /\n\[\/System\/Library\/Sounds\/Glass\.aiff\]\n$/);

  assert.deepEqual(asked, ["S3", "S1"]);

  // a Focus mode, or nobody can tell: the reason is thrown, for flowd's log
  for (const [shown, why] of [[false, /macOS muted it/], [null, /did not say/]] as const) {
    const quiet = banner(`echo '{"ok":true}'`, shown);
    await assert.rejects(quiet.a.notify!("S1", { title: "t", body: "b", sound: true }), why);
    assert.doesNotMatch(quiet.log(), /Glass/);
  }

  const off = banner(`echo '{"ok":true,"result":{"text":"badge updated, but \\"Show notification banners\\" is off, so no banner was posted"}}'`);
  assert.equal(await off.a.notify!("S1", { title: "t", body: "b", sound: true }), false);
  assert.doesNotMatch(off.log(), /Glass/);
  assert.equal(await banner(`echo '{"ok":true,"result":{"text":"badge updated, but the session is snoozed here, so nothing was delivered on this host"}}'`).a.notify!("S1", { title: "t", body: "b", sound: false }), false);
  await assert.rejects(banner("echo 'no such session' >&2; exit 1").a.notify!("S1", { title: "t", body: "b", sound: false }), /no such session/);
});

const URL_ = "http://127.0.0.1:7420/";
const PAGE = { pane: "left", url: URL_, states: ["loaded"] };
const over = { htmlOverlays: [PAGE], paneOverlays: ["left"] };
const HUB = { id: "HUB", name: "hub" };
const HIDDEN = { snoozeEffectiveUntil: 4_102_444_800, snoozeWake: "while-blocked" };
const SNOOZE = 'call session.snooze --target R --args {"until":4102444800,"wake":"while-blocked"}';
const OPEN = `session overlay open --url ${URL_} --pane left --js --persistent --chromeless --file-drops --target NEW`;
const top = (...sessions: object[]) => ({ name: "", sessions });
const space = (...sessions: object[]) => ({ name: "Tasks", sessions });
/** pinPage against a fake agterm in this state; `adopted` is what flowd was told */
function sidebar(state: FakeState, row: string | null = null, o: { url?: string; waitMs?: number; adopt?: () => Promise<void> } = {}) {
  const f = fakeSidebar(state), adopted: string[] = [];
  const pin = (known = row) => pinPage({ session: "R", name: "Router" }, o.url ?? "http://127.0.0.1:7420",
    { row: known, adopt: o.adopt ?? (async (id) => { adopted.push(id); }), ctl: f.ctl, socket: "/s k", pollMs: 1, waitMs: o.waitMs ?? 10_000 });
  return { ...f, pin, adopted };
}

test("pinPage makes a row of its own, first, with the page over it, and hides the router", async () => {
  const f = sidebar({ spaces: [top(HUB), space({ id: "A" }, { id: "R", name: "Router" })] });
  assert.equal(await f.pin(), "hidden");
  assert.deepEqual(f.acts(), ["session new", "session move --before HUB --target NEW", OPEN, SNOOZE]);
  assert.deepEqual(f.adopted, ["NEW"]);
  assert.ok(f.all().every((a) => a.slice(-2).join() === "--socket,/s k"), "every call goes to the agterm that asked");
  const made = f.all().find((a) => a[1] === "new")!;
  assert.deepEqual(made.slice(2, 9), ["--window", "W1", "--workspace", "root", "--no-select", "--name", "flows"]);
});

test("pinPage takes an older flows' page off the router, which keeps its session, and the person stays on the page", async () => {
  const f = sidebar({ spaces: [top({ id: "R", name: "flows", active: true, ...over }, HUB)] });
  assert.equal(await f.pin(), "hidden");
  assert.deepEqual(f.acts(), ["session new", "session move --before R --target NEW", OPEN,
    "session select --target NEW", "session overlay close --pane left --target R", "session rename Router --target R", SNOOZE]);
  const { name, htmlOverlays } = f.session("R");
  assert.deepEqual([name, htmlOverlays, f.session("NEW").active], ["Router", undefined, true]);
});

test("pinPage changes nothing when all is in place, and puts back only what is not", async () => {
  const all = (row: object = {}, router: object = {}) => ({ spaces: [top({ id: "ROW", name: "flows", ...over, ...row }, HUB), space({ id: "R", name: "Router", ...HIDDEN, ...router })] });
  const still = sidebar(all(), "ROW");
  assert.equal(await still.pin(), "hidden");
  assert.deepEqual([still.acts(), still.adopted], [[], []]);
  const hidden = sidebar(all({ hiddenOverlays: ["left"], name: "x" }), "ROW");
  await hidden.pin();
  assert.deepEqual(hidden.acts(), ["session rename flows --target ROW", "session overlay show --pane left --target ROW"]);
  // agterm starts without the page; the router was opened, which ends its snooze
  const fresh = sidebar(all({ htmlOverlays: [], paneOverlays: [] }, { snoozeEffectiveUntil: undefined, snoozeWake: undefined }), "ROW");
  await fresh.pin();
  assert.deepEqual(fresh.acts(), [OPEN.replace("NEW", "ROW"), SNOOZE]);
  const closed = sidebar({ spaces: [top(HUB), space({ id: "R", name: "Router", ...HIDDEN })] }, "ROW");
  await closed.pin();
  assert.deepEqual([closed.acts(), closed.adopted], [["session new", "session move --before HUB --target NEW", OPEN], ["NEW"]]);
});

test("pinPage asks for dropped files only where agterm gives them: a page served from this machine", async () => {
  const url = "http://192.168.1.20:7420/";
  const f = sidebar({ spaces: [top(), space({ id: "R", name: "Router" })] }, null, { url });
  await f.pin();
  assert.ok(f.acts().includes(`session overlay open --url ${url} --pane left --js --persistent --target NEW`), f.acts().join("\n"));
});

test("pinPage never hides a question of the router's: asked before, on a repeat, or as it is being hidden", async () => {
  const before = sidebar({ spaces: [top({ id: "R", name: "flows", status: "blocked", ...over })] });
  assert.equal(await before.pin(), "asking");
  assert.deepEqual([before.acts().at(-1), before.session("R").snoozeEffectiveUntil], ["session rename Router --target R", undefined]);
  const again = sidebar({ spaces: [top({ id: "ROW", name: "flows", ...over }), space({ id: "R", name: "Router", status: "blocked", active: true, ...HIDDEN, snoozeShowing: true })] }, "ROW");
  assert.equal(await again.pin(), "hidden");
  assert.deepEqual([again.acts(), again.session("R").snoozeShowing, again.session("R").active], [[], true, true], "whoever is answering is left there");
  const between = sidebar({ spaces: [top({ id: "ROW", name: "flows", ...over }), space({ id: "R", name: "Router" })], afterSnooze: { status: "blocked" } }, "ROW");
  assert.equal(await between.pin(), "asking");
  assert.deepEqual([between.acts(), between.session("R").snoozeEffectiveUntil], [[SNOOZE, "session unsnooze --target R"], undefined]);
});

test("pinPage leaves whoever put the page aside to answer the router where they are", async () => {
  const aside = (status: string) => ({ spaces: [top({ id: "R", name: "flows", active: true, status, hiddenOverlays: ["left"], ...over })] });
  const asked = sidebar(aside("blocked"));
  assert.equal(await asked.pin(), "asking");
  assert.ok(!asked.acts().some((a) => a.startsWith("session select")), asked.acts().join("\n"));
  const { active, htmlOverlays, name } = asked.session("R");
  assert.deepEqual([active, htmlOverlays, name], [true, undefined, "Router"]);
  // nothing asked: the router goes out of sight, so they go to the page, and back if it asks just then
  const quiet = sidebar(aside("completed"));
  assert.equal(await quiet.pin(), "hidden");
  assert.deepEqual([quiet.acts().slice(-2), quiet.session("NEW").active], [["session select --target NEW", SNOOZE], true]);
  const between = sidebar({ ...aside("active"), afterSnooze: { status: "blocked" } });
  assert.equal(await between.pin(), "asking");
  assert.equal(between.session("R").active, true);
});

test("pinPage leaves something else over its row alone, and the router in sight when it fails", async () => {
  for (const other of [{ htmlOverlays: [{ ...PAGE, url: "http://localhost:3000/" }], paneOverlays: ["left"] }, { paneOverlays: ["left"] }, { overlay: true }]) {
    const taken = sidebar({ spaces: [top({ id: "ROW", name: "flows", ...other }), space({ id: "R" })] }, "ROW");
    await assert.rejects(taken.pin(), /something else is open over the flows row: close it/);
    assert.deepEqual(taken.acts(), []);
  }
  const again = sidebar({ spaces: [top(), space({ id: "R" })], page: ["loading", "failed", "loading", "loaded"] });
  await again.pin();
  assert.equal(again.acts().filter((a) => a.startsWith("session overlay reload")).length, 1);
  for (const [page, why] of [["failed", /the flows page did not load: refused/], ["loading", /the flows page did not load: /]] as const) {
    const dead = sidebar({ spaces: [top(), space({ id: "R" })], page: [page] }, null, { waitMs: page === "loading" ? 1 : 10_000 });
    await assert.rejects(dead.pin(), why);
    assert.equal(dead.session("R").snoozeEffectiveUntil, undefined);
  }
});

test("pinPage makes no row where the router is not, and closes one flowd does not take", async () => {
  const elsewhere = sidebar({ spaces: [top(HUB)] });
  await assert.rejects(elsewhere.pin(), /the router's session R is not open in agterm/);
  assert.deepEqual([elsewhere.acts(), elsewhere.adopted], [[], []]);
  const refused = sidebar({ spaces: [top(), space({ id: "R" })] }, null, { adopt: async () => { throw new Error("flowd sees no session NEW in its agterm"); } });
  await assert.rejects(refused.pin(), /flowd sees no session NEW/);
  assert.deepEqual(refused.acts(), ["session new", "session close --target NEW"]);
  await assert.rejects(sidebar({ spaces: [top(HUB), space({ id: "R" })], fail: ["session move"] }).pin(), /boom/);
});

test("pinPage never closes, restarts or types into the router", async () => {
  const f = sidebar({ spaces: [top({ id: "R", name: "flows", ...over })] });
  await f.pin();
  await f.pin("NEW");
  const on = f.all().filter((a) => a[a.indexOf("--target") + 1] === "R").map((a) => a.slice(0, 2).join(" "));
  assert.deepEqual([...new Set(on)], ["session overlay", "session rename", "call session.snooze"]);
  assert.ok(f.all().every((a) => !["close", "restart", "type"].includes(a[1])));
});

test("the row's dot, and when the person was last on it", async () => {
  const f = fakeAgtermctl();
  f.set("tree", JSON.stringify({ result: { tree: { workspaces: [top({ id: "ROW", name: "flows", status: "blocked", lastSelectedAt: 12.5 }, { id: "B" })] } } }));
  const [row, other] = await realAgterm(f.bin).tree();
  assert.deepEqual([row.status, row.lastSelected, other.lastSelected], ["blocked", 12_500, undefined]);
  const g = sidebarProgram({ spaces: [top({ id: "ROW" })] });
  for (const s of ["blocked", "completed", "idle"] as const) await realAgterm(g.bin).setStatus!("ROW", s);
  assert.deepEqual(g.acts(), ["session status blocked --target ROW", "session status completed --auto-reset --target ROW", "session status idle --target ROW"]);
});

test("userInput: a page over the left pane holds no line, one over the whole session does", async () => {
  const f = fakeAgtermctl();
  const tree = (o: object) => f.set("tree", JSON.stringify({ result: { tree: { workspaces: [top({ id: "R", name: "flows", surfaces: [{ id: "surface:R:left", kind: "left" }], ...o })] } } }));
  f.set("col", "2");
  tree({ overlay: false, paneOverlays: ["left"], htmlOverlays: [PAGE] });
  assert.equal(await realAgterm(f.bin).userInput("R"), null);
  tree({ overlay: true });
  assert.equal(await realAgterm(f.bin).userInput("R"), "covered");
});
