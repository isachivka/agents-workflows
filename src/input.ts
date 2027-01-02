/**
 * What Claude Code's input box holds, told from the screen the way a person sees it: the text, which of it
 * is dim (a greyed suggestion is drawn dim, typed text is not) and where the caret is. Pure: the reading
 * is the terminal's (src/zmx.ts). Anything it cannot tell for sure is "unknown"; a screen whose caret is
 * not in such an input box is "none".
 */

export const GLYPH = "❯";

/** `preview`: the caret is in Claude Code's preview of a file, not in the input box */
export type InputState = "empty" | "placeholder" | "draft" | "preview" | "unknown" | "none";
/**
 * `col`: the caret's column on the screen it was read from, where the reader gives it. `leave`: a preview that Escape
 * leaves for the input box, with no comment begun in it.
 */
export interface Input { state: InputState; rows: string[]; reason?: string; col?: number; leave?: boolean }

interface Cell { c: string; dim: boolean }

const CSI = /\x1b\[([0-9;:?<=>]*)([A-Za-z])/g;
const OSC = /\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g;

/** The dim state after one SGR sequence; an extended colour is one parameter, not a dim. */
function sgr(params: string, dim: boolean): boolean {
  if (params === "") return false;
  const parts = params.split(";");
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.includes(":")) continue;
    if (p === "38" || p === "48" || p === "58") {
      const mode = parts[i + 1];
      i += mode === "5" ? 2 : mode === "2" ? 4 : 1;
      continue;
    }
    if (p === "" || p === "0" || p === "22") dim = false;
    else if (p === "2") dim = true;
  }
  return dim;
}

/** The visible cells of one row of `zmx history --vt --screen`; a cursor-forward is that many spaces. */
export function cells(vtRow: string): Cell[] {
  const out: Cell[] = [];
  const row = vtRow.replace(OSC, "").replace(/\r/g, "");
  let dim = false;
  let pos = 0;
  for (const m of row.matchAll(CSI)) {
    for (const c of row.slice(pos, m.index)) if (c !== "\x1b") out.push({ c, dim });
    if (m[2] === "m" && !m[1].startsWith("?") && !m[1].startsWith(">") && !m[1].startsWith("=")) dim = sgr(m[1], dim);
    else if (m[2] === "C") for (let i = 0; i < Number(m[1] || 1); i++) out.push({ c: " ", dim });
    pos = m.index! + m[0].length;
  }
  for (const c of row.slice(pos)) if (c !== "\x1b") out.push({ c, dim });
  return out;
}

const isRule = (s: string) => s.trim() !== "" && /^[\s\u2500-\u257f]+$/.test(s);
const text = (cs: Cell[]) => cs.map((x) => x.c).join("");

/**
 * Claude Code's preview of a file with the caret in it (seen live on 2.1.358): a box above the input in a narrow pane,
 * a column beside the conversation in a wide one. Its last line names the keys: "esc to go back" with the caret on one
 * of its rows (`❯`), "esc to cancel" while a comment is written there, which Escape would throw away. Another line means
 * that the caret is in the input box. `rows`: the screen down to that line.
 */
function readPreview(rows: string[], row: number, visible: boolean): Input | null {
  let keys = rows.length - 1;
  while (keys > row && !/│ .*\besc to (go back|cancel)\b/.test(rows[keys])) keys--;
  if (keys <= row) return null;
  const moves = /│ .*\btype to comment · .*\besc to go back\b/.test(rows[keys]) && /│ {1,2}❯( |$)/.test(rows[row]);
  const writes = /│ +esc to cancel\b/.test(rows[keys]) && rows[row].includes("│");
  return moves || writes ? { state: "preview", rows: rows.slice(0, keys + 1), leave: moves && visible } : null;
}

/**
 * The input box the caret is in: a row starting with the prompt glyph with a rule right above it, the rows
 * an entry wraps or breaks onto (continuation rows are indented by two), and a rule closing it. The caret
 * (0-based column and row) must be inside; a glyph elsewhere (an old prompt in the history) never counts.
 */
