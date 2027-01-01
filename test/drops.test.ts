import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { saveDrop } from "../src/drops.ts";

const PNG = Buffer.from("89504e470d0a1a0a00000000", "hex");
const JPEG = Buffer.from("ffd8ffe000104a46", "hex");
const fresh = () => join(mkdtempSync(join(tmpdir(), "flows-drops-")), "drops");
const mode = (p: string) => statSync(p).mode & 0o777;
const saved = (r: ReturnType<typeof saveDrop>): string => { assert.ok("path" in r, JSON.stringify(r)); return r.path; };
const refused = (r: ReturnType<typeof saveDrop>, status: number, why: RegExp) => { assert.ok("error" in r, JSON.stringify(r)); assert.equal(r.status, status); assert.match(r.error, why); };

test("an image is kept byte for byte where only its owner can read it", () => {
  const root = fresh();
  const path = saved(saveDrop(root, "Screen shot 1.png", PNG));
  assert.match(path.slice(root.length), /^\/[0-9a-f]{16}\/Screen-shot-1\.png$/);
  assert.deepEqual(readFileSync(path), PNG);
  assert.deepEqual([mode(root), mode(dirname(path)), mode(path)], [0o700, 0o700, 0o600]);
});

test("the same name twice makes two files; no name leads out of the folder or breaks the path", () => {
  const root = fresh();
  assert.notEqual(saved(saveDrop(root, "a.png", PNG)), saved(saveDrop(root, "a.png", PNG)));
  for (const [name, want] of [["../../x.png", "x.png"], ["", "image.png"], ["...", "image.png"], ["Снимок экрана 2.png", "Снимок-экрана-2.png"],
    ["Снимок й.png".normalize("NFD"), "Снимок-й.png"], ["a\n'b\".png", "a-b.png"], ["-rf.png", "rf.png"]]) {
    const path = saved(saveDrop(root, name, PNG));
    assert.equal(basename(path), want);
    assert.equal(dirname(dirname(path)), root);
  }
  assert.ok(Buffer.byteLength(basename(saved(saveDrop(root, `${"щ".repeat(300)}.png`, PNG)))) < 255);
});

test("the bytes say what it is, not the name; anything but an image is refused", () => {
  const root = fresh();
  assert.equal(basename(saved(saveDrop(root, "a.png", JPEG))), "a.jpg");
  assert.equal(basename(saved(saveDrop(root, "a", Buffer.from("GIF89a...")))), "a.gif");
  assert.equal(basename(saved(saveDrop(root, "a", Buffer.from("RIFF\0\0\0\0WEBPVP8 ")))), "a.webp");
  const none = fresh();
  refused(saveDrop(none, "a.png", Buffer.from("plain text")), 400, /PNG, JPEG, GIF or WebP/);
  refused(saveDrop(none, "a.png", Buffer.alloc(0)), 400, /PNG, JPEG, GIF or WebP/);
  assert.equal(existsSync(none), false);
});

test("a file over the limit, and one that would fill the folder past its own, are refused and not written", () => {
  const root = fresh();
  refused(saveDrop(root, "a.png", PNG, { file: PNG.length - 1, total: 1000 }), 413, /at most/);
  saved(saveDrop(root, "a.png", PNG, { file: 100, total: PNG.length * 2 - 1 }));
  refused(saveDrop(root, "b.png", PNG, { file: 100, total: PNG.length * 2 - 1 }), 409, new RegExp(`full.*${basename(root)}`));
  assert.equal(readdirSync(root).length, 1);
});

test("a folder that is somebody's link or a file is not written through", () => {
  const link = fresh();
  const target = mkdtempSync(join(tmpdir(), "flows-target-"));
  symlinkSync(target, link);
  refused(saveDrop(link, "a.png", PNG), 409, /not a folder of this user/);
  assert.deepEqual(readdirSync(target), []);
  const file = fresh();
  writeFileSync(file, "x");
  refused(saveDrop(file, "a.png", PNG), 409, /not a folder of this user/);
});
