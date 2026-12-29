// The home screen: the runs on the left, the chosen one beside them.
import { html, useState, useEffect } from "./vendor/preact-htm.js";
import { api, useData, useNow, enc, attempt, focus, Icon, Loading } from "./lib.js";
import { repoName } from "./pr.js";
import { t, tn, headline, currentEntry, progress, situation, waitingSince, roundsEnded, runTitle, runLabel, duration, moment, describeRun, stacks,
  thenPhrase, pileShown, processOf } from "./text.js";
import { CardLines, Choices, Dots, isOpen, runName, RunLine, Said, stepSession, WorkLinks, WriteBox } from "./ask.js";

/** Rounds that ended since `since` in the given open runs. The run list only carries the current
 * round, so this reads each repeating run's events; few runs repeat, so a fetch each is fine. */
function useRounds(runs, since) {
  const [rounds, setRounds] = useState([]);
  const ids = (runs || []).filter((r) => isOpen(r) && r.iteration > 1).map((r) => r.id);
  useEffect(() => {
    if (ids.length === 0) { setRounds([]); return undefined; }
    let current = true;
    Promise.all(ids.map((id) => api("GET", `/api/runs/${enc(id)}`).catch(() => null))).then((runs) => {
      if (!current) return;
      setRounds(runs.filter(Boolean).flatMap((d) => roundsEnded(d.events).filter((x) => x.at >= since).map((x) => ({ ...x, run: d.id }))));
    });
    return () => { current = false; };
  }, [runs, since]);
  return rounds;
}



/** Checkboxes, one per process: an unchecked one's runs leave the home screen. */
function ProcessFilter({ hidden, onHidden }) {
  const { data } = useData("/api/processes", false);
  const flip = (name) => { const next = new Set(hidden); if (next.has(name)) next.delete(name); else next.add(name); onHidden(next); };
  return html`<details class="filter" >
    <summary class="btn">${t("filter.button")} · ${hidden.size ? t("filter.some", { n: hidden.size }) : t("filter.all")}</summary>
    <div class="box filter-list">
      ${(data || []).map((p) => html`<label class="check" key=${p.name}><input type="checkbox" checked=${!hidden.has(p.name)} onChange=${() => flip(p.name)} />
        <span>${p.label || p.name}${p.label && html` <span class="muted small mono">${p.name}</span>`}</span></label>`)}
      ${hidden.size > 0 && html`<button class="btn quiet" onClick=${() => onHidden(new Set())}>${t("filter.showAll")}</button>`}
    </div></details>`;
}


/** One run in the list. */
function Item({ r, now, on }) {
  const cur = currentEntry(r);
  const p = progress(r);
  const live = isOpen(r);
  const h = headline(r);
  const working = live && !r.needsYou;
  const since = r.needsYou ? waitingSince(r) : r.agentWait ? r.agentWait.since : (cur && cur.startedAt) || r.updated;
  return html`<a class="item" href="#/runs/${enc(r.id)}" aria-current=${on ? "true" : undefined}>
    <b>${runTitle(r) || runName(r)}</b><span class="age">${live ? duration(now - since) : moment(r.updated, now)}</span>
    <span class=${`sub${live ? "" : " wide"}`}>${r.needsYou ? `${h.kind} · ${situation(r) === "agentAsks" ? h.title : h.step}` : live ? h.step : [t(`st.${r.status}`), r.label].join(" · ")}</span>${live && html`<span class="cnt">${p.i}/${p.n}</span>`}
    ${working && html`<${Dots} r=${r} />`}
  </a>`;
}

const Group = ({ name, n, you, children }) => html`<section class="group"><h2 class=${you ? "you-text" : ""}>${name} · ${n}</h2>${children}</section>`;

