// The home screen: the runs on the left, the chosen one beside them.
import { html, useState, useEffect } from "./vendor/preact-htm.js";
import { api, useData, useNow, enc, Icon, Loading, ProcessName } from "./lib.js";
import { Grip } from "./grip.js";
import { dotted, repoName } from "./pr.js";
import { Inbox, NEW } from "./inbox.js";
import { TaskAutopilot } from "./autopilot.js";
import { savedSide, saveSide, Side } from "./side.js";
import { t, tn, getLang, labelOf, listProcess, sentences, listTitle, headline, currentEntry, progress, situation, waitingSince, roundsEnded, runTitle, runLabel, duration, moment, describeRun, stacks,
  thenPhrase, pileShown, processOf, toAccept } from "./text.js";
import { DoneList, DoneTask, Lost, Returned, Unread, useStanding, Words } from "./done.js";
import { Bar, CardLines, Choices, isOpen, lineTitle, Places, runName, RunLine, Said, WriteBox } from "./ask.js";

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
        <span><${ProcessName}>${labelOf(p)}<//>${p.label && html` <span class="muted small mono">${p.name}</span>`}</span></label>`)}
      ${hidden.size > 0 && html`<button class="btn quiet" onClick=${() => onHidden(new Set())}>${t("filter.showAll")}</button>`}
    </div></details>`;
}


/** The run's process and its project. */
function ProcessLine({ r }) {
  const process = listProcess(r), repo = repoName(r.vars);
  if (!process) return repo && html`<span class="process">${repo}</span>`;
  return html`<span class="process"><${ProcessName}>${dotted(process, repo)}<//></span>`;
}

/** A run that needs the person: what it is about, its process and what it needs. */
function Waiting({ r, now, on }) {
  const h = headline(r);
  const p = progress(r);
  return html`<a class="item" href="#/runs/${enc(r.id)}" title=${lineTitle(r)} aria-current=${on ? "true" : undefined}>
    <b>${listTitle(r)}</b><span class="age">${duration(now - waitingSince(r))}</span>
    <${ProcessLine} r=${r} />
    <span class="sub">${h.kind} · ${["agentAsks", "stuck"].includes(situation(r)) ? h.title : h.step}</span><span class="cnt">${p.i}/${p.n}</span>
  </a>`;
}

/** A run that works on its own: its name, its process and how far along it is. */
const Working = ({ r, on }) => html`<a class="item line" href="#/runs/${enc(r.id)}" title=${lineTitle(r)} aria-current=${on ? "true" : undefined}>
  <span>${listTitle(r)}</span><${ProcessLine} r=${r} /><${Bar} r=${r} /></a>`;

/** What ended, one quiet line each, under its day once it is not today's. */
function Finished({ rows, dayStart, sel }) {
  let day = null;
  // one task often goes through several processes: then the process tells the lines apart
  const seen = {};
  for (const { r } of rows) if (r) (seen[listTitle(r)] ??= new Set()).add(r.process);
  const name = (r) => (seen[listTitle(r)].size > 1 ? html`${listTitle(r)} · <${ProcessName}>${labelOf(r)}<//>` : listTitle(r));
  return rows.map(({ at, r, round }) => {
    const d = at >= dayStart ? null : new Date(at).toLocaleDateString(getLang(), { day: "numeric", month: "long" });
    const head = d !== day && d ? html`<h3 class="day">${d}</h3>` : null;
    day = d;
    const repo = r && repoName(r.vars);
    const time = html`<span class="age">${repo && html`<span class="repo">${repo}</span>`}<span>${repo ? " · " : ""}${moment(at, at)}</span></span>`;
    return html`${head}${r
      ? html`<a class="item past" href="#/runs/${enc(r.id)}" title=${lineTitle(r)} aria-current=${sel && sel.id === r.id ? "true" : undefined} key=${r.id}><span>${name(r)}</span>${time}</a>`
      : html`<a class="item past" href="#/run/${enc(round.run)}" title=${round.note || undefined} key=${`${round.run}/${round.iteration}`}><span>${runLabel(round.run)} · ${t("run.round", { n: round.iteration })}</span>${time}</a>`}`;
  });
}

/** What ended, apart: the runs that finished and the ones the person interrupted, newest first. */
export function endedRuns(runs, hidden) {
  const of = (status) => runs.filter((r) => r.status === status && !hidden.has(r.process)).sort((a, b) => b.updated - a.updated);
  return { finished: of("done"), interrupted: of("stopped") };
}

/** Whether the interrupted ones are unfolded: as the person left them, else only while one of them is the run shown. */
export const interruptedOpen = (choice, sel) => choice ?? Boolean(sel && sel.status === "stopped");

