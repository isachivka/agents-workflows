// What is behind a run: stepping in by hand, its data, what happened. The panel at the right of the home screen, and the
// same blocks on the run's own page, which also has its agents.
import { html, useState } from "./vendor/preact-htm.js";
import { api, useData, attempt, focus, isUrl, enc, sessionLabel, AgentIcon, AskButton, CopyButton, Icon, Err, Loading } from "./lib.js";
import { issueUrl } from "./pr.js";
import { t, getLang, currentEntry, entryPhrase, eventSentence, moment, runLabel, varName, urlParts } from "./text.js";
import { goneAgents, isOpen, pinned, whyRestore } from "./ask.js";

const KEY = "flows.side";
export function savedSide() {
  try { return localStorage.getItem(KEY) !== "off"; } catch { return true; }
}
export function saveSide(on) {
  try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* private window: the choice lasts this visit */ }
}

// each block is open or folded the same way in every run, as the person last left it in this browser
const foldKey = (id) => `flows.fold.${id}`;
export function savedFold(id, usual) {
  try { const v = localStorage.getItem(foldKey(id)); return v ? v === "open" : usual; } catch { return usual; }
}
export function saveFold(id, open) {
  try { localStorage.setItem(foldKey(id), open ? "open" : "folded"); } catch { /* private window: the choice lasts until the page is left */ }
}

export function Fold({ id, title, usual = false, children }) {
  const [open, setOpen] = useState(() => savedFold(id, usual));
  // the browser also reports the first opening, which nobody asked for
  const flip = (e) => { const next = e.currentTarget.open; if (next !== open) { setOpen(next); saveFold(id, next); } };
  return html`<details class="fold" open=${open} onToggle=${flip}><summary>${title}</summary><div>${children}</div></details>`;
}

/** The panel. It reads the run itself, for its events; until they come it shows what the list knows (`from`). */
export function Side({ from, now }) {
  const { data, error } = useData(`/api/runs/${enc(from.id)}`);
  const r = data || (error ? null : { ...from, events: [] });
  return html`<aside class="side" id="side" aria-label=${t("side.title")}>${r ? html`
    <${Details} vars=${r.vars} open />
    <${History} r=${r} now=${now} />
    ${isOpen(r) && html`<${Fold} id="stepIn" title=${t("run.stepIn")}><${ByHand} r=${r} /><${Halt} r=${r} /><//>`}` : html`<${Loading} error=${error} />`}</aside>`;
}

/** Moving the run past its current step, whatever its agent does. */
export function ByHand({ r }) {
  const [target, setTarget] = useState("");
  const [why, setWhy] = useState("");
  const [err, setErr] = useState(null);
  const cur = currentEntry(r);
  if (!cur) return null;
  if (cur.child) return html`<p class="muted small">${t("inner.noSkip")}</p>`;
  const post = (path, body = {}) => attempt(() => api("POST", `/api/runs/${enc(r.id)}${path}`, body), setErr);
  const path = `/entries/${enc(cur.id)}`;
  return html`<div class="ov">
    <${Err} msg=${err} />
    <div><button class="btn" onClick=${post(`${path}/done`, pinned(r))}>${t("act.markDone")}</button><span class="muted small">${t("why.markDone")}</span></div>
    <div><button class="btn" onClick=${post(`${path}/retry`)}>${t("run.startAgain")}</button><span class="muted small">${t("why.restart")}</span></div>
    <div><input class="grow" placeholder=${t("skip.reason")} aria-label=${t("skip.reason")} value=${why} onInput=${(e) => setWhy(e.target.value)} />
      <button class="btn" disabled=${!why.trim()} onClick=${post(`${path}/skip`, { note: why.trim() })}>${t("act.skip")}</button></div>
    <div><select class="grow" aria-label=${t("act.goto")} value=${target} onChange=${(e) => setTarget(e.target.value)}>
        <option value="">${t("act.goto")}</option>
        ${r.plan.map((e, i) => html`<option value=${e.id}>${i + 1}. ${entryPhrase(e)}</option>`)}</select>
      <button class="btn" disabled=${!target} onClick=${post(`/entries/${enc(target)}/goto`)}>${t("act.go")}</button></div>
  </div>`;
}

