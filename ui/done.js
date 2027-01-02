// Finished tasks: the ones waiting for the person to accept them, in the list, and one of them with its report.
import { html, useEffect, useState } from "./vendor/preact-htm.js";
import { api, attempt, enc, go, Err, Loading, ProcessName } from "./lib.js";
import { dotted, repoName } from "./pr.js";
import { t, dayOrTime, labelOf, linked, listTitle, moment, headline, sentences, wakePhrase } from "./text.js";
import { Choices, lineTitle, Places, TextForm } from "./ask.js";
import { forget, onSendBack, sendBack, standing, unsettled } from "./sendback.js";

const FIRST = 3;

/** What became of sending the run back, drawn again as it changes. */
export function useStanding(r) {
  const [, draw] = useState(0);
  useEffect(() => onSendBack(() => draw((n) => n + 1)), []);
  const s = standing(r);
  useEffect(() => { if (s.over) forget(r.id); }, [r.id, s.over]);
  return s;
}

const Busy = ({ children }) => html`<p class="busy" role="status"><span class="spin" aria-hidden="true"></span>${children}</p>`;
export const Words = ({ text }) => html`<div class="said"><span>${t("back.words")}</span><p>${text}</p></div>`;

/** A run just sent back to work, until its first agent begins: the person's words, and what it waits for. */
export const Returned = ({ r }) => html`<${Busy}>${sentences([t("back.again"), wakePhrase(r)])}<//><${Words} text=${r.returned.text} />`;

/** The text that did not get there, above the run as it is now. */
export const Lost = ({ r, s }) => (s.show !== "lost" ? null : html`<div class="lost" role="alert"><p class="err-box">${t("back.lost")}</p><${Words} text=${s.text} />
  <button type="button" class="btn" onClick=${() => forget(r.id)}>${t("back.dismiss")}</button></div>`);

const AGAIN_MS = 3_000;

/** In place of runs that cannot be read: the texts sent back just before, which their pages would show. Reads again until it can. */
export function Unread({ error, run, reload }) {
  const [, draw] = useState(0);
  useEffect(() => onSendBack(() => draw((n) => n + 1)), []);
  const texts = error ? unsettled(run) : [];
  const waits = texts.length > 0;
  // flowd back after a restart may have no event to tell for long
  useEffect(() => {
    if (!waits) return undefined;
    const i = setInterval(reload, AGAIN_MS);
    return () => clearInterval(i);
  }, [waits, reload]);
  if (!waits) return html`<${Loading} error=${error} />`;
  return html`<div class="lost" role="alert"><p class="err-box">${t("back.unknown")}</p>${texts.map((x) => html`<${Words} text=${x.text} key=${x.run} />`)}</div>`;
}

/** The report's line in the list. */
function Sub({ r }) {
  const s = useStanding(r);
  return html`<span class="sub report">${s.show === "sending" ? t("back.sending") : dotted(repoName(r.vars), r.finished.report || t("done.noReport"))}</span>`;
}

export function DoneList({ runs, sel, now }) {
  const [all, setAll] = useState(false);
  // the chosen one is always there, also when it came from a link
  const at = runs.findIndex((r) => sel && r.id === sel.id);
  const shown = all || at >= FIRST ? runs : runs.slice(0, FIRST);
  return html`<section class="donelist"><h2>${t("done.list")} · ${runs.length}</h2>
    ${shown.map((r) => html`<a class="item" href="#/runs/${enc(r.id)}" title=${lineTitle(r)} aria-current=${sel && sel.id === r.id ? "true" : undefined} key=${r.id}>
      <b>${listTitle(r)}</b><span class="age">${dayOrTime(r.finished.at, now)}</span><${Sub} r=${r} /></a>`)}
    ${shown.length < runs.length && html`<button type="button" class="endline more" onClick=${() => setAll(true)}>${t("done.more", { n: runs.length - shown.length })}</button>`}
  </section>`;
}

/** A finished task: what was done, and the person's answer to it. `reload` reads the list again. */
export function DoneTask({ r, now, reload, aside }) {
  const [err, setErr] = useState(null);
  const s = useStanding(r);
  const { ending, at, accepted, report } = r.finished;
  const post = async (what, body) => {
    try {
      await api("POST", `/api/runs/${enc(r.id)}/${what}`, { ...body, ending });
    } catch (e) {
      const code = e.data && e.data.code;
      if (code === "moved") await reload();
      throw code ? new Error(t(`done.${code}`)) : e;
    }
    await reload();
  };
  const back = (text) => {
    go("runs", r.id);
    sendBack(r, text, {
      post: () => api("POST", `/api/runs/${enc(r.id)}/remark`, { text, ending }), reload,
      why: (e) => (e.data && e.data.code ? t(`done.${e.data.code}`) : e.status ? e.message : t("back.cut")),
    });
  };
  // named in the address first: accepted, it leaves the top of the list, and the page would show another one
  const accept = attempt(async () => { go("runs", r.id); await post("accept", { on: !accepted }); }, setErr);
  return html`
    <${Lost} r=${r} s=${s} />
    <div class="topline"><p class="runline"><strong class="ok-text">${t(accepted ? "done.accepted" : "done.list")}</strong>
      <span><${ProcessName}>${labelOf(r)}<//>${repoName(r.vars) ? ` · ${repoName(r.vars)}` : ""}</span><span>${moment(at, now)}</span></p>${aside}</div>
    <h1>${headline(r).title}</h1>
    <${Places} r=${r} />
    <div class="said"><span>${t("done.report")}</span><p>${report ? linked(report).map((x) => (x.href ? html`<a href=${x.href} target="_blank" rel="noreferrer">${x.text}</a>` : x.text)) : t("done.noReport")}</p></div>
    ${s.show === "sending" ? html`<${Busy}>${t("back.sending")}<//><${Words} text=${s.text} />` : html`
      <div><button type="button" class=${`btn${accepted ? "" : " primary"}`} onClick=${accept}>${t(accepted ? "done.unaccept" : "done.accept")}</button></div>
      <${Err} msg=${err} />
      <${TextForm} rows="5" run=${`back ${r.id}`} start=${s.text} label=${t("done.remark")} button=${t("done.back")} send=${back} />
      <${Err} msg=${s.why} />
      <${Choices} r=${r} />`}
    <div class="links"><a class="tl-link" href="#/run/${enc(r.id)}">${t("now.wholeRun")}</a></div>`;
}
