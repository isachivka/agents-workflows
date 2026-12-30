import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { digest, lastWords, messageOf, parseCard, readNew, transcriptOf } from "../src/cards.ts";
import { makeHome, proc, settle, startFlowd, STEP_FILES } from "./daemon-helpers.ts";
import { serve } from "./http-helpers.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "flows-cards-"));
const user = (text: string, extra = {}) => JSON.stringify({ type: "user", message: { content: text }, ...extra });
const agent = (...content: unknown[]) => JSON.stringify({ type: "assistant", message: { content } });
const said = (text: string) => agent({ type: "text", text });
const until = async (ok: () => boolean, what: string) => {
  for (let i = 0; i < 400; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); }
  assert.fail(`never: ${what}`);
};

test("only what the person and the agent wrote is a message", () => {
  assert.deepEqual(messageOf(user("Fix it")), { who: "person", text: "Fix it" });
  assert.deepEqual(messageOf(agent({ type: "thinking", thinking: "hm" }, { type: "text", text: "Fixed" }, { type: "tool_use", name: "Bash" })), { who: "agent", text: "Fixed" });
  assert.deepEqual(messageOf(user("<system-reminder>be good</system-reminder>\nGo on")), { who: "person", text: "Go on" });
  assert.deepEqual(messageOf(user('▶ flow: the person answered your question (x):\n{"choice":["a"]}'))?.who, "person");
  for (const no of [
    "{broken", "null", JSON.stringify({ type: "attachment", message: { content: "x" } }),
    agent({ type: "tool_use", name: "Bash" }), JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: "secret" }] } }),
    user("sub", { isSidechain: true }), user("meta", { isMeta: true }), user("long summary", { isCompactSummary: true }),
    user("<task-notification>done</task-notification>"), user("<command-name>/restart</command-name>\n<command-args></command-args>"),
    user("▶ flow: step b · p#1 it.1 — run `flow show`"), user("[Request interrupted by user]"), said("No response requested."),
  ]) assert.equal(messageOf(no), null, no);
});

test("a transcript is read once: then only what was added, whole lines only", () => {
  const path = join(tmp(), "t.jsonl");
  writeFileSync(path, `${user("one")}\n${said("two")}\n`);
  const a = readNew(path, null)!;
  assert.deepEqual(a.messages.map((m) => m.text), ["one", "two"]);
  assert.deepEqual(readNew(path, a.seen)!.messages, []);
  const line = said("три"); // cut in the middle of a line: it waits
  appendFileSync(path, line.slice(0, 20));
  const b = readNew(path, a.seen)!;
  assert.deepEqual([b.messages, b.seen], [[], a.seen]);
  appendFileSync(path, `${line.slice(20)}\n`);
  assert.deepEqual(readNew(path, b.seen)!.messages.map((m) => m.text), ["три"]);
});

test("a replaced or cut transcript is read anew; a missing one is no error", () => {
  const dir = tmp(), path = join(dir, "t.jsonl");
  writeFileSync(path, `${user("old and long enough")}\n`);
  const a = readNew(path, null)!;
  writeFileSync(path, `${user("cut")}\n`);
  assert.deepEqual(readNew(path, a.seen)!.messages.map((m) => m.text), ["cut"]);
  writeFileSync(join(dir, "n"), `${user("another file, longer than the first one was before")}\n`);
  renameSync(join(dir, "n"), path);
  assert.equal(readNew(path, a.seen)!.messages.length, 1);
  assert.equal(readNew(join(dir, "none"), null), null);
});

test("a long transcript met for the first time is read from its end", () => {
  const path = join(tmp(), "t.jsonl");
  writeFileSync(path, Array.from({ length: 100 }, (_, i) => `${said(`сообщение ${i}`)}\n`).join(""));
  const r = readNew(path, null, 500)!;
  assert.ok(r.messages.length > 1 && r.messages.length < 10);
  assert.equal(r.messages.at(-1)!.text, "сообщение 99");
  assert.deepEqual(readNew(path, r.seen, 500)!.messages, []);
});

