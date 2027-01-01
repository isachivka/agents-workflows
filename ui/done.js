// Finished tasks: the ones waiting for the person to accept them, in the list, and one of them with its report.
import { html, useState } from "./vendor/preact-htm.js";
import { api, attempt, enc, go, Err, ProcessName } from "./lib.js";
import { repoName } from "./pr.js";
import { t, dayOrTime, labelOf, linked, listTitle, moment, nameOf, headline } from "./text.js";
import { Choices, Places, TextForm } from "./ask.js";

const FIRST = 3;

export function DoneList({ runs, sel, now }) {
  const [all, setAll] = useState(false);
  // the chosen one is always there, also when it came from a link
  const at = runs.findIndex((r) => sel && r.id === sel.id);
  const shown = all || at >= FIRST ? runs : runs.slice(0, FIRST);
  return html`<section class="donelist"><h2>${t("done.list")} · ${runs.length}</h2>
    ${shown.map((r) => html`<a class="item" href="#/runs/${enc(r.id)}" title=${nameOf(r) || undefined} aria-current=${sel && sel.id === r.id ? "true" : undefined} key=${r.id}>
      <b>${listTitle(r)}</b><span class="age">${dayOrTime(r.finished.at, now)}</span><span class="sub report">${r.finished.report || t("done.noReport")}</span></a>`)}
    ${shown.length < runs.length && html`<button type="button" class="endline more" onClick=${() => setAll(true)}>${t("done.more", { n: runs.length - shown.length })}</button>`}
  </section>`;
}

/** A finished task: what was done, and the person's answer to it. `reload` reads the list again. */
export function DoneTask({ r, now, reload, aside }) {
  const [err, setErr] = useState(null);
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
  // named in the address first: accepted, it leaves the top of the list, and the page would show another one
  const accept = attempt(async () => { go("runs", r.id); await post("accept", { on: !accepted }); }, setErr);
  return html`
    <div class="topline"><p class="runline"><strong class="ok-text">${t(accepted ? "done.accepted" : "done.list")}</strong>
      <span><${ProcessName}>${labelOf(r)}<//>${repoName(r.vars) ? ` · ${repoName(r.vars)}` : ""}</span><span>${moment(at, now)}</span></p>${aside}</div>
    <h1>${headline(r).title}</h1>
    <${Places} r=${r} />
    <div class="said"><span>${t("done.report")}</span><p>${report ? linked(report).map((x) => (x.href ? html`<a href=${x.href} target="_blank" rel="noreferrer">${x.text}</a>` : x.text)) : t("done.noReport")}</p></div>
    <div><button type="button" class=${`btn${accepted ? "" : " primary"}`} onClick=${accept}>${t(accepted ? "done.unaccept" : "done.accept")}</button></div>
    <${Err} msg=${err} />
    <${TextForm} run=${r.id} label=${t("done.remark")} button=${t("done.back")} send=${(text) => post("remark", { text })} />
    <${Choices} r=${r} />
    <div class="links"><a class="tl-link" href="#/run/${enc(r.id)}">${t("now.wholeRun")}</a></div>`;
}
