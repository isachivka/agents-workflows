import { test } from "node:test";
import assert from "node:assert/strict";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const G: any = await import(new URL("../ui/grip.js", import.meta.url).href);

test("the list's width stays between its least and what leaves the page room", () => {
  assert.equal(G.fit(400, 1400), 400);
  assert.equal(G.fit(100, 1400), G.LEAST);
  assert.equal(G.fit(5000, 1400), 700);
  assert.equal(G.fit(5000, 300), G.LEAST);
  assert.equal(G.fit(333.4, 1400), 333);
});

test("the arrow keys move the edge, Home puts the usual width back, other keys do nothing", () => {
  assert.equal(G.byKey("ArrowRight", 320), 336);
  assert.equal(G.byKey("ArrowLeft", 320), 304);
  assert.equal(G.byKey("Home", 500), G.USUAL);
  assert.equal(G.byKey("a", 320), null);
  // the panel at the right grows to the left
  assert.equal(G.byKey("ArrowLeft", 320, -1), 336);
  assert.equal(G.byKey("ArrowRight", 320, -1), 304);
});
