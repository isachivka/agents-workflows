import { test } from "node:test";
import assert from "node:assert/strict";
import { cells, readDraftBox, readInput, sameLine, shrankFromEnd } from "../src/input.ts";

// rows as `zmx history --vt --screen` gives them (seen on a live Claude Code pane, 2026-12-10)
const RULE = "\x1b[0m\x1b[38;2;136;136;136m" + "─".repeat(60);
const DIM = "\x1b[2m", OFF = "\x1b[0m", GREY = "\x1b[38;2;153;153;153m";
const screen = (...input: string[]) => ["history line", "\x1b[0m" + GREY + "❯ " + OFF + "an old prompt", "", RULE, ...input, RULE, "  footer"];
// the box's first row is index 4 in these screens
const at = (rows: string[], col: number, row: number, visible = true) => readInput(rows, col, row, visible);

test("cells: SGR dim on and off, extended colours are not dim, a cursor-forward is spaces", () => {
  assert.deepEqual(cells(`a${DIM}b${OFF}c`).map((x) => [x.c, x.dim]), [["a", false], ["b", true], ["c", false]]);
  assert.deepEqual(cells(`${GREY}x\x1b[38;5;2my`).map((x) => x.dim), [false, false]);
  assert.equal(cells("\x1b[2Cz").map((x) => x.c).join(""), "  z");
});

test("an empty box, a suggestion (dim, one row or wrapped) with the caret at its start", () => {
  assert.equal(at(screen(GREY + "❯ " + OFF), 2, 4).state, "empty");
  assert.equal(at(screen(GREY + "❯ " + OFF + DIM + 'Try "fix lint errors"' + OFF), 2, 4).state, "placeholder");
  // a narrow pane wraps a suggestion: still dim on every row, the caret at its start
  assert.equal(at(screen(GREY + "❯ " + OFF + DIM + "Try running the tests" + OFF, "  " + DIM + "and fix what fails" + OFF), 2, 4).state, "placeholder");
});

test("a draft: plain text, wherever the caret is in it — at its start, on a wrapped row, on an empty row", () => {
  const long = [GREY + "❯ " + OFF + "please also check the reviewer's last", "  comment about the retry loop"];
  assert.equal(at(screen(...long), 2, 4).state, "draft"); // the caret moved to the start (Ctrl-A)
  assert.equal(at(screen(...long), 2, 5).state, "draft"); // the caret at a wrapped row's start
  const r = at(screen(GREY + "❯ " + OFF + "first line", "  "), 2, 5);
  assert.deepEqual([r.state, r.rows], ["draft", ["first line", ""]]);
});

// Claude Code 2.1.358's preview of a file it wrote, in its two places (seen live, 2027-01-02)
const PROMPT = [RULE, GREY + "❯ " + OFF, RULE, "  footer"];
const above = (keys: string, ...rows: string[]) => ["⏺ The plan is in the sidebar.", "╭" + "─".repeat(50) + "✕─╮", ...rows.map((r) => `│${r.padEnd(52)}│`), `│    ${keys.padEnd(48)}│`, "╰" + "─".repeat(52) + "╯", ...PROMPT];
const beside = (keys: string, ...rows: string[]) => [...rows.map((r, i) => `${(i === 1 ? "❯ an old prompt" : "").padEnd(30)}│${r.padEnd(40)}`), `${"✻ Baked for 15s".padEnd(30)}│   ${keys}`, ...PROMPT];

test("a file preview with the caret in it is neither a draft nor an input box; Escape leaves it unless a comment is begun", () => {
  const box = above("[ Start ]  type to comment · ↑/↓ to move · esc to go back", "    Plan: a to-do page", "  ❯ ", "    Steps");
  assert.deepEqual([at(box, 3, 3).state, at(box, 3, 3).leave], ["preview", true]);
  const side = beside("[ Start ]  type to comment · esc to go back", "   Plan: a to-do page", " ❯ Assumptions", "   Steps");
  assert.deepEqual([at(side, 32, 1).state, at(side, 32, 1).leave], ["preview", true]);
  assert.equal(at(side, 32, 1, false).leave, false); // the caret hidden: not sure
  for (const [s, col, row] of [
    [above("esc to cancel", "  ❯ Plan: a to-do page", "    ▎ > hello note  ⏎ send", "    Steps"), 19, 3],
    [beside("esc to cancel", " ❯ Plan: a to-do page", "   ▎ > hello note  ⏎ send", "   Steps"), 48, 1],
  ] as const) assert.deepEqual([at(s, col, row).state, at(s, col, row).leave], ["preview", false]);
});