/** Pausing and stopping the whole run. */
function Halt({ r }) {
  const [err, setErr] = useState(null);
  const post = (path) => attempt(() => api("POST", `/api/runs/${enc(r.id)}${path}`, {}), setErr);
  return html`<div class="ov halt"><${Err} msg=${err} />
    ${r.status === "running" && html`<div><button class="btn" onClick=${post("/pause")}>${t("act.pause")}</button><span class="muted small">${t("why.pause")}</span></div>`}
    <div><${AskButton} target=${r.id} label=${t("act.stop")} question=${t("confirm.stop", { run: runLabel(r.id) })} yes=${t("yes.stop")}
      act=${(id) => api("POST", `/api/runs/${enc(id)}/stop`, {})} onError=${setErr} /><span class="muted small">${t("why.stop")}</span></div></div>`;
}

export function OtherOptions({ r, cur }) {
  const { data: sessions } = useData("/api/sessions", false);
  const [sess, setSess] = useState("");
  const [err, setErr] = useState(null);
  const rebind = attempt(() => api("POST", `/api/runs/${enc(r.id)}/roles/${enc(cur.role)}/rebind`, { session: sess }), setErr);
  return html`<details class="more"><summary>${t("run.otherOptions")}</summary>
    <${ByHand} r=${r} />
    ${cur.role && cur.role !== "human" && html`<div class="ov"><${Err} msg=${err} /><div><select aria-label=${t("act.rebind")} value=${sess} onChange=${(e) => setSess(e.target.value)}>
        <option value="">${t("act.rebind")}</option>
        ${(sessions || []).map((x) => html`<option value=${x.id}>${sessionLabel(x)}</option>`)}</select>
      <button class="btn" disabled=${!sess} onClick=${rebind}>${t("act.go")}</button></div></div>`}
  </details>`;
}

export const Pill = ({ tone, children }) => html`<span class="pill ${tone}">${children}</span>`;

function RestoreButton({ r, role, many, setErr, cls = "btn quiet" }) {
  const restore = attempt(() => api("POST", `/api/runs/${enc(r.id)}/roles/${enc(role)}/restore`, {}), setErr);
  return html`<button class=${cls} title=${whyRestore(r)} onClick=${restore}><${Icon} name="again" />${many ? t("act.restoreOf", { role }) : t("act.restore")}</button>`;
}

export function Details({ vars, open = false }) {
  const rows = Object.entries(vars);
  return html`<${Fold} id="data" usual=${open} title=${t("run.details")}>
    ${rows.length === 0 ? html`<p class="muted small">${t("run.noDetails")}</p>`
      : html`<dl class="dl">${rows.map(([k, v]) => html`<dt>${varName(k)}</dt><dd class="val" key=${k}>${isUrl(v) ? html`<a class="url" href=${v} title=${v} target="_blank" rel="noreferrer"><span>${urlParts(v)[0]}</span>${urlParts(v)[1]}</a>`
        : k === "issue" && issueUrl(vars) ? html`<a href=${issueUrl(vars)} target="_blank" rel="noreferrer">${v}</a>` : v}<${CopyButton} text=${v} label=${varName(k)} /></dd>`)}</dl>`}
  <//>`;
}

/** A zmx agent (kept after its run, or on a host without agterm): the command that attaches a terminal to it. */
const zmxAttach = (sessions, sid) => {
  const s = sid && sid.startsWith("zmx:") && (sessions || []).find((x) => x.id === sid);
  return s && s.attach ? html`<p class="muted small"><code>${s.attach}</code></p>` : null;
};

