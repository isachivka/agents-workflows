import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// lib.js opens the event stream as it loads
Object.assign(globalThis, { EventSource: class { addEventListener() {} } });
const UI = join(dirname(fileURLToPath(import.meta.url)), "..", "ui");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const L: any = await import(new URL("../ui/lib.js", import.meta.url).href);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const X: any = await import(new URL("../ui/text.js", import.meta.url).href);

// agterm's web pages refuse the browser's own dialogs: confirm() is false at once and alert() shows nothing
for (const f of readdirSync(UI).filter((x) => x.endsWith(".js"))) {
  test(`${f} opens no browser dialog`, () => {
    assert.doesNotMatch(readFileSync(join(UI, f), "utf8"), /(?<![\w"])(confirm|alert|prompt)\(/);
  });
}

const make = (fail?: string) => {
  const sent: string[] = [], errors: (string | null)[] = [];
  const q = L.asking(async (target: string) => { sent.push(target); if (fail) throw new Error(fail); }, (m: string | null) => { errors.push(m); });
  return { q, sent, errors };
};

test("a question sends nothing until the yes, and a no drops it", async () => {
  const { q, sent } = make();
  q.ask("p#1");
  assert.equal(q.asked(), "p#1");
  q.no();
  assert.equal(q.asked(), null);
  await q.yes("p#1");
  assert.deepEqual(sent, []);
});

test("one yes is one request, to what was asked about", async () => {
  const { q, sent } = make();
  q.ask("p#1");
  await Promise.all([q.yes("p#1"), q.yes("p#1")]);
  assert.deepEqual(sent, ["p#1"]);
});

test("a yes that comes once the page is about another run does nothing", async () => {
  const { q, sent } = make();
  q.ask("p#1");
  await q.yes("p#2");
  assert.deepEqual(sent, []);
  assert.equal(q.asked(), null);
});

test("a failure reaches the block's own line, and it can be asked again", async () => {
  const { q, sent, errors } = make("flowd is away");
  q.ask("p#1");
  await q.yes("p#1");
  assert.deepEqual(errors, [null, "flowd is away"]);
  q.ask("p#1");
  await q.yes("p#1");
  assert.equal(sent.length, 2);
});

test("the stop question says what closes and what does not", () => {
  X.setLang("en");
  assert.equal(X.t("confirm.stop", { run: "p 1" }), "Stop p 1? Its agents are interrupted. Terminals flows opened for it close, unless another run uses them.");
  assert.doesNotMatch(X.t("why.stop"), /open$/);
  X.setLang("ru");
  assert.equal(X.t("confirm.stop", { run: "p 1" }), "Остановить p 1? Агенты прервутся. Терминалы, которые flows открыл для этого запуска, закроются, если они не нужны другому запуску.");
  assert.doesNotMatch(X.t("why.stop"), /открытыми/);
});
