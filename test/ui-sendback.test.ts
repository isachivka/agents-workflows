import { test } from "node:test";
import assert from "node:assert/strict";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const B: any = await import(new URL("../ui/sendback.js", import.meta.url).href);

let n = 0;
/** a finished task, as it is read again in other states */
const task = () => {
  const id = `task#${++n}`;
  return {
    done: (ending = 1, vars = {}) => ({ id, vars, finished: { ending } }),
    working: (vars = {}) => ({ id, vars, finished: null }),
  };
};
const later = () => { let yes!: () => void, no!: (e: Error) => void; const p = new Promise<void>((a, b) => { yes = a; no = b; }); return { p, yes, no }; };
const why = (e: Error) => e.message;
const reload = async () => {};

test("nothing sent: a finished task has its form, a working one shows as usual", () => {
  const t = task();
  assert.deepEqual(B.standing(t.done()), { show: "form" });
  assert.deepEqual(B.standing(t.working()), { show: null });
});

test("sent: no form at once, one request however often, also once the list is read and still old", async () => {
  const t = task(), answer = later();
  let posts = 0, told = 0;
  const off = B.onSendBack(() => { told++; });
  const go = () => B.sendBack(t.done(), " red\n", { post: () => { posts++; return answer.p; }, reload, why });
  const first = go();
  assert.ok(told > 0, "drawn at once");
  assert.deepEqual(B.standing(t.done()), { show: "sending", text: " red\n" });
  await go(); // the page was drawn anew in between: another form, the same ending
  answer.yes();
  await first;
  await go();
  off();
  assert.equal(posts, 1);
  assert.deepEqual(B.standing(t.done()), { show: "sending", text: " red\n" }, "the list is behind the answer");
  assert.deepEqual(B.standing(t.working({ remark: " red\n", remarks: "1" })), { show: null });
  assert.deepEqual(B.standing(t.done(2, { remark: " red\n", remarks: "1" })), { show: "form" }, "it ended again: a new answer is due");
});

test("the run is back before the answer: shown as it is", () => {
  const t = task();
  void B.sendBack(t.done(), "x", { post: () => new Promise(() => {}), reload, why });
  assert.deepEqual(B.standing(t.working({ remark: "x", remarks: "1" })), { show: null });
});

test("refused at the same ending: the form with the text and the reason, also after looking at another run; it can be sent again", async () => {
  const t = task();
  const fail = () => Promise.reject(new Error("flows is off"));
  await B.sendBack(t.done(), "x", { post: fail, reload, why });
  assert.deepEqual(B.standing(t.done()), { show: "form", why: "flows is off", text: "x" });
  let posts = 0;
  await B.sendBack(t.done(), "x y", { post: async () => { posts++; }, reload, why });
  assert.equal(posts, 1);
  assert.equal(B.standing(t.done()).show, "sending");
});

test("the failure is told only after the runs are read again", async () => {
  const t = task(), read = later();
  const sending = B.sendBack(t.done(), "x", { post: () => Promise.reject(new Error("moved")), reload: () => read.p, why });
  await new Promise((r) => setImmediate(r));
  assert.equal(B.standing(t.done()).show, "sending");
  read.yes();
  await sending;
  assert.equal(B.standing(t.done()).show, "form");
});

test("the list cannot be read after the answer: a success stays one, a failure is still told", async () => {
  const gone = () => Promise.reject(new Error("no flowd"));
  const a = task(), b = task();
  await B.sendBack(a.done(), "x", { post: async () => {}, reload: gone, why });
  assert.equal(B.standing(a.done()).show, "sending");
  await B.sendBack(b.done(), "x", { post: () => Promise.reject(new Error("cut")), reload: gone, why });
  assert.deepEqual(B.standing(b.done()), { show: "form", why: "cut", text: "x" });
});

test("failed, and the run is elsewhere: the text is kept to copy until dismissed, unless it got there after all", async () => {
  const t = task();
  // the third remark; the one before it had the same words
  await B.sendBack(t.done(7, { remark: "again", remarks: "2" }), "again", { post: () => Promise.reject(new Error("cut")), reload, why });
  assert.deepEqual(B.standing(t.working({ remark: "again", remarks: "2" })), { show: "lost", text: "again" });
  assert.deepEqual(B.standing(t.working({ remark: "other", remarks: "3" })), { show: "lost", text: "again" });
  assert.deepEqual(B.standing(t.done(8, { remark: "other", remarks: "3" })), { show: "lost", text: "again" });
  assert.deepEqual(B.standing(t.working({ remark: "again", remarks: "3" })), { show: null, over: true });
  assert.deepEqual(B.standing(t.done(8, { remark: "again", remarks: "3" })), { show: "form", over: true });
  B.forget(t.done().id);
  assert.deepEqual(B.standing(t.done(8, {})), { show: "form" });
});
