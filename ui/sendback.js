// What the person sent a finished task back with, kept until it is known how that went: the form it was written in may be
// gone by then (another run chosen, the list drawn anew). No imports, so the tests run it as it is.

/** by run: `{ending, remarks, text, state: "sending" | "sent" | "failed", why}` */
const sent = new Map();
const hearers = new Set();
const tell = () => { for (const fn of [...hearers]) fn(); };
export const onSendBack = (fn) => { hearers.add(fn); return () => { hearers.delete(fn); }; };
export const forget = (id) => { if (sent.delete(id)) tell(); };

const remarks = (r) => Number(r.vars.remarks) || 0;

/** Sends once for an ending. `post` may fail; `reload` reads the runs again; `why` puts an error into words. Never throws. */
export async function sendBack(r, text, { post, reload, why }) {
  const { ending } = r.finished;
  const had = sent.get(r.id);
  if (had && had.ending === ending && had.state !== "failed") return;
  const mine = { ending, remarks: remarks(r), text, state: "sending", why: null };
  sent.set(r.id, mine);
  tell();
  const end = (state, reason) => { mine.state = state; mine.why = reason; tell(); };
  try {
    await post();
  } catch (e) {
    await reload().catch(() => {}); // where the run is now decides what the failure means
    return end("failed", why(e));
  }
  end("sent", null);
  await reload().catch(() => {}); // the next event reads it
}

/** What is not known to have got there, of one run or of all: shown by itself while the runs cannot be read. */
export const unsettled = (id) => [...sent].filter(([run, s]) => s.state !== "sent" && (!id || run === id)).map(([run, s]) => ({ run, text: s.text }));

/**
 * What to show for the run as it was read last: "form" (with `why` and `text` after a failure), "sending" in its place, "lost"
 * (the run is elsewhere and the text did not get there), or null, the run as usual. `over`: it got there after all.
 */
export function standing(r) {
  const s = sent.get(r.id);
  const usual = { show: r.finished ? "form" : null };
  if (!s) return usual;
  if (r.finished && r.finished.ending === s.ending) return s.state === "failed" ? { show: "form", why: s.why, text: s.text } : { show: "sending", text: s.text };
  if (s.state !== "failed") return usual;
  // the answer was lost on the way, or a second page sent the same: it is there
  if (r.vars.remark === s.text && remarks(r) > s.remarks) return { ...usual, over: true };
  return { show: "lost", text: s.text };
}
