// What a page reads before it can be drawn. app.js asks for it before the first drawing, so a page comes whole and not in pieces.
const PAGES = {
  runs: () => ["/api/runs?all=1", "/api/inbox"],
  run: (id) => [`/api/runs/${encodeURIComponent(id)}`],
  done: () => ["/api/done"],
  processes: () => ["/api/processes", "/api/steps"],
  start: () => ["/api/processes", "/api/sessions"],
  settings: () => ["/api/plugins", "/api/cards"],
};
PAGES.process = PAGES.processes;
PAGES.plugins = PAGES.settings;

/** The API paths behind `hash` ("#/run/p%231"); the header needs the runs and the switch on every page. */
export function needs(hash) {
  const [page, arg] = (hash || "#/runs").slice(2).split("/").map(decodeURIComponent);
  const own = page === "run" && !arg ? null : PAGES[page];
  return ["/api/runs", "/api/switch", ...(own || PAGES.runs)(arg)];
}

/** The other tabs' data: asked for once the page stands, so choosing a tab draws it at once. */
export const later = (hash) => [...new Set(["runs", "done", "processes", "settings"].flatMap((p) => PAGES[p]()))].filter((p) => !needs(hash).includes(p));