test("the request keeps the newest messages, each cut; the last words are the agent's own", () => {
  const long = Array.from({ length: 30 }, (_, i) => ({ who: "agent" as const, text: `${i} ${"x".repeat(3000)}` }));
  const d = digest(long);
  assert.ok(d.length <= 8_100 && d.includes("AGENT: 29 ") && !d.includes("AGENT: 2 "));
  assert.equal(lastWords([{ who: "agent", text: "Ship it?" }, { who: "person", text: "wait" }]), "Ship it?");
  assert.match(lastWords([{ who: "agent", text: `${"word ".repeat(400)}\nShip it?` }])!, /^… .*Ship it\?$/s);
  assert.equal(lastWords([{ who: "person", text: "hi" }]), null);
});

test("a transcript is found by its id; an id that is a path is not looked for", () => {
  const dir = tmp(), id = "0b1c2d3e-0000-4000-8000-000000000001";
  mkdirSync(join(dir, "projects", "-w"), { recursive: true });
  writeFileSync(join(dir, "projects", "-w", `${id}.jsonl`), "");
  assert.equal(transcriptOf(dir, id), join(dir, "projects", "-w", `${id}.jsonl`));
  assert.equal(transcriptOf(dir, "../../etc/passwd"), null);
});

test("an answer without a goal or not JSON is refused", () => {
  const answer = (en: object) => JSON.stringify({ structured_output: { ru: { goal: " Ц ", now: "С", done: "" }, en } });
  assert.deepEqual(parseCard(answer({ goal: "G", now: "N", done: "D" })), { ru: { goal: "Ц", now: "С", done: null }, en: { goal: "G", now: "N", done: "D" } });
  assert.throws(() => parseCard(answer({ goal: "G" })), /no goal or now/); // one language is not enough
  assert.throws(() => parseCard('{"result":"Not logged in"}'), /no goal or now: Not logged in/);
  assert.throws(() => parseCard("oops"), /not JSON/);
});

const ID = "0b1c2d3e-0000-4000-8000-000000000002";
/** A card writer that logs each request and answers with it: the goal is the language, now the last message, in both. */
const writer = (log: string) => [process.execPath, "-e", `
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    require("fs").appendFileSync(${JSON.stringify(log)}, s + "\\n");
    if (require("fs").existsSync(${JSON.stringify(`${log}.fail`)})) { process.stderr.write("no credit"); process.exit(1); }
    const r = JSON.parse(s);
    const card = (goal) => ({ goal, now: r.messages.split("\\n\\n").at(-1), done: null });
    process.stdout.write(JSON.stringify({ structured_output: { ru: card("Russian"), en: card("English") } }));
  });`];
const requests = (log: string): any[] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);

