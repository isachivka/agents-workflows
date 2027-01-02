// The period a page looks at, as in Grafana: a button with quick ranges and two dates, arrows to the neighbouring periods, and zooming out.
import { html, useEffect, useRef, useState } from "./vendor/preact-htm.js";
import { Icon } from "./lib.js";
import { t, getLang } from "./text.js";

/** The day `back` days before the one `at` falls on: when it begins. By the calendar, as a day is not always 24 hours. */
export function dayStart(at, back = 0) {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
}

// A pick is the last days until today, everything, or two dates. A period is its first and its last day, both in it.
export const WEEK = { last: 7 };
const QUICK = [{ last: 1 }, WEEK, { last: 30 }, { last: 90 }, { last: 365 }, { all: true }];

/** `first` is when the oldest task ended. */
export function periodOf(pick, first, now) {
  if (pick.last) return { from: dayStart(now, pick.last - 1), to: dayStart(now) };
  return pick.all ? { from: dayStart(first), to: dayStart(now) } : pick;
}

export const within = ({ from, to }) => (at) => at >= from && at < dayStart(to, -1);

const length = ({ from, to }) => Math.round((to - from) / 86_400_000) + 1;
const ending = (to, days) => ({ from: dayStart(to, days - 1), to });

/** The period of the same length right before this one (-1) or after it (1), never past today. */
export const shift = (period, way, now) => ending(Math.min(dayStart(period.to, -way * length(period)), dayStart(now)), length(period));

/** Twice as long around the same middle, never past today. */
export const widen = (period, now) => ending(Math.min(dayStart(period.to, -Math.ceil(length(period) / 2)), dayStart(now)), 2 * length(period));

const quickName = ({ last }) => (last === 1 ? t("period.today") : last ? t("period.last", { n: last }) : t("period.all"));
export const dates = ({ from, to }) => new Intl.DateTimeFormat(getLang(), { day: "numeric", month: "short", year: "numeric" }).formatRange(from, to).replace(/\sг\./g, "");

/** A day as a date field writes it, and back. */
const toField = (at) => { const d = new Date(at); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-"); };
const fromField = (text) => { const [y, m, d] = text.split("-").map(Number); return new Date(y, m - 1, d).getTime(); };

function Choice({ pick, period, now, choose }) {
  const from = useRef(null), to = useRef(null);
  const apply = (e) => {
    e.preventDefault();
    const [a, b] = [from, to].map((field) => fromField(field.current.value)).sort((x, y) => x - y);
    choose({ from: a, to: b });
  };
  const field = (ref, name) => html`<label>${t(`period.${name}`)}<input type="date" required min="2000-01-01" max=${toField(now)} defaultValue=${toField(period[name])} ref=${ref} /></label>`;
  return html`<div class="choice">
    <form onSubmit=${apply}><h3>${t("period.dates")}</h3>${field(from, "from")}${field(to, "to")}<button class="btn primary">${t("period.apply")}</button></form>
    <div class="quick">${QUICK.map((q) => html`<button type="button" aria-pressed=${q.last === pick.last && q.all === pick.all} onClick=${() => choose(q)} key=${quickName(q)}>${quickName(q)}</button>`)}</div>
  </div>`;
}

export function PeriodPicker({ pick, period, first, now, onPick }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (e) => { if (!box.current.contains(e.target)) setOpen(false); };
    const escape = (e) => { if (e.key === "Escape") setOpen(false); };
    addEventListener("pointerdown", outside);
    addEventListener("keydown", escape);
    return () => { removeEventListener("pointerdown", outside); removeEventListener("keydown", escape); };
  }, [open]);
  const choose = (next) => { setOpen(false); onPick(next); };
  const oldest = period.from <= dayStart(first), newest = period.to >= dayStart(now);
  const step = (name, icon, off, next) => html`<button type="button" class="btn" title=${t(`period.${name}`)} aria-label=${t(`period.${name}`)} disabled=${off} onClick=${() => onPick(next())}><${Icon} name=${icon} size=${18} /></button>`;
  return html`<div class="period" ref=${box}>
    ${step("earlier", "left", oldest, () => shift(period, -1, now))}
    <button type="button" class="btn" aria-expanded=${open} onClick=${() => setOpen(!open)}><${Icon} name="wait" size=${18} />${pick.from ? dates(period) : quickName(pick)}<${Icon} name="down" size=${16} /></button>
    ${step("later", "right", newest, () => shift(period, 1, now))}
    ${step("wider", "zoomOut", oldest && newest, () => widen(period, now))}
    ${open && html`<${Choice} pick=${pick} period=${period} now=${now} choose=${choose} />`}
  </div>`;
}