/** Where to ask for the run in the address when the list does not carry it: the list ends at 200, and an accepted task can be older. */
export const outside = (all, arg) => (all && arg && arg !== NEW && !all.some((r) => r.id === arg) ? `/api/runs/${enc(arg)}` : null);

/** The run to show. The one in the address, also from outside the list; null while it is on its way, as another run's buttons must
 * not stand under its address. `first` only without an address, or when there is no such run. */
export function chosen(all, arg, one, first) {
  if (!outside(all, arg)) return all.find((r) => r.id === arg) || first;
  if (one.data && one.data.id === arg) return one.data;
  return one.error && one.error.status === 404 ? first : null;
}

export function Now({ arg, hidden, onHidden }) {
  const { data: all, error, reload: reloadList } = useData("/api/runs?all=1");
  const apart = outside(all, arg);
  const one = useData(apart);
  const reload = () => Promise.all([reloadList(), one.reload()]);
  const { data: inbox } = useData("/api/inbox", false);
  // the router works for the others: a line of its own only when it needs the person
  const data = all && all.filter((r) => !r.inbox || r.needsYou);
  const now = useNow();
  const [older, setOlder] = useState(false);
  const [past, setPast] = useState(null);
  const [cut, setCut] = useState(null);
  const [side, setSide] = useState(savedSide);
  const flipSide = () => { saveSide(!side); setSide(!side); };
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  const allRounds = useRounds(data, dayStart);
  if (!data) return html`<div class="page"><${Unread} error=${error} reload=${reloadList} /></div>`;
  // a run working inside another on the same agent stands for both: one line, the other named in it
  const allPiles = stacks(data.filter(isOpen));
  const piles = allPiles.filter((x) => pileShown(x, hidden));
  const off = allPiles.filter((x) => !pileShown(x, hidden));
  const offWaiting = off.filter((x) => x.top.needsYou).length;
  const rounds = allRounds.filter((round) => !hidden.has(processOf(round.run)));
  const waiting = piles.filter((x) => x.top.needsYou).sort((a, b) => waitingSince(a.top) - waitingSince(b.top));
  const working = piles.filter((x) => !x.top.needsYou);
  const ended = endedRuns(data, hidden);
  const { interrupted } = ended;
  // a task is over once the person accepted it: until then it is not among what ended
  const done = toAccept(ended.finished);
  const finished = ended.finished.filter((r) => !done.includes(r));
  const today = finished.filter((r) => r.updated >= dayStart);
  // a repeating run's finished rounds sit among the finished runs, newest first
  const rows = [...(older ? finished.slice(0, 50) : today).map((r) => ({ at: r.updated, r })), ...rounds.map((round) => ({ at: round.at, round }))]
    .sort((a, b) => b.at - a.at);
  const endedToday = rows.filter((x) => x.at >= dayStart);
  const first = (waiting[0] || working[0] || { top: done[0] || rows.map((x) => x.r).find(Boolean) || interrupted[0] }).top;
  // nothing waits for the person: the field is what they came for
  const writing = Boolean(inbox && inbox.on && (arg === NEW || (!arg && !waiting.length)));
  const sel = writing ? null : chosen(all, arg, one, first);
  // what ended stays folded until asked for, or until there is nothing else to show
  const showPast = past ?? ((piles.length === 0 && done.length === 0) || Boolean(sel && sel.status === "done" && !done.includes(sel)));
  const showCut = interruptedOpen(cut, sel);
  const under = ((allPiles.find((x) => sel && x.top.id === sel.id)) || { under: [] }).under;
  const on = (r) => Boolean(sel && sel.id === r.id);
  return html`<div class=${`split${arg ? " picked" : ""}`}>
    <aside class="list" aria-label=${t("now.runs")}>
      ${inbox && inbox.on && html`<a class="item compose" href="#/runs/${NEW}" aria-current=${writing ? "true" : undefined}><${Icon} name="edit" size=${18} />${t("inbox.row")}</a>`}
      ${waiting.length > 0 && html`<section><h2 class="you-text">${t("now.waiting")} · ${waiting.length}</h2>
        ${waiting.map((x) => html`<${Waiting} r=${x.top} now=${now} on=${on(x.top)} key=${x.top.id} />`)}</section>`}
      ${done.length > 0 && html`<${DoneList} runs=${done} sel=${sel} now=${now} />`}
      ${working.length > 0 && html`<section class="works"><h2>${t("now.working")} · ${working.length}</h2>
        ${working.map((x) => html`<${Working} r=${x.top} on=${on(x.top)} key=${x.top.id} />`)}</section>`}
      ${(finished.length > 0 || rounds.length > 0) && html`<section class="ended">
        <button type="button" class="endline" aria-expanded=${showPast} onClick=${() => setPast(!showPast)}>${endedToday.length
          ? tn("now.endedToday", endedToday.length, { at: moment(endedToday[0].at, now) }) : t("now.noneToday")}</button>
        ${showPast && html`<${Finished} rows=${rows} dayStart=${dayStart} sel=${sel} />
          ${!older && finished.length > today.length && html`<button class="btn quiet" onClick=${() => setOlder(true)}>${t("now.older")}</button>`}`}
      </section>`}
      ${interrupted.length > 0 && html`<section class="ended cut">
        <button type="button" class="endline" aria-expanded=${showCut} onClick=${() => setCut(!showCut)}>${t("now.interrupted")} · ${interrupted.length}</button>
        ${showCut && html`<${Finished} rows=${interrupted.slice(0, 50).map((r) => ({ at: r.updated, r }))} dayStart=${dayStart} sel=${sel} />`}
      </section>`}
      <div class="listfoot"><${ProcessFilter} hidden=${hidden} onHidden=${onHidden} />
        ${off.length > 0 && html`<p class=${`small ${offWaiting ? "you-text" : "muted"}`}>${tn("filter.hidden", off.length)}${offWaiting ? ` · ${t("filter.hiddenWait", { n: offWaiting })}` : ""}</p>`}</div>
    </aside><${Grip} edge="list" />
    <div class="beside"><main class="detail" key=${writing ? NEW : sel ? sel.id : ""}>${writing
      ? html`<a class="back" href="#/runs">← ${t("now.all")}</a><${Inbox} runs=${all} now=${now} />` : sel
      ? html`<a class="back" href="#/runs">← ${t("now.all")}</a><${Detail} r=${sel} under=${under} now=${now} side=${side} onSide=${flipSide} reload=${reload} key=${sel.id} />`
      : apart ? html`<a class="back" href="#/runs">← ${t("now.all")}</a><${Unread} error=${one.error} run=${arg} reload=${one.reload} />`
      : html`<h1>${t("now.lead.calm")}</h1><p class="lead">${t("now.empty")}</p><p><a class="btn primary" href="#/processes">${t("now.start")}</a></p>`}</main>
      ${sel && side && html`<${Grip} edge="side" /><${Side} from=${sel} now=${now} key=${sel.id} />`}</div>
  </div>`;
}

