// The step panel's place in history. Opened from its process page, the panel is one entry above
// that page, so closing it goes back: browser Back after a close then leaves the process page instead
// of reopening the panel. Opened any other way (a direct link, a link on another page), closing
// replaces the panel's entry with the process page. Moving between steps inside the panel replaces
// too, so the whole visit to the panel stays a single entry. Which process page lies under the panel
// is also written on the panel's history entry, so a reload of the open panel still closes it back.

const ROUTE = /^#\/process\/([^/]+)(\/step\/[^/]+)?$/;
const KEY = "flowsPanelOver";
const route = (hash) => {
  const m = hash.match(ROUTE);
  return m ? { page: `#/process/${m[1]}`, step: Boolean(m[2]) } : null;
};
const parse = (url) => route(new URL(url).hash);

/**
 * After a hashchange: the process page right under the open panel in history, if there is one.
 * `written` is what the entry now shown has on it, from an earlier visit (Back or Forward onto it).
 */
export function afterHashChange(state, oldURL, newURL, written = null) {
  const from = parse(oldURL), to = parse(newURL);
  if (state.replacing) return { over: to && to.step ? state.over : null, replacing: false };
  const opened = from && to && !from.step && to.step && from.page === to.page;
  return { over: opened ? to.page : to && to.step && written === to.page ? written : null, replacing: false };
}

export function panelHistory(win) {
  const written = () => { const s = win.history.state; return (s && typeof s === "object" && s[KEY]) || null; };
  const write = (over) => { if (over && written() !== over) win.history.replaceState({ ...(win.history.state || {}), [KEY]: over }, ""); };
  const here = route(win.location.hash);
  let state = { over: here && here.step && written() === here.page ? here.page : null, replacing: false };
  win.addEventListener("hashchange", (ev) => {
    state = afterHashChange(state, ev.oldURL, ev.newURL, written());
    write(state.over);
  });
  // the same address fires no hashchange, which would leave `replacing` set for the next one
  const replace = (href) => { if (win.location.hash === href) return; state = { ...state, replacing: true }; win.location.replace(href); };
  const close = (page) => { if (state.over === page) win.history.back(); else replace(page); };
  return { replace, close };
}

/** A click the page may take over: a modified or middle click keeps opening a new tab or window. */
export const plainClick = (ev) => ev.button === 0 && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && !ev.defaultPrevented;