export function Now({ arg, hidden, onHidden }) {
  const { data, error } = useData("/api/runs?all=1");
  const now = useNow();
  const [older, setOlder] = useState(false);
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  const allRounds = useRounds(data, dayStart);
  if (!data) return html`<div class="page"><${Loading} error=${error} /></div>`;
  // a run working inside another on the same agent stands for both: one line, the other named in it
  const allPiles = stacks(data.filter(isOpen));
  const piles = allPiles.filter((x) => pileShown(x, hidden));
  const off = allPiles.filter((x) => !pileShown(x, hidden));
  const offWaiting = off.filter((x) => x.top.needsYou).length;
  const rounds = allRounds.filter((round) => !hidden.has(processOf(round.run)));
  const waiting = piles.filter((x) => x.top.needsYou).sort((a, b) => waitingSince(a.top) - waitingSince(b.top));
  const working = piles.filter((x) => !x.top.needsYou);
  const finished = data.filter((r) => !isOpen(r) && !hidden.has(r.process));
  const today = finished.filter((r) => r.updated >= dayStart);
  // a repeating run's finished rounds sit among the finished runs, newest first
  const rows = [...(older ? finished.slice(0, 50) : today).map((r) => ({ at: r.updated, r })), ...rounds.map((round) => ({ at: round.at, round }))]
    .sort((a, b) => b.at - a.at);
  const first = (waiting[0] || working[0] || { top: rows.map((x) => x.r).find(Boolean) }).top;
  const sel = data.find((r) => r.id === arg) || first;
  const under = ((allPiles.find((x) => sel && x.top.id === sel.id)) || { under: [] }).under;
  const item = (r) => html`<${Item} r=${r} now=${now} on=${sel && sel.id === r.id} key=${r.id} />`;
  return html`<div class=${`split${arg ? " picked" : ""}`}>
    <aside class="list" aria-label=${t("now.runs")}>
      ${waiting.length > 0 && html`<${Group} name=${t("now.waiting")} n=${waiting.length} you>${waiting.map((x) => item(x.top))}<//>`}
      ${working.length > 0 && html`<${Group} name=${t("now.working")} n=${working.length}>${working.map((x) => item(x.top))}<//>`}
      ${(finished.length > 0 || rounds.length > 0) && html`<${Group} name=${t(older ? "now.recent" : "now.finished")} n=${rows.length}>
        ${rows.map((x) => (x.r ? item(x.r) : html`<a class="item" href="#/run/${enc(x.round.run)}" key=${`${x.round.run}/${x.round.iteration}`}>
          <b>${runLabel(x.round.run)}</b><span class="age">${moment(x.round.at, now)}</span>
          <span class="sub wide">${[t("run.round", { n: x.round.iteration }), x.round.note].filter(Boolean).join(" · ")}</span></a>`))}
        ${!older && finished.length > today.length && html`<button class="btn quiet" onClick=${() => setOlder(true)}>${t("now.older")}</button>`}<//>`}
      <div class="listfoot"><${ProcessFilter} hidden=${hidden} onHidden=${onHidden} />
        ${off.length > 0 && html`<p class=${`small ${offWaiting ? "you-text" : "muted"}`}>${tn("filter.hidden", off.length)}${offWaiting ? ` · ${t("filter.hiddenWait", { n: offWaiting })}` : ""}</p>`}</div>
    </aside>
    <main class="detail">${sel
      ? html`<a class="back" href="#/runs">← ${t("now.all")}</a><${Detail} r=${sel} under=${under} now=${now} key=${sel.id} />`
      : html`<h1>${t("now.lead.calm")}</h1><p class="lead">${t("now.empty")}</p><p><a class="btn primary" href="#/processes">${t("now.start")}</a></p>`}</main>
  </div>`;
}

function Detail({ r, under, now }) {
  const [err, setErr] = useState(null);
  const h = headline(r);
  const d = describeRun(r);
  const p = progress(r);
  const sid = stepSession(r);
  const live = isOpen(r);
  return html`
    <${RunLine} r=${r} now=${now} named=${r.needsYou} />
    <h1>${h.title}</h1>
    <${CardLines} card=${r.card} />
    ${r.needsYou ? html`<${Said} r=${r} />`
      : html`<p class="body">${live ? [h.step, d.detail, t("now.nothingNeeded")].filter(Boolean).join(". ") + "." : t(`now.ended.${r.status}`)}</p>`}
    ${situation(r) === "human" && d.detail && html`<p class="body">${d.detail}</p>`}
    <${Choices} r=${r} />
    <${WriteBox} r=${r} />
    <section class="where"><h2>${live ? `${t("now.stepOf", { i: p.i, n: p.n })}: ${h.step}` : t("now.stepsOver")}</h2>
      <${Dots} r=${r} big />
      ${under.map((u) => html`<p class="small muted" key=${u.id}>${t("stack.under")}: <a href="#/run/${enc(u.id)}">${runLabel(u.id)}</a>${thenPhrase(u) ? `, ${thenPhrase(u)}` : ""}</p>`)}
      <div class="links"><a class="tl-link" href="#/run/${enc(r.id)}">${t("now.wholeRun")}</a>
        ${sid && html`<button class="tl-link" onClick=${focus(sid, setErr)}>${t("act.terminal")}</button>`}
        <${WorkLinks} r=${r} /></div>
      ${err && html`<p class="err-box" role="alert">${err}</p>`}
    </section>`;
}
