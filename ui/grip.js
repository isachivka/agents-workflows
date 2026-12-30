// The edge between the page and the list at its left or the panel at its right: dragged, moved with the arrow keys, put back by a double click.
// The width is this browser's.
import { html, useState } from "./vendor/preact-htm.js";
import { t } from "./text.js";

// `sign`: which way a move to the right changes the width
const EDGES = {
  list: { key: "flows.listWidth", prop: "--list-w", sign: 1, label: "list.width" },
  side: { key: "flows.sideWidth", prop: "--side-w", sign: -1, label: "side.width" },
};
export const USUAL = 320;
export const LEAST = 220;

/** At most half the window: the page beside it has to stay readable. */
export const fit = (width, viewport) => Math.round(Math.max(LEAST, Math.min(width, viewport / 2)));

export const byKey = (key, width, sign = 1) => ({ ArrowLeft: width - 16 * sign, ArrowRight: width + 16 * sign, Home: USUAL })[key] ?? null;

function saved(key) {
  try { return Number(localStorage.getItem(key)) || USUAL; } catch { return USUAL; }
}

export function Grip({ edge }) {
  const { key: store, prop, sign, label } = EDGES[edge];
  // set while drawing, not after it: the first picture already has the width
  const put = (w) => { document.documentElement.style.setProperty(prop, `${w}px`); return w; };
  const [width, setWidth] = useState(() => put(fit(saved(store), innerWidth)));
  const set = (w) => {
    const next = put(fit(w, innerWidth));
    setWidth(next);
    try { localStorage.setItem(store, String(next)); } catch { /* private window: the choice lasts this visit */ }
  };
  const down = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const box = e.currentTarget.parentElement.getBoundingClientRect();
    set(sign > 0 ? e.clientX - box.left : box.right - e.clientX);
  };
  const key = (e) => {
    const next = byKey(e.key, width, sign);
    if (next === null) return;
    e.preventDefault();
    set(next);
  };
  return html`<div class="grip" role="separator" tabindex="0" aria-orientation="vertical" aria-label=${t(label)} title=${t("list.widthHint")}
    aria-valuenow=${width} aria-valuemin=${LEAST} aria-valuemax=${fit(Infinity, innerWidth)}
    onPointerDown=${down} onPointerMove=${move} onKeyDown=${key} onDblClick=${() => set(USUAL)}></div>`;
}
