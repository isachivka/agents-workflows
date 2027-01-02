import { html, useState, useEffect, useCallback, useRef } from "./vendor/preact-htm.js";
import { coalesce } from "./coalesce.js";
import { t } from "./text.js";

export const enc = encodeURIComponent;

export async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // through the public name a session can end: reloading lands on the login page
  if (res.status === 401) location.reload();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || (data.errors || []).join("\n") || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// One SSE connection; live components re-fetch whenever flowd says something changed. A busy run sends
// many messages a second and each would re-fetch every live list (the Now page's is the whole runs list):
// at most one re-fetch a second, the first at once. A page's first load and an action's reload do not wait.
const listeners = new Set();
let version = 0;
export const LIVE_MS = 1_000;
new EventSource("/api/stream").onmessage = coalesce(() => {
  version++;
  for (const fn of listeners) fn(version);
}, LIVE_MS);

// the last answer of each path: a page opened again, or asked for ahead of time, is drawn at once and then brought up to date
const seen = new Map();
export const load = (path) => api("GET", path).then((data) => { seen.set(path, data); return data; });

export function useData(path, live = true) {
  const [state, setState] = useState({ path: null, data: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) return undefined;
    listeners.add(setTick);
    return () => listeners.delete(setTick);
  }, [live]);
  const reload = useCallback(() => {
    if (!path) return Promise.resolve();
    return load(path).then((data) => setState({ path, data, error: null }), (error) => { seen.delete(path); setState({ path, data: null, error }); });
  }, [path]);
  useEffect(() => { reload(); }, [reload, tick]);
  const own = state.path === path;
  return { data: own ? state.data : seen.get(path) ?? state.data, error: own ? state.error : null, reload };
}

/** Re-renders every 30 s so "12 min" keeps counting between server events. */
export function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(i);
  }, []);
  return now;
}

export function useRoute() {
  const read = () => (location.hash || "#/runs").slice(2).split("/").map(decodeURIComponent);
  const [route, setRoute] = useState(read());
  useEffect(() => {
    const on = () => setRoute(read());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return route;
}

export const go = (...parts) => { location.hash = `#/${parts.map(enc).join("/")}`; };
/** Runs an action. A failure goes to `onError`, to be shown beside the button: a page inside agterm cannot open a dialog. */
export const attempt = (fn, onError) => {
  let busy = false; // a double click must not post twice
  return async (...args) => {
    if (busy) return;
    busy = true;
    try {
      onError(null);
      await fn(...args);
    } catch (e) {
      onError(e.message);
    } finally {
      busy = false;
    }
  };
};

/** A question before an action, without a page: a yes acts once, and only on what was asked about. `changed` is told to draw. */
export function asking(act, onError, changed = () => {}) {
  let about = null;
  const set = (x) => { about = x; changed(); };
  const send = attempt(act, onError);
  return {
    asked: () => about,
    ask: (target) => set(target),
    no: () => set(null),
    yes: async (target) => {
      const same = about !== null && about === target;
      set(null);
      if (same) await send(target);
    },
  };
}

function Asking({ target, label, question, yes, act, onError, cls }) {
  const [, draw] = useState(0);
  const [q] = useState(() => asking(act, onError, () => draw((n) => n + 1)));
  const no = useRef(null);
  const open = q.asked() !== null;
  useEffect(() => { if (open) no.current?.focus(); }, [open]);
  if (!open) return html`<button type="button" class=${cls} onClick=${() => q.ask(target)}>${label}</button>`;
  return html`<div class="asks" role="group" aria-label=${question}><p>${question}</p><div>
    <button type="button" class="btn primary" onClick=${() => q.yes(target)}>${yes}</button>
    <button type="button" class="btn" ref=${no} onClick=${q.no}>${t("ask.no")}</button></div></div>`;
}
/** A button that asks first, in its own place on the page. Another `target` is another question. */
export const AskButton = ({ cls = "btn", ...p }) => html`<${Asking} ...${p} cls=${cls} key=${p.target} />`;

/** A link that opens an agterm session in agterm-remote on an Android phone; null elsewhere, and for a zmx session, which that app does not have. */
const phoneLink = (sid) => {
  const [, id, right] = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(:right)?$/i.exec(sid) || [];
  // with the package named, Chrome can offer the app's Play page where the app is missing or too old
  return id && /Android/.test(navigator.userAgent)
    ? `intent://session/${id}?pane=${right ? "right" : "left"}#Intent;scheme=agterm-remote;package=dev.isachivka.agtermremote;end` : null;
};
export const focus = (sid, onError) => attempt(async () => {
  const link = phoneLink(sid);
  if (link) location.href = link;
  else await api("POST", `/api/sessions/${enc(sid)}/focus`);
}, onError);
export const isUrl = (v) => /^https?:\/\//.test(String(v));
export const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== null));
export const sessionLabel = (s) => `${s.workspace} / ${s.name || s.title || s.id.slice(0, 8)}`;

