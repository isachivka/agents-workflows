// What was finished: a dashboard over every project, and each project's tasks by day. Its numbers and its lists are counted here from
// one answer, so they cannot disagree, and the days are this browser's.
import { html, useState } from "./vendor/preact-htm.js";
import { useData, useNow, enc, Loading } from "./lib.js";
import { Grip } from "./grip.js";
import { Chart, unitOf } from "./chart.js";
import { dayStart, PeriodPicker, periodOf, WEEK, within } from "./period.js";
import { Fold } from "./side.js";
import { repoName } from "./pr.js";
import { t, tn, getLang, clock, duration, listTitle } from "./text.js";

/** The address of the tasks that name no project. */
export const NONE = "-";

const folder = (task) => String(task.vars.project || "").trim().replace(/\/+$/, "");
const keyOf = (task) => folder(task) || repoName(task.vars) || NONE;

/** The tasks by project, in the order they come (the newest ending first). `name` is null for the ones without a project. */
export function projects(tasks) {
  const by = new Map();
  for (const x of tasks) {
    const key = keyOf(x);
    if (!by.has(key)) by.set(key, { key, name: key === NONE ? null : repoName(x.vars), last: x.finished.at, tasks: [] });
    by.get(key).tasks.push(x);
  }
  const all = [...by.values()];
  // two folders with the same name are two projects: only the whole path tells them apart
  const twice = (p) => p.name && all.some((o) => o !== p && o.name === p.name);
  return all.map((p) => (twice(p) ? { ...p, name: p.key } : p));
}

