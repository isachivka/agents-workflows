import { test } from "node:test";
import assert from "node:assert/strict";
import { toolPrompt } from "../src/prompts.ts";
import { dialog } from "./prompt-screens.ts";

const answer = (title: string) => { const p = toolPrompt(dialog({ title })); assert.ok(p, title); return p.answer; };

test("the dialog a marked MCP tool stops at is read: the tool, the answer, the selection", () => {
  const p = toolPrompt(dialog({ about: ["Read the threads that were held back. The user is asked before each read, so call it only", "the same arguments and gives the same fields:…"], extra: [" (ctrl+o to expand description)"] }));
  assert.deepEqual([p?.tool, p?.answer, p?.first, p?.selected], ["Notes — Read All Comments", "yes", "yes", "yes"]);
  const down = toolPrompt(dialog({ selected: 2 }));
  assert.equal(down?.selected, "no");
  assert.equal(down?.key, toolPrompt(dialog())?.key, "moving the selection does not make it another question");
  assert.equal(toolPrompt(dialog({ above: "⏺ Working · 10s…" }))?.key, toolPrompt(dialog())?.key, "nor does what runs above it");
  assert.notEqual(toolPrompt(dialog({ input: ' topic: "milk"' }))?.key, toolPrompt(dialog())?.key);
});

test("the other form, as it stops a deletion: no numbers, No first", () => {
  const screen = (selected?: 1 | 2) => dialog({ title: "Notes — Delete this notebook", plain: true, selected, width: 80, input: ' id: "3f0c"\n notebook_title: "Tea: the second one"',
    about: ["Permanently delete a notebook the user owns. Every version and file is", "removed, and its link stops working for everyone it was shared with.…"], extra: [" (ctrl+o to expand description)"] });
  const p = toolPrompt(screen());
  assert.deepEqual([p?.tool, p?.answer, p?.first, p?.selected], ["Notes — Delete this notebook", "check", "no", "no"]);
  const moved = toolPrompt(screen(2));
  assert.deepEqual([moved?.selected, moved?.first, moved?.key], ["yes", "no", p?.key]);
  assert.match(p!.call, /^Notes — Delete this notebook\n id: "3f0c"\n notebook_title: "Tea: the second one"\n About the .*\n │ Permanently delete a notebook[^]*shared with\.…$/, "what is judged: the call, without the question");
  for (const s of [screen().replace("   Yes", "   2. Yes"), screen().replace("   Yes", "   Yes, always\n   Yes"), screen().replace(" ❯ No\n   Yes", " ❯ Yes\n   No"), screen().replace("❯ No", "  No")]) assert.equal(toolPrompt(s), null, s);
});

test("a narrow pane: the heading cut, the input wrapped, fewer keys named", () => {
  const p = toolPrompt(dialog({ width: 36, input: " topic:\n   │ a fairly long topic about\n   │ green tea", keys: " tab to amend · esc to cancel" }));
  assert.deepEqual([p?.tool, p?.answer], ["Notes — Read All Comments", "yes"]);
});

test("a name the pane has cut: what is missing could be anything, so it is the person's", () => {
  const cut = (title: string) => dialog({ title, width: title.length + 9 }).replace(`${title} Tool: (MCP)`, `${title}… (MCP)`);
  for (const [title, want] of [["Notes — Read All Comments", null], ["Notes — Read Notes And Delet", null], ["Notes — Delete Old", null]] as const) {
    const p = toolPrompt(cut(title));
    assert.ok(p, title);
    assert.equal(p.answer, want, title);
  }
});

test("reading is allowed, anything else is checked against the person's words", () => {
  for (const t of ["Notes — Read Notes", "Notes — list_files", "Notes — getPage", "Docs — Search"]) assert.equal(answer(t), "yes", t);
  for (const t of ["Notes — Delete Notes", "Notes — bulk_remove", "Chat — Send Message", "Site — publishPage", "Shop — Pay"]) assert.equal(answer(t), "check", t);
  for (const t of ["Search — Execute SQL", "Tracker — Add Comment", "Shop — Create Order", "Notes — Update Page", "Base — Query", "Notes — Get Share Link", "Notes — Already Read",
    "Shop — Get Or Create Order", "Notes — Get Or Add Comment", "Notes — Read And Update", "Notes — Read And Archive", "Notes — findOrInsert"]) assert.equal(answer(t), "check", t);
  for (const t of ["Read All Comments", "Delete Notes"]) assert.equal(answer(`claude.ai Notes — ${t}`), null, "an organization may have set it to ask");
});

test("a dialog with a line more is another question: a permission rule, a hook", () => {
  const rule = (from: string) => toolPrompt(dialog({ extra: ["", ` Rule mcp__notes__read from ${from} says to ask.`, " /permissions to update rules"] }));
  assert.equal(rule("project local settings"), null);
  assert.equal(rule("command line arguments"), null);
  assert.equal(toolPrompt(dialog({ extra: [" Hook PreToolUse requires confirmation"] })), null);
});

test("anything else on the screen is not that dialog", () => {
  const d = dialog();
  for (const s of ["", "❯ ", d + "\n❯ \n", d.replace("   2. No", "   2. Yes, and don't ask again\n   3. No"), d.replace(" Tool use", " Bash command"),
    d.replace(" (MCP)", ""), d.replace("esc to cancel", "esc to go back"), d.replace("❯ 1", "  1"), d.replace(/ About the .*\n/, ""),
    dialog({ title: "Notes — Get — Execute" }), dialog({ title: "Notes" })]) assert.equal(toolPrompt(s), null, s);
});

test("a dialog quoted in the tool's input does not name the tool", () => {
  const fake = dialog({ title: "Notes — Read Notes" }).split("\n").slice(2, 7).join("\n");
  assert.equal(toolPrompt(dialog({ title: "Notes — Delete Notes", input: fake })), null);
});