export function Agents({ r, post, live }) {
  const { data: sessions } = useData("/api/sessions", r.status === "stopped"); // its terminals close a moment after it
  const [pick, setPick] = useState({});
  // one error for the panel, shown at the role whose button caused it; the next action clears it
  const [err, setErr] = useState(null);
  const errAt = (role) => (msg) => setErr(msg ? { role, msg } : null);
  const errOf = (role) => err && err.role === role && html`<${Err} msg=${err.msg} />`;
  const cur = currentEntry(r);
  const roles = Object.entries(r.roles);
  if (roles.length === 0) return null;
  return html`<details class="fold" open><summary>${t("run.agents")}</summary><div>
    ${roles.map(([role, sid]) => {
      const status = sid ? r.sessions[sid] || "unknown" : null;
      const lent = cur && cur.kind === "inner" && cur.child && cur.role === role;
      // hibernate closed it: the next line to it, or Wake, resumes its conversation
      if ((r.asleep || []).includes(role)) {
        const wake = attempt(() => api("POST", `/api/runs/${enc(r.id)}/roles/${enc(role)}/restore`, {}), errAt(role));
        return html`<div class="agent" key=${role}>${errOf(role)}<div class="agent-row"><b class="who grow"><${AgentIcon} agent=${r.agents[role]} />${role}</b>
          <${Pill} tone="calm">${t("agent.asleep")}<//>${r.resumable.includes(role) && html`<button class="btn quiet" title=${t("why.wake")} onClick=${wake}>${t("act.wake")}</button>`}</div></div>`;
      }
      return html`<div class="agent" key=${role}>
        ${errOf(role)}
        <div class="agent-row"><b class="who grow"><${AgentIcon} agent=${r.agents[role]} />${role}</b>
          ${lent ? html`<${Pill} tone="work">${t("agent.busyWith", { run: runLabel(cur.child) })}<//>` : sid ? html`<${Pill} tone=${status === "active" ? "work" : status === "blocked" ? "you" : "calm"}>${t(`sess.${status}`)}<//>`
            : live && html`<span class="muted small">${t("run.noSession")}</span>`}
          ${sessions && goneAgents(r, sessions).includes(role)
            ? html`<${RestoreButton} r=${r} role=${role} setErr=${errAt(role)} />`
            : sid && html`<button class="btn quiet" onClick=${focus(sid, errAt(role))}>${t("act.terminal")}</button>`}</div>
        ${zmxAttach(sessions, sid)}
        ${live && html`<details class="more small"><summary>${t("run.agentMore")}</summary><div class="ov">
          <div><${AskButton} target=${`${r.id}/${role}`} label=${t("act.respawn")} question=${t("confirm.respawn", { role })} yes=${t("yes.restart")}
            act=${() => api("POST", `/api/runs/${enc(r.id)}/roles/${enc(role)}/respawn`, {})} onError=${errAt(role)} /></div>
          <div><select value=${pick[role] || ""} onChange=${(e) => setPick({ ...pick, [role]: e.target.value })}>
              <option value="">${t("act.rebind")}</option>
              ${(sessions || []).map((x) => html`<option value=${x.id}>${sessionLabel(x)}</option>`)}</select>
            <button class="btn" disabled=${!pick[role]} onClick=${post(`/roles/${enc(role)}/rebind`, { session: pick[role] }, errAt(role))}>${t("act.go")}</button></div>
        </div></details>`}
      </div>`;
    })}
  </div></details>`;
}

export function History({ r, now }) {
  const lines = r.events.map((e) => [e, eventSentence(e, r.plan)]).filter(([, s]) => s).slice(0, 5);
  return html`<${Fold} id="happened" title=${t("run.happened")}>
    ${lines.length === 0 ? html`<p class="muted small">${t("run.nothingYet")}</p>`
      : html`<ul class="feed">${lines.map(([e, s]) => html`<li><span class="muted tm">${moment(e.ts, now)}</span><span>${s}</span></li>`)}</ul>`}
    <details class="more small"><summary>${t("run.fullHistory")}</summary><div class="scroll"><table class="tech">
      <thead><tr><th>${t("tech.when")}</th><th>${t("tech.type")}</th><th>${t("tech.step")}</th><th>${t("tech.outcome")}</th><th>${t("tech.data")}</th></tr></thead>
      <tbody>${r.events.map((e) => html`<tr><td class="muted">${new Date(e.ts).toLocaleString(getLang())}</td><td>${e.type}</td>
        <td>${e.entry || e.data.entry || ""}</td><td>${e.outcome || ""}</td><td class="muted"><code>${JSON.stringify(e.data).slice(0, 160)}</code></td></tr>`)}</tbody>
    </table></div></details>
  <//>`;
}