const PATHS = {
  agent: html`<rect x="4" y="8" width="16" height="12" rx="3" /><path d="M12 8V4" /><circle cx="9" cy="14" r="1" /><circle cx="15" cy="14" r="1" />`,
  you: html`<circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" />`,
  wait: html`<circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />`,
  check: html`<path d="M5 12l5 5L19 7" />`,
  cross: html`<path d="M6 6l12 12M18 6L6 18" />`,
  alert: html`<path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18v.5" />`,
  terminal: html`<rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 9l3 3-3 3M13 15h4" />`,
  external: html`<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />`,
  bell: html`<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z" /><path d="M10 21a2 2 0 0 0 4 0" />`,
  again: html`<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />`,
  close: html`<path d="M6 6l12 12M18 6L6 18" />`,
  translate: html`<path d="M4 5h9M8.5 3v2M6 5c1 4 4 7 7 8" /><path d="M11 5c-1 4-4 7-7 8" /><path d="M13 21l4-9 4 9M14.5 18h5" />`,
  edit: html`<path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13 7l4 4" />`,
  copy: html`<rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a1 1 0 0 1 1-1h10" />`,
  flow: html`<rect x="3" y="3" width="8" height="8" rx="2" /><path d="M7 11v4a2 2 0 0 0 2 2h4" /><rect x="13" y="13" width="8" height="8" rx="2" />`,
  nest: html`<rect x="3" y="3" width="18" height="18" rx="3" /><rect x="8" y="8" width="8" height="8" rx="2" />`,
  sun: html`<circle cx="12" cy="12" r="4" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2" />`,
  moon: html`<path d="M20 14.4A8.8 8.8 0 0 1 9.6 4a8.8 8.8 0 1 0 10.4 10.4z" />`,
  left: html`<path d="M15 5l-7 7 7 7" />`,
  right: html`<path d="M9 5l7 7-7 7" />`,
  down: html`<path d="M6 9l6 6 6-6" />`,
  zoomOut: html`<circle cx="10.5" cy="10.5" r="6.5" /><path d="M20 20l-5-5M8 10.5h5" />`,
  shell: html`<path d="M4 17l6-6-6-6" /><path d="M12 19h8" />`,
};
export const Icon = ({ name, size = 20 }) => html`<svg class="ic" width=${size} height=${size} viewBox="0 0 24 24" fill="none"
  stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;

// the products' own marks, from @lobehub/icons-static-svg (MIT)
const MARKS = {
  claude: ["Claude", "#d97757", "M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"],
  codex: ["Codex", "#5b7cff", "M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z"],
};

// from simple-icons (CC0); a null colour is the text's
const PRODUCTS = {
  github: ["GitHub", [[null, "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"]]],
  slack: ["Slack", [["#e01e5a", "M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zM6.313 15.165a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313z"],
    ["#36c5f0", "M8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zM8.834 6.313a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312z"],
    ["#2eb67d", "M18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zM17.688 8.834a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312z"],
    ["#ecb22e", "M15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zM15.165 17.688a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z"]]],
  jira: ["Jira", [["#2684ff", "M11.571 11.513H0a5.218 5.218 0 0 0 5.232 5.215h2.13v2.057A5.215 5.215 0 0 0 12.575 24V12.518a1.005 1.005 0 0 0-1.005-1.005zm5.723-5.756H5.736a5.215 5.215 0 0 0 5.215 5.214h2.129v2.058a5.218 5.218 0 0 0 5.215 5.214V6.758a1.001 1.001 0 0 0-1.001-1.001zM23.013 0H11.455a5.215 5.215 0 0 0 5.215 5.215h2.129v2.057A5.215 5.215 0 0 0 24 12.483V1.005A1.001 1.001 0 0 0 23.013 0Z"]]],
};

const mark = (title, parts, size) => html`<svg class="ic" width=${size} height=${size} viewBox="0 0 24 24" fill-rule="evenodd" role="img" aria-label=${title}><title>${title}</title>${parts.map(([color, d]) => html`<path fill=${color || "currentColor"} d=${d} />`)}</svg>`;

/** Which program an agent is: its product's mark, or a terminal for any other. */
export const AgentIcon = ({ agent, size = 18 }) => {
  const m = MARKS[agent];
  return m ? mark(m[0], [[m[1], m[2]]], size) : html`<${Icon} name="terminal" size=${size} />`;
};

export const ProductIcon = ({ product, size = 18 }) => mark(...PRODUCTS[product], size);

/** A process's name, wherever it is shown: the icon tells it from the name of a run. */
export const ProcessName = ({ children, size = 14 }) => html`<span class="flow"><${Icon} name="flow" size=${size} />${children}</span>`;

/** Copies `text`; not there where the browser gives a page no clipboard (plain http from another machine). */
export function CopyButton({ text, label }) {
  const [copied, setCopied] = useState(false);
  if (!navigator.clipboard) return null;
  const copy = () => navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {});
  const says = t(copied ? "act.copied" : "act.copy");
  return html`<button type="button" class=${`copy${copied ? " on" : ""}`} aria-label=${`${says}: ${label}`} title=${says} onClick=${copy}><${Icon} name=${copied ? "check" : "copy"} size=${16} /></button>`;
}

export const Err = ({ msg }) => (msg ? html`<p class="err-box" role="alert">${msg}</p>` : null);

export const Loading = ({ error }) => (error ? html`<p class="err-box">${error.message}</p>` : html`<p class="muted">${t("loading")}</p>`);
