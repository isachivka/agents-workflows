import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// the pages need a DOM to run, so these read its source: a failed action's error belongs to the block
// whose button caused it (spec: "inline above the actions that caused it"), not to the page head,
// which on a narrow screen can be two screens above the Agents panel.
const UI = join(dirname(fileURLToPath(import.meta.url)), "..", "ui");
const APP = ["app.js", "side.js"].map((f) => readFileSync(join(UI, f), "utf8")).join("\n").replaceAll("\nexport ", "\n");
const fn = (name: string) => {
  const at = APP.indexOf(`\nfunction ${name}(`);
  assert.ok(at >= 0, `function ${name} not found`);
  const end = APP.slice(at + 1).search(/\n(function |const |\/\*\*)/);
  return APP.slice(at + 1, end < 0 ? undefined : at + 1 + end);
};
const params = (src: string) => src.slice(src.indexOf("({") + 2, src.indexOf("})"));

for (const name of ["Current", "CurrentInner", "Agents", "ByHand", "OtherOptions"]) {
  test(`${name} shows its actions' errors itself, not through the page's setErr`, () => {
    const src = fn(name);
    assert.doesNotMatch(params(src), /\bsetErr\b/, `${name} still takes the page-wide setErr`);
    assert.match(src, /useState\(null\)/, `${name} keeps no error of its own`);
    assert.match(src, /<\$\{Err\}/, `${name} shows no error box`);
  });
}

test("the run page hands its own setErr only to the head and Decide", () => {
  const run = fn("Run");
  for (const part of ["Timeline", "Agents"]) {
    const tag = run.slice(run.indexOf(`<\${${part}}`), run.indexOf("/>", run.indexOf(`<\${${part}}`)));
    assert.ok(tag.length > 0, `Run renders no ${part}`);
    assert.doesNotMatch(tag, /setErr=/, `Run passes its setErr to ${part}`);
  }
});

test("the Agents panel shows an error at the role whose button caused it", () => {
  const src = fn("Agents");
  assert.match(src, /err\.role === role/, "the error is not tied to the role's row");
});
