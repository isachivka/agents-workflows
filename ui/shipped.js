// What was finished: a dashboard over every project, and each project's tasks by day. Its numbers and its lists are counted here from
// one answer, so they cannot disagree, and the days are this browser's.
import { html } from "./vendor/preact-htm.js";
import { useData, useNow, enc, Loading } from "./lib.js";
import { Grip } from "./grip.js";
import { repoName } from "./pr.js";
import { t, tn, getLang, clock, duration, listTitle } from "./text.js";

/** The address of the tasks that name no project. */
export const NONE = "-";
const WEEK = 7, DAYS = 14;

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
