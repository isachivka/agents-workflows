import { test } from "node:test";
import assert from "node:assert/strict";

// just enough of a page for Preact to draw the button into
class El extends EventTarget {
  childNodes: El[] = []; parentNode: El | null = null; data = ""; style = {}; attributes = []; files = []; value = ""; clicks = 0;
  nodeType: number; localName: string;
  onclick = null; oncancel = null; onchange = null; // Preact asks by these how an event is called
  constructor(nodeType: number, localName = "") { super(); this.nodeType = nodeType; this.localName = localName; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling(): El | null { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get text(): string { return this.data + this.childNodes.map((c) => c.text).join(" "); }
  insertBefore(el: El, at: El | null) { el.remove(); const i = at ? this.childNodes.indexOf(at) : -1; this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, el); el.parentNode = this; return el; }
  appendChild(el: El) { return this.insertBefore(el, null); }
  removeChild(el: El) { this.childNodes = this.childNodes.filter((x) => x !== el); el.parentNode = null; return el; }
  remove() { this.parentNode?.removeChild(this); }
  setAttribute() {} removeAttribute() {}
  click() { this.clicks++; this.dispatchEvent(new Event("click")); }
  one(name: string): El { return this.localName === name ? this : this.childNodes.map((c) => c.one(name)).find(Boolean)!; }
}
const page = Object.assign(new EventTarget(), { hidden: false, createElement: (n: string) => new El(1, n), createElementNS: (_: string, n: string) => new El(1, n), createTextNode: (d: string) => Object.assign(new El(3), { data: d }) });
const screen = new EventTarget();
// lib.js opens the event stream as it loads
Object.assign(globalThis, { document: page, EventSource: class { addEventListener() {} },
  addEventListener: screen.addEventListener.bind(screen), removeEventListener: screen.removeEventListener.bind(screen) });
/* eslint-disable @typescript-eslint/no-explicit-any */
const P: any = await import(new URL("../ui/vendor/preact-htm.js", import.meta.url).href);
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

test("a picker that did not open is told apart: the choice is cancelled though the page was never left", () => {
  const win = new EventTarget(), doc = Object.assign(new EventTarget(), { hidden: false });
  const told: boolean[] = [];
  const watch = D.watchPicker((shut: boolean) => told.push(shut), win, doc);
  const shown = () => told.at(-1);

  watch.pressed();
  watch.cancelled();
  assert.equal(shown(), true, "nothing opened");
  watch.pressed();
  assert.equal(shown(), false, "a new press starts anew");

  win.dispatchEvent(new Event("blur"));
  watch.cancelled();
  assert.equal(shown(), false, "the person closed a picker that was open in the browser");

  watch.pressed();
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  watch.cancelled();
  assert.equal(shown(), false, "and one that covered the page inside an app");

  // a second press before the picker shows cancels the first choice
  doc.hidden = false;
  watch.pressed();
  watch.pressed();
  watch.cancelled();
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(shown(), false, "it opened after all");

  watch.stop();
  const before = told.length;
  win.dispatchEvent(new Event("blur"));
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(told.length, before, "a field that is gone hears nothing");
});

test("the button works from the moment it is drawn, also when it is drawn again", async () => {
  for (let round = 0; round < 2; round++) {
    const root = new El(1, "div");
    P.render(P.html`<${D.Attach} take=${() => {}} />`, root);
    root.one("button").click(); // before anything drawn had time to settle
    const input = root.one("input");
    assert.equal(input.clicks, 1);
    input.dispatchEvent(new Event("cancel"));
    await new Promise((r) => setTimeout(r, 20));
    assert.match(root.text, /No file picker opened/);
    screen.dispatchEvent(new Event("blur"));
    await new Promise((r) => setTimeout(r, 20));
    assert.doesNotMatch(root.text, /No file picker opened/);
    P.render(null, root);
  }
});