function Detail({ r, under, now, side, onSide, reload }) {
  const back = useStanding(r);
  const aside = html`<button type="button" class="btn quiet" aria-expanded=${side} aria-controls="side" onClick=${onSide}>${t(side ? "side.hide" : "side.show")}</button>`;
  if (r.finished) return html`<${DoneTask} r=${r} now=${now} reload=${reload} aside=${aside} />`;
  const h = headline(r);
  const d = describeRun(r);
  const p = progress(r);
  const live = isOpen(r);
  return html`
    <${Lost} r=${r} s=${back} />
    <div class="topline"><${RunLine} r=${r} now=${now} named=${r.needsYou} />${aside}</div>
    <h1>${h.title}</h1>
    ${!r.returned && html`<${CardLines} card=${r.card} />`}
    <${Places} r=${r} />
    ${r.returned && !r.needsYou ? html`<${Returned} r=${r} />` : r.needsYou ? html`<${Said} r=${r} />${r.returned && html`<${Words} text=${r.returned.text} />`}`
      : html`<p class="body">${live ? sentences([h.step, d.detail, t("now.nothingNeeded")]) : t(`now.ended.${r.status}`)}</p>`}
    ${situation(r) === "human" && d.detail && html`<p class="body">${d.detail}</p>`}
    <${Choices} r=${r} />
    <${TaskAutopilot} r=${r} />
    <${WriteBox} r=${r} />
    <section class="where"><h2>${live ? `${t("now.stepOf", { i: p.i, n: p.n })}: ${h.step}` : r.status === "stopped" ? t("now.stepOf", { i: p.i, n: p.n }) : t("now.stepsOver")}</h2>
      <${Bar} r=${r} big />
      ${under.map((u) => html`<p class="small muted" key=${u.id}>${t("stack.under")}: <a href="#/run/${enc(u.id)}">${runLabel(u.id)}</a>${thenPhrase(u) ? `, ${thenPhrase(u)}` : ""}</p>`)}
      <div class="links"><a class="tl-link" href="#/run/${enc(r.id)}">${t("now.wholeRun")}</a></div>
    </section>`;
}