async function withRun(on = true) {
  const home = makeHome({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n  - {step: c, role: pm}\n") });
  const log = join(home, "requests"), dir = join(home, "claude", "projects", "-w");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${ID}.jsonl`);
  writeFileSync(path, `${user("Fix the menu")}\n${said("Looking")}\n`);
  const s = await startFlowd(home, { cardCommand: writer(log), cardDelayMs: 30, cardSoonMs: 5 });
  if (on) s.f.setCards({ on: true });
  await s.f.submit({ type: "run.start", data: { process: "p", bind: { pm: "S9" } }, source: "ui" });
  await settle(s.f);
  s.f.heardClaude("S9", ID);
  const turn = async () => {
    await s.f.submit({ type: "agterm.status", data: { session: "S9", status: "active" }, source: "agterm" });
    await s.f.submit({ type: "agterm.status", data: { session: "S9", status: "completed" }, source: "agterm" });
  };
  const run = () => s.f.runSummary(s.f.store.getRun("p#1")!);
  return { ...s, home, log, path, turn, run };
}

test("the end of a turn makes a card from the transcript; the next one gets only what was added and the previous card", async () => {
  const r = await withRun();
  await r.turn();
  await r.turn(); // within the delay: one card
  await until(() => r.run().card !== null, "a card");
  assert.deepEqual([r.run().card!.texts.en.goal, r.run().card!.texts.en.now, r.run().said], ["English", "AGENT: Looking", "Looking"]);
  await r.turn(); // nothing new was written: no request
  await new Promise((d) => setTimeout(d, 80));
  assert.equal(requests(r.log).length, 1);
  appendFileSync(r.path, `${said("Fixed")}\n`);
  await r.turn();
  await until(() => r.run().card!.texts.en.now === "AGENT: Fixed", "the second card");
  const [first, second] = requests(r.log);
  assert.match(first.messages, /Fix the menu/);
  assert.deepEqual([second.messages, second.previous.ru.now, second.step], ["AGENT: Fixed", "AGENT: Looking", "b"]);
  await r.f.close();
});

test("a long turn gets a card before it ends, and another only after a while", async () => {
  const r = await withRun();
  await r.f.submit({ type: "agterm.status", data: { session: "S9", status: "active" }, source: "agterm" });
  await r.f.tickNow();
  await until(() => r.run().card !== null, "a card in the middle of a turn");
  appendFileSync(r.path, `${said("Found it")}\n`);
  await r.f.tickNow(); // too early for the next one
  await new Promise((d) => setTimeout(d, 60));
  assert.equal(requests(r.log).length, 1);
  r.clock.t += 120_000;
  await r.f.tickNow();
  await until(() => r.run().card!.texts.en.now === "AGENT: Found it", "the next card of the same turn");
  await r.f.close();
});

test("a failed card keeps the old one, says why, and its messages are read again", async () => {
  const r = await withRun();
  await r.turn();
  await until(() => r.run().card !== null, "a card");
  writeFileSync(`${r.log}.fail`, "");
  appendFileSync(r.path, `${said("Fixed")}\n`);
  await r.turn();
  await until(() => r.f.cardState().error !== null, "an error");
  assert.match(r.f.cardState().error!.text, /no credit/);
  assert.deepEqual([r.run().card!.texts.en.now, r.run().said], ["AGENT: Looking", "Fixed"]);
  rmSync(`${r.log}.fail`);
  appendFileSync(r.path, `${said("Checked")}\n`);
  await r.turn();
  await until(() => r.run().card!.texts.en.now === "AGENT: Checked", "a card again");
  assert.match(requests(r.log).at(-1).messages, /Fixed[\s\S]*Checked/);
  assert.equal(r.f.cardState().error, null);
  await r.f.close();
});

test("one call writes the card in both languages; a card from before keeps the language it has", async () => {
  const r = await withRun();
  r.f.store.setCard("p#1", { texts: { ru: { goal: "Меню", now: "Чиню", done: null } }, said: null, made: 1 });
  assert.deepEqual(Object.keys(r.run().card!.texts), ["ru"]);
  await r.turn();
  await until(() => Boolean(r.run().card!.texts.en), "a card in both languages");
  assert.deepEqual([r.run().card!.texts.ru.goal, r.run().card!.texts.en.goal, requests(r.log).length], ["Russian", "English", 1]);
  assert.equal(requests(r.log)[0].previous.ru.goal, "Меню");
  await r.f.close();
});

test("cards are off until switched on; another Claude session in the terminal starts its own reading", async () => {
  const r = await withRun(false);
  await r.turn();
  await new Promise((d) => setTimeout(d, 80));
  assert.deepEqual([requests(r.log).length, r.run().card, r.run().said], [0, null, null]);
  r.f.setCards({ on: true });
  await until(() => r.run().card !== null, "a card");
  const next = "0b1c2d3e-0000-4000-8000-000000000003";
  writeFileSync(r.path.replace(ID, next), `${said("After clear")}\n`);
  r.f.heardClaude("S9", next);
  await r.turn();
  await until(() => r.run().card!.texts.en.now === "AGENT: After clear", "the new conversation's card");
  await r.f.close();
});

test("HTTP: the cards' state and the switch; flow show names the Claude session", async () => {
  const s = await serve({ ...STEP_FILES, ...proc("  - {step: b, role: pm}\n") });
  assert.deepEqual((await s.call("GET", "/api/cards")).body, { on: false, error: null });
  assert.deepEqual((await s.call("POST", "/api/cards", { on: true })).body, { on: true, error: null });
  assert.equal((await s.call("POST", "/api/cards", {})).status, 400);
  assert.equal((await s.call("POST", "/api/cards", { on: "yes" })).status, 400);
  await s.call("POST", "/api/runs", { process: "p", bind: { pm: "S9" } });
  await settle(s.f);
  assert.equal((await s.call("GET", `/api/show?session=S9&claude=${ID}`)).status, 200);
  assert.equal(s.f.store.transcript("S9")!.claude, ID);
  await s.call("GET", `/api/show?run=p%231&session=stranger&claude=${ID}`);
  assert.equal(s.f.store.transcript("stranger"), null);
  await s.close();
});
