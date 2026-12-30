// The edge between a list and the page beside it: dragged, moved with the arrow keys, put back by a double click.
// The width is this browser's.
import { html, useEffect, useState } from "./vendor/preact-htm.js";
import { t } from "./text.js";

const KEY = "flows.listWidth";
export const USUAL = 320;
export const LEAST = 220;

/** At most half the window: the page beside the list has to stay readable. */
export const fit = (width, viewport) => Math.round(Math.max(LEAST, Math.min(width, viewport / 2)));

export const byKey = (key, width) => ({ ArrowLeft: width - 16, ArrowRight: width + 16, Home: USUAL })[key] ?? null;

function saved() {
  try { return Number(localStorage.getItem(KEY)) || USUAL; } catch { return USUAL; }
}

export function Grip() {
  const [width, setWidth] = useState(() => fit(saved(), innerWidth));
  useEffect(() => { document.documentElement.style.setProperty("--list-w", `${width}px`); }, [width]);
  const set = (w) => {
    const next = fit(w, innerWidth);
    setWidth(next);
    try { localStorage.setItem(KEY, String(next)); } catch { /* private window: the choice lasts this visit */ }
  };
  const down = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) set(e.clientX - e.currentTarget.parentElement.getBoundingClientRect().left);
  };
  const key = (e) => {
    const next = byKey(e.key, width);
    if (next === null) return;
    e.preventDefault();
    set(next);
  };
  return html`<div class="grip" role="separator" tabindex="0" aria-orientation="vertical" aria-label=${t("list.width")} title=${t("list.widthHint")}
    aria-valuenow=${width} aria-valuemin=${LEAST} aria-valuemax=${fit(Infinity, innerWidth)}
    onPointerDown=${down} onPointerMove=${move} onKeyDown=${key} onDblClick=${() => set(USUAL)}></div>`;
}