function median(numbers) {
  if (numbers.length === 0) return null;
  const s = [...numbers].sort((a, b) => a - b), mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Over the period's tasks; only `all` is every one there is. `list` is all the projects, so that one is named here as at the left. */
export function stats(tasks, list, period) {
  const inPeriod = within(period), done = tasks.filter((x) => inPeriod(x.finished.at));
  return {
    done,
    all: tasks.length,
    waiting: done.filter((x) => !x.finished.accepted).length,
    back: done.filter((x) => x.remarks > 0).length,
    usual: median(done.map((x) => x.first - x.created)),
    byProject: list.map((p) => ({ key: p.key, name: p.name, n: p.tasks.filter((x) => inPeriod(x.finished.at)).length })).filter((p) => p.n > 0).sort((a, b) => b.n - a.n),
  };
}

/** The tasks under the day each ended on. */
export function byDay(tasks) {
  const out = [];
  for (const x of tasks) {
    const at = dayStart(x.finished.at);
    if (out.at(-1)?.at !== at) out.push({ at, tasks: [] });
    out.at(-1).tasks.push(x);
  }
  return out;
}

/** What a report says first: its first paragraph. */
export const lead = (report) => (report || "").split("\n").map((s) => s.trim()).find(Boolean) || null;

/** When something ended, in words short enough for a list: "today at 14:20", "yesterday at 18:40", "14 January". */
function when(at, now) {
  const d = dayStart(at);
  if (d === dayStart(now)) return t("shipped.today", { at: clock(at) });
  return d === dayStart(now, 1) ? t("shipped.yesterday", { at: clock(at) }) : date(at, now);
}
/** The year only where the day alone could be taken for a nearer one: in January last December needs none. */
const date = (at, now) => new Date(at).toLocaleDateString(getLang(), { day: "numeric", month: "long", ...(at < dayStart(now, 180) ? { year: "numeric" } : {}) }).replace(/\sг\.$/, "");
const dayName = (at, now) => (at === dayStart(now) ? t("shipped.dayToday") : at === dayStart(now, 1) ? t("shipped.dayYesterday") : date(at, now));
const nameOf = (p) => p.name || t("shipped.none");

const Row = ({ href, name, n, sub, on, cls = "" }) => html`<a class=${`item ${cls}`} href=${href} title=${name} aria-current=${on ? "true" : undefined}><b>${name}</b><span class="age">${n}</span>${sub && html`<span class="sub wide">${sub}</span>`}</a>`;

const Figure = ({ value, label, note }) => html`<div><dt>${label}${note && html`<small>${note}</small>`}</dt><dd>${value}</dd></div>`;

function Tasks({ tasks, list, now }) {
  const names = new Map(list.flatMap((p) => p.tasks.map((x) => [x.id, p.name])));
  return html`<section><h2>${t("shipped.list")}</h2><ol class="recent">${byDay(tasks).map((d) => html`<li key=${d.at}><h3>${dayName(d.at, now)}</h3>
    <ul>${d.tasks.map((x) => html`<li key=${x.id}><span>${listTitle(x)}${names.get(x.id) && html`<span class="muted"> · ${names.get(x.id)}</span>`}</span><span class="age">${clock(x.finished.at)}</span></li>`)}</ul></li>`)}</ol></section>`;
}

function Projects({ shares }) {
  const top = Math.max(...shares.map((p) => p.n));
  return html`<${Fold} id="shipped.projects" title=${t("shipped.byProject")} usual><dl class="shares">${shares.map((p) => html`<dt key=${p.key}>${nameOf(p)}</dt>
    <dd><i style=${{ width: `${(80 * p.n) / top}%` }}></i>${p.n}</dd>`)}</dl><//>`;
}

function Dashboard({ tasks, list, now }) {
  const [pick, setPick] = useState(WEEK);
  const first = Math.min(...tasks.map((x) => x.finished.at));
  const period = periodOf(pick, first, now);
  const s = stats(tasks, list, period);
  return html`<div class="head"><h1>${t("shipped.title")}</h1><${PeriodPicker} pick=${pick} period=${period} first=${first} now=${now} onPick=${setPick} /></div>
    <dl class="figures">
      <${Figure} value=${s.done.length} label=${t("shipped.done")} />
      <${Figure} value=${s.all} label=${t("shipped.all")} />
      <${Figure} value=${s.waiting} label=${t("shipped.waiting")} />
      <${Figure} value=${s.back} label=${t("shipped.back")} />
      <${Figure} value=${s.usual === null ? "—" : duration(s.usual)} label=${t("shipped.usual")} note=${t("shipped.usualNote")} />
    </dl>
    <section><h2>${t(`shipped.by.${unitOf(period)}`)}</h2><${Chart} times=${s.done.map((x) => x.finished.at)} period=${period} onZoom=${setPick} key=${`${period.from} ${period.to}`} /></section>
    ${s.done.length === 0 ? html`<p class="body">${t("shipped.nothing")}</p>` : html`<${Projects} shares=${s.byProject} /><${Tasks} tasks=${s.done} list=${list} now=${now} />`}`;
}

function Changelog({ p, now }) {
  const inWeek = within(periodOf(WEEK, null, now)), week = p.tasks.filter((x) => inWeek(x.finished.at)).length;
  return html`<a class="back" href="#/done">← ${t("shipped.every")}</a>
    <div class="what"><h1>${nameOf(p)}</h1><p class="muted">${tn("shipped.tasks", p.tasks.length)}${week > 0 ? ` · ${t("shipped.ofWeek", { n: week })}` : ""}</p></div>
    <div>${byDay(p.tasks).map((d) => html`<section class="day-log" key=${d.at}><h2>${dayName(d.at, now)}</h2><div>${d.tasks.map((x) => html`<article key=${x.id}>
      <h3><span>${listTitle(x)}</span><span class="age">${clock(x.finished.at)}</span></h3><p>${lead(x.finished.report) || t("done.noReport")}</p></article>`)}</div></section>`)}</div>`;
}

export function Shipped({ arg }) {
  const { data: tasks, error } = useData("/api/done");
  const now = useNow();
  if (!tasks) return html`<div class="page"><${Loading} error=${error} /></div>`;
  const list = projects(tasks);
  const p = arg ? list.find((x) => x.key === arg) : undefined;
  return html`<div class=${`split shipped${p ? " picked" : ""}`}>
    <aside class="list" aria-label=${t("shipped.projects")}>${list.length === 0 ? html`<p class="muted none">${t("shipped.noProjects")}</p>` : html`
      <${Row} href="#/done" name=${t("shipped.every")} n=${tasks.length} on=${!p} cls="every" />
      <section><h2>${t("shipped.projects")} · ${list.length}</h2>
        ${list.map((x) => html`<${Row} href=${`#/done/${enc(x.key)}`} name=${nameOf(x)} n=${x.tasks.length} sub=${when(x.last, now)} on=${x === p} key=${x.key} />`)}</section>`}
    </aside><${Grip} edge="list" />
    <div class="beside"><main class="detail" key=${p ? p.key : ""}>${p ? html`<${Changelog} p=${p} now=${now} />`
      : tasks.length > 0 ? html`<${Dashboard} tasks=${tasks} list=${list} now=${now} />`
      : html`<h1>${t("shipped.empty")}</h1><p class="body">${t("shipped.emptyText")}</p>`}</main></div>
  </div>`;
}