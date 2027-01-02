// What a run shows wherever it is shown: its card, what it needs from the person with the buttons for it, the
// box to write to its agent, and how far along its steps it is.
import { html, useEffect, useState } from "./vendor/preact-htm.js";
import { api, useData, attempt, focus, enc, AgentIcon, AskButton, Icon, ProcessName, ProductIcon, Err } from "./lib.js";
import { Attach, DropField, Uploading, useUploads, withPath } from "./drop.js";
import { dotted, issueUrl, productOf, prUrl, repoName, slackUrl } from "./pr.js";
import { t, getLang, describeRun, situation, currentEntry, headline, progress, filled, waitingSince, duration, runTitle, runLabel, labelOf, descriptionOf, nameOf, agentRole } from "./text.js";

export const isOpen = (r) => r.status !== "done" && r.status !== "stopped";

/** A run without a title: "Daily errors · 20.10 06:00" (flowd's name), plus "· round 2" once a repeating run is past its first round. */
export const runName = (r) => `${nameOf(r) || runLabel(r.id)}${r.iteration > 1 ? ` · ${t("run.round", { n: r.iteration })}` : ""}`;

/** A list line's tooltip: the run's whole name and its project. */
export const lineTitle = (r) => dotted(nameOf(r), repoName(r.vars)) || undefined;

/** The session of the agent on the current step. */
export const stepSession = (r) => { const cur = currentEntry(r); return cur && cur.role && cur.role !== "human" ? r.roles[cur.role] : null; };

/** The round and attempt a Done was clicked on: a second click arrives too late and is refused, not counted for the next round. */
export const pinned = (r) => ({ iteration: r.iteration, attempt: r.currentAttempt ?? undefined });


/** How far along its steps the run is. */
export function Bar({ r, big }) {
  const p = progress(r);
  return html`<span class=${`bar${big ? " big" : ""}`} role="img" aria-label=${t("now.stepOf", { i: p.i, n: p.n })}><i style=${`width: ${Math.round(filled(r) * 100)}%`}></i></span>`;
}

/** The goal and where the work stands, as the model put them, in the page's language; nothing while there is no card. */
export function CardLines({ card: made, done }) {
  if (!made) return null;
  const card = made.texts[getLang()] || Object.values(made.texts)[0];
  return html`<dl class="goal"><dt>${t("card.goal")}</dt><dd>${card.goal}</dd><dt>${t("card.now")}</dt><dd>${card.now}</dd>
    ${done && card.done && html`<dt>${t("card.done")}</dt><dd>${card.done}</dd>`}</dl>`;
}

/** The agent's own last words, or why the run stopped. */
export function Said({ r }) {
  const s = situation(r);
  const stopped = s === "failed" || s === "stopped";
  const text = stopped ? r.reason : r.said;
  if (!s || !text) return null;
  const role = agentRole(r);
  return html`<div class="said"><span>${stopped ? t("said.reason") : role ? t("said.role", { role }) : t("said.agent")}</span><p>${text}</p></div>`;
}

/** Links to the work itself: the PR, the thread, the issue. */
export function WorkLinks({ r, cls = "tl-link" }) {
  const link = (url, text) => {
    const product = url && productOf(url);
    return url && html`<a class=${cls} href=${url} target="_blank" rel="noreferrer">${product ? html`<${ProductIcon} product=${product} />${text}` : html`${text}<${Icon} name="external" size=${16} />`}</a>`;
  };
  return html`${link(prUrl(r.vars), t("link.pr"))}${link(issueUrl(r.vars), r.vars.issue || t("act.openIssue"))}${link(slackUrl(r.vars), t("act.openSlack"))}`;
}

// a run waits for someone (a review, a merge) and has an agent that can nudge them
const canPing = (r) => r.status === "running" && Boolean(r.waitingOn) && Object.values(r.roles).some(Boolean);

// a finished run's agent whose session is gone (the last step closed it): its conversation can come back. Where restoring
// brings the run back too (`restore:`), also one whose window was closed while the run was open
export const goneAgents = (r, sessions) => (!sessions ? [] : r.resumable.filter((role) => (r.roles[role]
  ? !isOpen(r) && !sessions.some((x) => x.id === r.roles[role])
  : r.restores && !r.asleep.includes(role))));
export const whyRestore = (r) => t(r.restores && !isOpen(r) ? "why.restoreRun" : "why.restore");