export function readInput(vtRows: string[], col: number, row: number, visible: boolean): Input {
  const rows = vtRows.map(cells);
  if (row < 0 || row >= rows.length) return { state: "unknown", rows: [], reason: "the caret is off the screen" };
  const preview = readPreview(rows.map(text), row, visible);
  if (preview) return preview;
  let g = row;
  while (g >= 0 && !text(rows[g]).trimStart().startsWith(GLYPH)) {
    if (isRule(text(rows[g]))) return { state: "none", rows: [], reason: "the caret is not in an input box" };
    g--;
  }
  if (g < 1 || !isRule(text(rows[g - 1]))) return { state: "none", rows: [], reason: "no input box around the caret" };
  let end = row + 1;
  while (end < rows.length && !isRule(text(rows[end]))) end++;
  if (end >= rows.length) return { state: "unknown", rows: [], reason: "the input box runs off the screen" };
  // the glyph row's text starts after "❯ "; a continuation row's after its two-column indent
  const glyphAt = text(rows[g]).indexOf(GLYPH);
  const start = glyphAt + 2;
  const body = rows.slice(g, end).map((r, i) => (i === 0 ? r.slice(start) : r.slice(2)));
  const shown = body.flat().filter((x) => x.c.trim() !== "" && x.c !== "\u00a0");
  const lines = body.map((r) => text(r).replace(/\u00a0/g, " ").trimEnd());
  if (!visible) return { state: "unknown", rows: lines, reason: "the caret is hidden" };
  const atStart = row === g && col === start;
  if (!shown.length) return atStart ? { state: "empty", rows: [] } : { state: "unknown", rows: lines, reason: "an empty input with the caret elsewhere" };
  if (shown.every((x) => x.dim)) return atStart ? { state: "placeholder", rows: lines } : { state: "unknown", rows: lines, reason: "dim text with the caret past its start" };
  if (shown.every((x) => !x.dim)) return { state: "draft", rows: lines };
  return { state: "unknown", rows: lines, reason: "dim and plain text together" };
}

/** A reading for clearing a stale draft: the box, the caret (column, row) and whether it sits right after the last character. */
export interface DraftBox extends Input { caret: [number, number]; atEnd: boolean }

/**
 * The caret right after the draft's last character: on the box's last row, past that row's text. Ctrl+U
 * deletes from the caret back to its row's start (seen live on Claude Code, 2026-12-10), so only from
 * there does a series of them take the draft away whole; with the caret anywhere else they would cut its
 * head off and leave the tail. One blank column past the text still is the end: after Ctrl+U takes a wrapped
 * row, the caret stays past the space the wrap broke at (seen live). A wide character (two columns, one cell)
 * reads as not at the end: no clearing.
 */
function caretAtEnd(rows: Cell[][], col: number, row: number): boolean {
  let g = row;
  while (g >= 0 && !text(rows[g]).trimStart().startsWith(GLYPH)) g--;
  let end = row + 1;
  while (end < rows.length && !isRule(text(rows[end]))) end++;
  if (g < 0 || end >= rows.length || row !== end - 1) return false;
  const start = row === g ? text(rows[g]).indexOf(GLYPH) + 2 : 2;
  const len = text(rows[row].slice(start)).replace(/\u00a0/g, " ").trimEnd().length;
  return col === start + len || (len > 0 && col === start + len + 1);
}

export function readDraftBox(vtRows: string[], col: number, row: number, visible: boolean): DraftBox {
  const input = readInput(vtRows, col, row, visible);
  return { ...input, caret: [col, row], atEnd: input.state === "draft" && caretAtEnd(vtRows.map(cells), col, row) };
}

/**
 * One Ctrl+U took something off the end of the draft and nothing else changed: the rows after are the rows
 * before with a tail cut (a row, part of one, or a line break). Anything else (new text, a change in the
 * middle) is not what the key does and stops the clearing.
 */
export function shrankFromEnd(before: string[], after: string[]): boolean {
  const a = before.join("\n"), b = after.join("\n");
  return b.length < a.length && a.startsWith(b);
}

/**
 * These rows (an input box's, wrap rows already without their indent) are exactly this line: rows are
 * joined as the terminal wrapped them, at most one space a wrap may have eaten between two rows. Spaces
 * inside a row count.
 */
export function sameLine(rows: string[], line: string): boolean {
  if (!rows.length) return false;
  let pos = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = i === rows.length - 1 ? rows[i] : rows[i].trimEnd();
    if (!line.startsWith(r, pos)) return false;
    pos += r.length;
    if (i < rows.length - 1 && line[pos] === " " && !rows[i + 1].startsWith(" ")) pos++;
  }
  return pos === line.trimEnd().length;
}
