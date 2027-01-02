import { test } from "node:test";
import assert from "node:assert/strict";

// lib.js opens the event stream as it loads
Object.assign(globalThis, { EventSource: class { addEventListener() {} } });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const D: any = await import(new URL("../ui/drop.js", import.meta.url).href);
const file = (name: string, type = "image/png", size = 10) => ({ name, type, size });

test("a path goes on a line of its own at the end, the words stay as they are", () => {
  assert.equal(D.withPath("", "/tmp/a.png"), "/tmp/a.png");
  assert.equal(D.withPath("look", "/tmp/a.png"), "look\n/tmp/a.png");
  assert.equal(D.withPath("look\n", "/tmp/a.png"), "look\n/tmp/a.png");
  assert.equal(D.withPath(D.withPath("look ", "/tmp/a.png"), "/tmp/b.png"), "look \n/tmp/a.png\n/tmp/b.png");
});

test("a file of any type is sent; a folder, or a file too big, is refused by name before that", () => {
  for (const type of ["image/png", "text/plain", "image/heic", "application/pdf", ""]) assert.equal(D.refusal(file("a", type)), null);
  assert.match(D.refusal(file("photos", ""), true), /photos.*folder/);
  assert.equal(D.refusal(file("a", "image/png", 16 * 1024 * 1024)), null);
  assert.match(D.refusal(file("huge.png", "image/png", 16 * 1024 * 1024 + 1)), /huge\.png.*16 MB/);
});

test("several files go one after another; one that fails says so and the others still go", async () => {
  const paths: string[] = [];
  let open = 0;
  const send = async (f: { name: string }) => {
    assert.equal(++open, 1, "one at a time");
    await new Promise((r) => setImmediate(r));
    open--;
    if (f.name === "bad.png") throw new Error("the folder is full");
    return `/tmp/${f.name}`;
  };
  const errors = await D.dropAll([file("a.png"), file("src", ""), file("bad.png"), file("b.txt", "text/plain")], send, (p: string) => paths.push(p), [1]);
  assert.deepEqual(paths, ["/tmp/a.png", "/tmp/b.txt"]);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /src.*folder/);
  assert.equal(errors[1], "bad.png: the folder is full");
});

test("chosen files are taken in their order, and the input is emptied so the same file can be chosen again", () => {
  const files = [file("a.png"), file("b.pdf", "application/pdf")];
  // a real input's list empties together with its value
  const input = { files: [...files], set value(v: string) { assert.equal(v, ""); this.files.length = 0; } };
  assert.deepEqual(D.chosen(input), files);
  assert.equal(input.files.length, 0);
});