/** What the run needs from the person now, the likeliest first: each `{title, why, href | go}`. Pausing and stopping it are in the panel. */
export function choices(r, sessions, post) {
  const cur = currentEntry(r);
  const s = situation(r);
  const sid = stepSession(r);
  const pr = prUrl(r.vars);
  const path = cur ? `/entries/${enc(cur.id)}` : "";
  const terminal = sid && { title: t("act.openTerminal"), why: t("why.openTerminal", { role: cur.role }), go: (setErr) => focus(sid, setErr)() };
  const openPr = pr && { title: t("act.openPrShort"), why: t("why.openPr"), href: pr };
  const list = (...xs) => xs.filter(Boolean);
  if (s === "agentAsks") {
    const { link } = headline(r);
    if (r.review && terminal) return [{ ...terminal, title: t("act.openReview"), why: t("why.openReview") }];
    return list(link && { title: t("act.openPage"), why: t("why.openPage"), href: link }, terminal);
  }
  if (s === "stuck") {
    // the agent that is held back, which need not be the current step's
    const held = r.roles[r.lineHeld.role];
    return list(held && { title: t("act.openTerminal"), why: t("why.openTerminal", { role: r.lineHeld.role }), go: (setErr) => focus(held, setErr)() });
  }
  if (s === "human") return list(openPr, !r.waitingOn && { title: t("act.done"), why: t("why.done"), go: post(`${path}/done`, pinned(r)) });
  if (s === "failed" || s === "stopped") {
    return list({ title: t("act.retry"), why: t("why.retry"), go: post(`${path}/retry`) }, terminal,
      cur && cur.kind === "agent" && { title: t("act.respawn"), why: t("why.respawn"), go: post(`/roles/${enc(cur.role)}/respawn`), ask: t("confirm.respawn", { role: cur.role }), yes: t("yes.restart") });
  }
  if (!isOpen(r)) {
    const gone = goneAgents(r, sessions);
    return gone.map((role) => ({ title: gone.length > 1 ? t("act.restoreOf", { role }) : t("act.restore"), why: whyRestore(r), go: post(`/roles/${enc(role)}/restore`) }));
  }
  if (s === "nest") return [];
  return list(canPing(r) && { title: t("act.ping"), why: t("why.ping"), go: post("/ping"), sent: t("act.pinged") },
    r.status === "paused" && { title: t("act.resume"), why: t("why.resume"), go: post("/resume") });
}

/** The agents whose terminals can be opened, as [role, session]; an ended run's may be closed, so those are looked up in `sessions`. */
export const terminals = (r, sessions) => Object.entries(r.roles)
  .filter(([, sid]) => sid && (isOpen(r) || (sessions || []).some((x) => x.id === sid)));

/** One row of buttons: each agent's terminal, then the PR, the thread and the issue, whichever the run has. */
export function Places({ r }) {
  const [err, setErr] = useState(null);
  const { data: sessions } = useData(isOpen(r) ? null : "/api/sessions", r.status === "stopped"); // its terminals close a moment after it
  const list = terminals(r, sessions);
  return html`<div class="places">${list.map(([role, sid]) => html`<button type="button" class="btn" key=${role} onClick=${focus(sid, setErr)}><${AgentIcon} agent=${r.agents[role]} />${t("act.terminalOf", { role })}</button>`)}<${WorkLinks} r=${r} cls="btn" /></div>
    <${Err} msg=${err} />`;
}

export function Choices({ r }) {
  const [err, setErr] = useState(null);
  const [sent, setSent] = useState(null);
  const { data: sessions } = useData(isOpen(r) ? null : "/api/sessions", r.status === "stopped"); // its terminals close a moment after it
  const post = (path, body = {}) => () => api("POST", `/api/runs/${enc(r.id)}${path}`, body);
  const cur = currentEntry(r);
  const items = choices(r, sessions, post);
  const run = (c) => attempt(async () => {
    setSent(null);
    await c.go(setErr);
    if (c.sent) setSent(c.sent);
  }, setErr);
  const inside = (c) => html`<strong>${c.title}</strong><span>${c.why}</span>`;
  return html`
    ${situation(r) === "nest" && html`<div class="nest"><${NestPicker} r=${r} cur=${cur} setErr=${setErr} /></div>`}
    ${items.length > 0 && html`<div class=${`choices${r.needsYou ? " you" : ""}`}>${items.map((c) => (c.href
      ? html`<a href=${c.href} target="_blank" rel="noreferrer" key=${c.title}>${inside(c)}</a>`
      : c.ask ? html`<${AskButton} target=${`${r.id}/${cur.id}/${c.title}`} label=${inside(c)} question=${c.ask} yes=${c.yes} act=${() => c.go(setErr)} onError=${setErr} cls="" key=${c.title} />`
      : html`<button type="button" onClick=${run(c)} key=${c.title}>${inside(c)}</button>`))}</div>`}
    <${Err} msg=${err} />
    ${sent && html`<p class="sent" role="status">${sent}</p>`}`;
}

