import { test } from "node:test";
import assert from "node:assert/strict";
import { boxOfRows, composerText, holdsLine } from "../src/agterm.ts";

const LINE = "▶ flow: step b · p#1 it.1 — run `flow show` for the instructions";
const RULE = "─".repeat(40);
const claude = (input: string, history = "") => `${history}${RULE}\n❯ ${input}\n${RULE}\n  ? for shortcuts\n`;

test("the composer is the last prompt line between two rules; history, footers and shells are not", () => {
  assert.equal(composerText(claude("")), "");
  assert.equal(composerText(claude("draft")), "draft");
  // an older box style: sides and corners
  assert.equal(composerText("╭──────╮\n│ > hi │\n╰──────╯\n"), "hi");
  // the same line in history, above an empty composer, is not what the composer holds
  assert.equal(holdsLine(claude("", `> ${LINE}\n  ⎿ working\n`), LINE), false);
  // a shell prompt, even ❯, has no rule: never taken for a composer
  assert.equal(composerText(`~/w\n❯ cd /w && zsh -lc 'claude'\n`), null);
  // a block the screen cuts off (no closing rule) is not read
  assert.equal(composerText(`${RULE}\n❯ ${LINE}`), null);
});

test("holdsLine (plain text): exactly flowd's line in a one-row box; a wrapped box is ambiguous; other text is not", () => {
  assert.equal(holdsLine(claude(LINE), LINE), true);
  assert.equal(holdsLine(`${RULE}\n❯ ${LINE.slice(0, 30)}\n  ${LINE.slice(30)}\n${RULE}\n`, LINE), false);
  assert.equal(holdsLine(claude(LINE.replace("step b", "step  b")), LINE), false); // spaces count
  assert.equal(holdsLine(claude("my own note"), LINE), false);
  assert.equal(holdsLine(claude(`${LINE} and more`), LINE), false);
  assert.equal(holdsLine(claude(""), LINE), false);
  assert.equal(holdsLine("➜ ~", LINE), false);
});

test("boxOfRows (plain text): a box of several rows is ambiguous (a long draft or a wrapped suggestion); one row, empty or a shell is not", () => {
  assert.equal(boxOfRows(`${RULE}\n❯ a long draft that wraps\n  onto a second line\n${RULE}\n`), true);
  assert.equal(boxOfRows(`${RULE}\n❯ Try running the tests and\n  fix what fails\n${RULE}\n`), true);
  assert.equal(boxOfRows(claude('Try "fix lint errors"')), false);
  assert.equal(boxOfRows(claude("")), false);
  assert.equal(boxOfRows("~/w\n❯ ls\nfile\n"), false);
});
