// How many things happened over a period, as bars. Dragging over them zooms in on that part of it.
import { html, useRef, useState } from "./vendor/preact-htm.js";
import { dates, dayStart } from "./period.js";
import { getLang } from "./text.js";

const LABELS = 10, DRAG_PX = 5;

const NEXT = {
  day: (at) => dayStart(at, -1),
  week: (at) => dayStart(at, ((new Date(at).getDay() + 6) % 7) - 7), // the next Monday
  month: (at) => new Date(new Date(at).getFullYear(), new Date(at).getMonth() + 1, 1).getTime(),
};

/** One bar for a day, a week or a month, so that a long period still has bars wide enough to see. */
export const unitOf = ({ from, to }) => (dayStart(from, -62) > to ? "day" : dayStart(from, -370) > to ? "week" : "month");

export function buckets(times, period) {
  const next = NEXT[unitOf(period)], end = dayStart(period.to, -1), out = [];
  for (let from = period.from; from < end; from = next(from)) {
    const until = Math.min(next(from), end);
    out.push({ from, to: dayStart(until, 1), n: times.filter((at) => at >= from && at < until).length });
  }
  return out;
}

/** Round numbers for the lines behind the bars, the highest one not under any bar. */
export function ticks(most) {
  const power = 10 ** Math.floor(Math.log10(Math.max(1, most / 4)));
  const step = [1, 2, 5, 10].map((n) => n * power).find((s) => s * 4 >= most);
  return Array.from({ length: Math.max(1, Math.ceil(most / step)) + 1 }, (_, i) => i * step);
}

const label = (at, unit) => new Date(at).toLocaleDateString(getLang(), unit === "month" ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" });

export function Chart({ times, period, onZoom }) {
  const [at, setAt] = useState(null); // the bar under the pointer
  const [drag, setDrag] = useState(null); // {start, x, on}: the bar it began at, the place, and whether it is more than a press
  const plot = useRef(null);
  const unit = unitOf(period), bars = buckets(times, period);
  const lines = ticks(Math.max(...bars.map((b) => b.n))), top = lines.at(-1);
  const every = Math.ceil(bars.length / LABELS);
  const share = (n) => `${(100 * n) / bars.length}%`;
  const under = (e) => {
    const box = plot.current.getBoundingClientRect();
    return Math.max(0, Math.min(bars.length - 1, Math.floor(((e.clientX - box.left) / box.width) * bars.length)));
  };
  const down = (e) => {
    if (e.button !== 0) return;
    plot.current.setPointerCapture(e.pointerId);
    setAt(under(e));
    setDrag({ start: under(e), x: e.clientX, on: false });
  };
  const move = (e) => {
    setAt(under(e));
    if (drag && !drag.on && Math.abs(e.clientX - drag.x) > DRAG_PX) setDrag({ ...drag, on: true });
  };
  const up = (e) => {
    setDrag(null);
    if (!drag?.on) return;
    const [a, b] = [drag.start, under(e)].sort((x, y) => x - y);
    onZoom({ from: bars[a].from, to: bars[b].to });
  };
  const cancel = () => { setDrag(null); setAt(null); };
  const leave = (e) => { if (e.pointerType === "mouse") setAt(null); };
  const [first, last] = drag?.on ? [drag.start, at].sort((x, y) => x - y) : [];
  return html`<div class="chart">
    ${lines.map((n) => html`<div class="line" style=${{ bottom: `${(100 * n) / top}%` }} aria-hidden="true" key=${n}><span>${n}</span></div>`)}
    <div class="plot" ref=${plot} onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${cancel} onPointerLeave=${leave}>
      ${drag?.on && html`<div class="zoom" style=${{ left: share(first), width: share(last - first + 1) }}></div>`}
      <ol>${bars.map((b, i) => html`<li class=${i === at ? "at" : ""} key=${b.from}><span class="unseen">${dates(b)}: ${b.n}</span><i style=${{ height: `${(100 * b.n) / top}%` }}></i>
        ${i % every === 0 && html`<small class=${(i / every) % 2 ? "odd" : ""} aria-hidden="true">${label(b.from, unit)}</small>`}</li>`)}</ol>
      ${at !== null && bars[at] && html`<div class="tip" style=${{ left: share(at + 0.5), transform: `translateX(-${(100 * (at + 0.5)) / bars.length}%)` }} aria-hidden="true">${dates(bars[at])}<b>${bars[at].n}</b></div>`}
    </div></div>`;
}