// unsent words, by run: a finished task can go back to work, or end again, under the person's hands, and its form is another one then
const drafts = new Map();

/** A field for the person's words: takes files, sends on Cmd+Enter, empties only once `send` went through. */
/** `run`: what its draft is kept under; `start`: the text when there is no draft; `rows`: how many lines high. */
export function TextForm({ run, label, button, sent: says, send: post, start, rows = "2" }) {
  const [text, setText] = useState(drafts.get(run) || start || "");
  const [err, setErr] = useState(null);
  const [sent, setSent] = useState(false);
  const [uploading, setUploading] = useState(false);
  useEffect(() => { if (text) drafts.set(run, text); else drafts.delete(run); }, [text]);
  const take = useUploads({ onPath: (p) => { setText((x) => withPath(x, p)); setSent(false); }, onBusy: setUploading, onError: setErr });
  const send = attempt(async () => {
    if (!text.trim() || uploading) return;
    // the form may be another one before the answer is here: what is on its way is no draft
    drafts.delete(run);
    try { await post(text); } catch (e) { drafts.set(run, text); throw e; }
    setText("");
    setSent(true);
  }, setErr);
  return html`<form class="write" onSubmit=${(e) => { e.preventDefault(); send(); }}>
    <label>${label}<${DropField} rows=${rows} value=${text} onText=${(x) => { setText(x); setSent(false); }}
      onKeyDown=${(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }} take=${take} /></label>
    <${Attach} take=${take} />
    <${Uploading} on=${uploading} />
    <${Err} msg=${err} />
    <button class="btn" type="submit" disabled=${!text.trim() || uploading}>${button}</button>
    ${sent && says && html`<p class="sent" role="status">${says}</p>`}
  </form>`;
}

/** The person's own words to the agent: the same as a reply in the run's messenger conversation. */
export function WriteBox({ r }) {
  if (!isOpen(r) || r.status === "queued" || !(Object.values(r.roles).some(Boolean) || (r.asleep || []).length)) return null;
  return html`<${TextForm} run=${r.id} label=${t("write.label")} button=${t("write.send")} sent=${t("write.sent")}
    send=${(text) => api("POST", `/api/runs/${enc(r.id)}/message`, { text })} />`;
}

const shortText = (s) => { const one = s.split(/(?<=[.!?])\s/)[0]; return one.length > 70 ? `${one.slice(0, 67)}…` : one; };

/** A run waits on a bare inner: pick the process to run there on that agent, or skip the step. */
function NestPicker({ r, cur, setErr }) {
  const { data } = useData("/api/processes", false);
  const [pick, setPick] = useState("");
  // only what can take this agent: a role named like the inner's, or a single role (as flowd picks)
  const list = (data || []).filter((p) => p.valid && !p.repeat && (p.roles.includes(cur.role) || p.roles.length === 1));
  const chosen = pick || (list[0] ? list[0].name : "");
  const start = attempt(() => api("POST", `/api/runs/${enc(r.id)}/nest`, { process: chosen }), setErr);
  const skip = attempt(() => api("POST", `/api/runs/${enc(r.id)}/entries/${enc(cur.id)}/skip`, { note: t("nest.skipNote") }), setErr);
  return html`<label class="field small">${t("nest.pick")}
      <select onChange=${(e) => setPick(e.target.value)}>${list.map((p) => html`<option value=${p.name} selected=${p.name === chosen}>${labelOf(p)}${descriptionOf(p) ? ` — ${shortText(descriptionOf(p))}` : ""}</option>`)}</select></label>
    <button class="btn primary" disabled=${!chosen} onClick=${start}>${t("nest.start", { role: cur.role })}</button>
    <button class="btn quiet" onClick=${skip}>${t("nest.skip")}</button>`;
}


/** The line over a run's headline: what kind of wait it is, the run's name, its process, for how long. */
export function RunLine({ r, now, named }) {
  const h = headline(r);
  const cur = currentEntry(r);
  const since = r.needsYou ? waitingSince(r) : r.agentWait ? r.agentWait.since : cur && cur.startedAt;
  return html`<p class="runline"><strong class=${r.needsYou ? "you-text" : isOpen(r) || r.status === "stopped" ? "" : "ok-text"}>${h.kind}</strong>
    ${named && runTitle(r) && html`<span title=${r.vars.title}>${runTitle(r)}</span>`}<span><${ProcessName}>${labelOf(r)}<//>${repoName(r.vars) ? ` · ${repoName(r.vars)}` : ""}</span>
    ${isOpen(r) && since ? html`<span>${r.needsYou ? t("now.waitedFor", { d: duration(now - since) }) : duration(now - since)}</span>` : ""}</p>`;
}