test("an open preview without the caret changes nothing: the input box is read as ever", () => {
  for (const s of [above("[ Start ]  enter to start · → to comment · esc to close", "    Plan"), beside("[ Start ]  enter to start · → to comment", "   Plan", "   Steps")]) {
    assert.equal(at(s, 2, s.length - 3).state, "empty");
  }
  const draft = above("[ Start ]  clear the prompt to comment", "  ❯ Plan");
  draft[draft.length - 3] = GREY + "❯ " + OFF + "my draft";
  assert.equal(at(draft, 10, draft.length - 3).state, "draft");
});

test("unknown or none rather than a guess", () => {
  const s = screen(GREY + "❯ " + OFF + DIM + "Try this" + OFF);
  assert.equal(at(s, 2, 4, false).state, "unknown"); // the caret hidden
  assert.equal(at(s, 6, 4).state, "unknown"); // dim text, the caret past its start
  assert.equal(at(screen(GREY + "❯ " + OFF + DIM + "Try" + OFF + " mine"), 2, 4).state, "unknown"); // mixed
  assert.equal(at(screen(GREY + "❯ " + OFF), 2, 1).state, "none"); // the caret on an old prompt: not the box
  assert.equal(at(["~/w", "❯ ls", "file"], 2, 1).state, "none"); // a shell: no rule above
  assert.equal(at([...screen(GREY + "❯ " + OFF + "x").slice(0, 5)], 3, 4).state, "unknown"); // the box runs off
});

test("sameLine: spaces count; only a wrap's join is forgiven", () => {
  assert.equal(sameLine(["run `flow show` now"], "run `flow show` now"), true);
  assert.equal(sameLine(["run  `flow show` now"], "run `flow show` now"), false);
  assert.equal(sameLine(["▶ flow: step b ·", "p#1 it.1"], "▶ flow: step b · p#1 it.1"), true);
  assert.equal(sameLine(["▶ flow: step b · p#", "1 it.1"], "▶ flow: step b · p#1 it.1"), true);
  assert.equal(sameLine(["▶ flow: step b", "· p#1"], "▶ flow: step b  · p#1"), false);
  assert.equal(sameLine([], "x"), false);
});


test("readDraftBox: the caret right after the draft's last character, on its last row; anywhere else is not the end", () => {
  const two = [GREY + "❯ " + OFF + "please also check the", "  retry loop"];
  const end = readDraftBox(screen(...two), 2 + "retry loop".length, 5, true);
  assert.deepEqual([end.state, end.atEnd, end.caret], ["draft", true, [12, 5]]);
  assert.equal(readDraftBox(screen(...two), 8, 5, true).atEnd, false); // inside the last row
  assert.equal(readDraftBox(screen(...two), 2 + "please also check the".length, 4, true).atEnd, false); // end of an earlier row
  assert.equal(readDraftBox(screen(GREY + "❯ " + OFF + "one", "  "), 2, 5, true).atEnd, true); // an empty last line
  assert.equal(readDraftBox(screen(GREY + "❯ " + OFF + "one"), 5, 4, true).atEnd, true);
  assert.equal(readDraftBox(screen(GREY + "❯ " + OFF + "one "), 6, 4, true).atEnd, true); // past the space a wrap broke at
  assert.equal(readDraftBox(screen(GREY + "❯ " + OFF + "one  "), 7, 4, true).atEnd, false); // two blank columns: not sure, not the end
  assert.equal(readDraftBox(screen(GREY + "❯ " + OFF + DIM + "Try" + OFF), 2, 4, true).atEnd, false); // a suggestion
});

test("shrankFromEnd: a tail cut (a row, part of one, a line break) and nothing else", () => {
  assert.equal(shrankFromEnd(["a b", "c d"], ["a b"]), true);
  assert.equal(shrankFromEnd(["line one", "line two"], ["line one", ""]), true);
  assert.equal(shrankFromEnd(["line one", ""], ["line one"]), true);
  assert.equal(shrankFromEnd(["a b", "c d"], ["a b", "c d"]), false); // nothing taken
  assert.equal(shrankFromEnd(["a b", "c d"], ["a b", "x"]), false); // something typed
  assert.equal(shrankFromEnd(["a b", "c d"], ["b", "c d"]), false); // taken from the head
});
