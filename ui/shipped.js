// What was finished: a dashboard over every project, and each project's tasks by day. Its numbers and its lists are counted here from
// one answer, so they cannot disagree, and the days are this browser's.
import { html } from "./vendor/preact-htm.js";
import { useData, useNow, enc, Loading } from "./lib.js";
import { Grip } from "./grip.js";
import { repoName } from "./pr.js";
import { t, tn, getLang, clock, duration, listTitle } from "./text.js";

/** The address of the tasks that name no project. */
export const NONE = "-";
const WEEK = 7, DAYS = 14, LATEST = 10;

const folder = (task) => String(task.vars.project || "").trim().replace(/\/+$/, "");
const keyOf = (task) => folder(task) || repoName(task.vars) || NONE;

/** The day `back` days before the one `at` falls on: when it begins. By the calendar, as a day is not always 24 hours. */
export function dayStart(at, back = 0) {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
}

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

const inWeek = (now) => (x) => x.finished.at >= dayStart(now, WEEK - 1);

function median(numbers) {
  if (numbers.length === 0) return null;
  const s = [...numbers].sort((a, b) => a - b), mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function stats(tasks, now) {
  const perDay = new Map();
  for (const x of tasks) { const at = dayStart(x.finished.at); perDay.set(at, (perDay.get(at) || 0) + 1); }
  return {
    week: tasks.filter(inWeek(now)).length,
    all: tasks.length,
    waiting: tasks.filter((x) => !x.finished.accepted).length,
    back: tasks.filter((x) => x.remarks > 0).length,
    usual: median(tasks.map((x) => x.first - x.created)),
    days: Array.from({ length: DAYS }, (_, i) => dayStart(now, DAYS - 1 - i)).map((at) => ({ at, n: perDay.get(at) || 0 })),
    byProject: projects(tasks).map((p) => ({ key: p.key, name: p.name, n: p.tasks.filter(inWeek(now)).length })).filter((p) => p.n > 0).sort((a, b) => b.n - a.n),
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

/** One bar a day; the number stands over it, so there is no scale to read. */
function Days({ days, now }) {
  const top = Math.max(1, ...days.map((d) => d.n));
  return html`<section><h2>${t("shipped.byDay")}</h2><ol class="days">${days.map(({ at, n }, i) => html`<li key=${at} title=${`${date(at, now)}: ${n}`}>
    <span class="col">${n > 0 ? html`<span>${n}</span><i style=${{ height: `${Math.round((108 * n) / top)}px` }}></i>` : html`<span class="unseen">0</span>`}</span>
    <span>${new Date(at).getDate()}</span>${i === 0 || new Date(at).getDate() === 1 ? html`<small>${new Date(at).toLocaleDateString(getLang(), { month: "short" })}</small>` : i === days.length - 1 ? html`<small class="now">${t("shipped.now")}</small>` : ""}</li>`)}</ol></section>`;
}

/** The tasks that ended last, of every project. `list` is all the projects, so one is named here as at the left. */
function Latest({ tasks, list, now }) {
  const names = new Map(list.flatMap((p) => p.tasks.map((x) => [x.id, p.name])));
  return html`<section><h2>${t("shipped.recent")}</h2><ol class="recent">${byDay(tasks.slice(0, LATEST)).map((d) => html`<li key=${d.at}><h3>${dayName(d.at, now)}</h3>
    <ul>${d.tasks.map((x) => html`<li key=${x.id}><span>${listTitle(x)}${names.get(x.id) && html`<span class="muted"> · ${names.get(x.id)}</span>`}</span><span class="age">${clock(x.finished.at)}</span></li>`)}</ul></li>`)}</ol></section>`;
}

function Dashboard({ tasks, list, now }) {
  const s = stats(tasks, now);
  const top = Math.max(1, ...s.byProject.map((p) => p.n));
  return html`<h1>${t("shipped.title")}</h1>
    <dl class="figures">
      <${Figure} value=${s.week} label=${t("shipped.week")} />
      <${Figure} value=${s.all} label=${t("shipped.all")} />
      <${Figure} value=${s.waiting} label=${t("shipped.waiting")} />
      <${Figure} value=${s.back} label=${t("shipped.back")} />
      <${Figure} value=${duration(s.usual)} label=${t("shipped.usual")} note=${t("shipped.usualNote")} />
    </dl>
    <${Days} days=${s.days} now=${now} />
    ${s.byProject.length > 0 && html`<section><h2>${t("shipped.byProject")}</h2><dl class="shares">${s.byProject.map((p) => html`<dt key=${p.key}>${nameOf(p)}</dt>
      <dd><i style=${{ width: `${(80 * p.n) / top}%` }}></i>${p.n}</dd>`)}</dl></section>`}
    <${Latest} tasks=${tasks} list=${list} now=${now} />`;
}

function Changelog({ p, now }) {
  const week = p.tasks.filter(inWeek(now)).length;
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
