import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// ui/ is plain JavaScript for the browser, with no type declarations
const { needs, later } = (await import("../ui/first.js" as string)) as { needs: (hash: string) => string[]; later: (hash: string) => string[] };

test("a page's data is asked for before it is drawn; an unknown page is the home screen", () => {
  const home = ["/api/runs", "/api/switch", "/api/runs?all=1", "/api/inbox"];
  for (const hash of ["", "#/runs", "#/runs/p%231", "#/nonsense", "#/run"]) assert.deepEqual(needs(hash), home, hash);
  assert.deepEqual(needs("#/run/p%231"), ["/api/runs", "/api/switch", "/api/runs/p%231"]);
  assert.deepEqual(needs("#/process/p/step/a"), needs("#/processes"));
});

test("the other tabs' data comes after, nothing twice", () => {
  assert.deepEqual(needs("#/done/%2Fx"), ["/api/runs", "/api/switch", "/api/done"]);
  assert.deepEqual(later("#/runs"), ["/api/done", "/api/processes", "/api/steps", "/api/plugins", "/api/cards"]);
  assert.ok(!later("#/settings").includes("/api/plugins"));
});

test("every path asked for early is one the pages read, spelled the same: else it is fetched for nothing", () => {
  const ui = join(dirname(fileURLToPath(import.meta.url)), "..", "ui");
  const pages = ["app.js", "now.js", "inbox.js", "shipped.js"].map((f) => readFileSync(join(ui, f), "utf8")).join("\n");
  for (const path of new Set([...needs("#/runs"), ...later("#/runs")])) assert.ok(pages.includes(`useData("${path}"`), path);
});
