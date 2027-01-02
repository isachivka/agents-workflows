import { html, render, useState, useEffect, useRef } from "./vendor/preact-htm.js";
import { api, load, useData, useNow, useRoute, go, attempt, focus, enc, clean, sessionLabel, AskButton, Icon, Err, Loading, ProcessName } from "./lib.js";
import { repoName } from "./pr.js";
import { t, setLang, getLang, labelOf, descriptionOf, defaultLang, LANGS, describeRun, situation, currentEntry, headline, entryPhrase, eventPhrase,
  entryBranch, progress, waitingSince, processFacts, runTitle, duration, moment, runLabel, holdPhrase, thenPhrase, handedBack, entryBadges, entryFacts, roleLine, entryWho } from "./text.js";
import { CardLines, Choices, isOpen, runName, Said, WorkLinks, WriteBox } from "./ask.js";
import { needs, later } from "./first.js";
import { Grip } from "./grip.js";
import { Now } from "./now.js";
import { Shipped, NONE } from "./shipped.js";
import { Agents, ByHand, Details, History, OtherOptions, Pill } from "./side.js";
import { panelHistory, plainClick } from "./panel.js";
import { savedTheme, setTheme, systemTheme } from "./theme.js";

const panelNav = panelHistory(window);
/** A link inside the open step panel: a plain click replaces the panel's entry instead of adding one. */
const inPanel = (href) => (ev) => { if (plainClick(ev)) { ev.preventDefault(); panelNav.replace(href); } };

const LANG_KEY = "flows.lang";
const HIDDEN_KEY = "flows.hiddenProcesses";
/** The processes the person took off the home screen, kept in this browser only. */
function savedHidden() {
  try { return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) || "[]")); } catch { return new Set(); }
}

function savedLang() {
  try { return localStorage.getItem(LANG_KEY) || defaultLang(navigator.language); } catch { return defaultLang(navigator.language); }
}
setLang(savedLang());


function Run({ arg: id }) {
  const { data: r, error } = useData(`/api/runs/${enc(id)}`);
  const now = useNow();
  const [err, setErr] = useState(null);
  if (!r) return html`<${Loading} error=${error} />`;
  // a block with its own error line passes its setter, so the error shows beside the button that caused it
  const post = (path, body = {}, onError = setErr) => attempt(() => api("POST", `/api/runs/${enc(id)}${path}`, body), onError);
  const live = isOpen(r);
  const p = progress(r);
  return html`
    <a class="back" href="#/runs/${enc(r.id)}">← ${t("now.all")}</a>
    <section class="head">
      <div><h1 title=${runTitle(r) ? r.vars.title : undefined}>${runTitle(r) || runName(r)}</h1>
        <p class="muted small"><${ProcessName}><a href="#/process/${enc(r.process)}">${labelOf(r)}</a><//>${repoName(r.vars) ? ` · ${repoName(r.vars)}` : ""} · ${r.id} · ${t("run.round", { n: r.iteration })} · ${t("run.started", { when: moment(r.created, now) })}</p></div>
      ${live && html`<div class="acts">
        ${r.status === "paused" && html`<button class="btn" onClick=${post("/resume")}>${t("act.resume")}</button>`}
        ${r.status === "running" && html`<button class="btn" onClick=${post("/pause")}>${t("act.pause")}</button>`}
        <${AskButton} target=${r.id} label=${t("act.stop")} question=${t("confirm.stop", { run: runLabel(r.id) })} yes=${t("yes.stop")}
          act=${(x) => api("POST", `/api/runs/${enc(x)}/stop`, {})} onError=${setErr} />
      </div>`}
    </section>
    <${Err} msg=${err} />
    <${CardLines} card=${r.card} done />
    ${live && r.parent && html`<${AfterThis} r=${r} />`}
    ${r.needsYou ? html`<${Decide} key=${r.current} r=${r} now=${now} />` : html`<${WriteBox} r=${r} key=${r.id} />`}
    <div class="cols">
      <section class="main-col"><h2>${live ? t("now.stepOf", { i: p.i, n: p.n }) : t("proc.stepsTitle")}</h2>
        <${Timeline} r=${r} now=${now} live=${live} quiet=${Boolean(situation(r))} /></section>
      <aside class="side-col">
        <div class="links col"><${WorkLinks} r=${r} /></div>
        <${Agents} r=${r} post=${post} live=${live} />
        <${Details} vars=${r.vars} />
        <${History} r=${r} now=${now} />
      </aside>
    </div>`;
}

/** What the run needs from the person, on its own page: the same words and buttons as on the home screen. */
function Decide({ r, now }) {
  const h = headline(r);
  const cur = currentEntry(r);
  return html`<section class="decide" aria-labelledby="decide-h">
    <p class="you-text small"><b>${h.kind} · ${t("run.waitsYou", { d: duration(now - waitingSince(r)) })}</b></p>
    <h2 id="decide-h">${h.title}</h2>
    <${Said} r=${r} />
    ${situation(r) === "human" && cur && html`<${PromptFold} run=${r.id} entry=${cur.id} step=${cur.step} label=${t("proc.toldHuman")} />`}
    <${Choices} r=${r} />
    <${WriteBox} r=${r} key=${r.id} />
    ${cur && situation(r) !== "nest" && html`<${OtherOptions} r=${r} cur=${cur} />`}
  </section>`;
}

const roleChip = (e) => (e.role && e.kind !== "action" ? html`<b class="who">${e.role === "human" ? t("You") : e.role}</b> · ` : "");

function Timeline({ r, now, live, quiet }) {
  // a detour shows once it has been entered
  const shown = r.plan.filter((e) => !e.detour || e.status !== "pending");
  return html`<ol class="tl">${shown.map((e) => {
    const cur = e.id === r.current;
    const finished = e.status === "done" || e.status === "skipped";
    const dot = cur ? (r.needsYou ? "you" : "cur")
      : finished ? "done" : e.status === "failed" ? "bad" : e.kind === "human" ? "you-next" : "next";
    return html`<li key=${e.id}>
      <span class="dot ${dot}"></span>
      ${cur
        ? html`<${Current} r=${r} e=${e} now=${now} live=${live} quiet=${quiet} />`
        : html`<div class="stp ${e.status === "pending" ? "next" : ""}">
            <span>${roleChip(e)}${entryPhrase(e)}${e.status === "skipped" ? html` <span class="pill">${t("run.skipped")}</span>` : ""}</span>
            ${e.status !== "pending" && (e.startedAt || e.note) && html`<span class="small muted">${e.startedAt ? moment(e.startedAt, now) : ""}${e.note ? ` · “${e.note}”` : ""}</span>`}
            ${e.status === "pending" && entryBranch(e, r.plan).map((b) => html`<span class="small">${b}</span>`)}
          </div>`}
    </li>`;
  })}</ol>`;
}

/** On a nested run's page: the run it lies on, and what happens when it ends. */
function AfterThis({ r }) {
  const { data: p } = useData(`/api/runs/${enc(r.parent)}`, false);
  if (!p) return null;
  const back = handedBack(r, p);
  return html`<div class="pile">
    <a class="under" href="#/run/${enc(p.id)}" style="margin: 0 16px"><span>${t("stack.onTop")}</span><b>${runLabel(p.id)}</b><span>${t("stack.waits")}</span></a>
    <section class="box"><h2>${t("after.title")}</h2><div class="after">
      <div><b>${t("after.goesOn", { run: runLabel(p.id) })}</b><span class="muted small">${thenPhrase(p) || ""}</span></div>
      <div><b>${t("after.back")}</b><span class="muted small">${back.length ? back.join(", ") : t("after.nothingBack")}</span></div>
      <div><b>${t("after.stop")}</b><span class="muted small">${t("after.stopText", { run: runLabel(p.id) })}</span></div>
    </div></section>
  </div>`;
}

/** The steps of a nested run, small, inside its parent's inner step. */
function ChildSteps({ id }) {
  const { data: c } = useData(`/api/runs/${enc(id)}`, false);
  if (!c) return null;
  const shown = c.plan.filter((e) => !e.detour || e.status !== "pending");
  return html`<ol class="mini">${shown.map((e) => {
    const dot = e.id === c.current ? "cur" : e.status === "done" || e.status === "skipped" ? "done" : e.kind === "human" ? "you" : "";
    return html`<li key=${e.id}><span class="md ${dot}"></span><span class=${e.id === c.current ? "" : "muted"}>${roleChip(e)}${entryPhrase(e)}</span></li>`;
  })}</ol>`;
}

/** The current inner step: the nested run working inside, or the choice of one. */
function CurrentInner({ r, e, live }) {
  const [err, setErr] = useState(null);
  if (!e.child) {
    return html`<div class="box you">
      <div class="meta"><${Pill} tone="you">${t("tag.nest")}<//></div>
      <h3>${t("nest.title", { role: e.role })}</h3>
    </div>`;
  }
  return html`<div class="box cur">
    <div class="meta"><${Pill} tone="work">${t("run.now")}<//></div>
    <h3>${t("inner.runs")} <a href="#/run/${enc(e.child)}">${runLabel(e.child)}</a></h3>
    <p class="muted">${t("inner.agentOn", { role: e.role, run: runLabel(r.id) })}</p>
    <${ChildSteps} id=${e.child} />
    <${Err} msg=${err} />
    ${live && html`<details class="more"><summary>${t("run.stepIn")}</summary><div class="ov">
      <div><${AskButton} target=${e.child} label=${t("inner.stop", { run: runLabel(e.child) })} question=${t("confirm.stop", { run: runLabel(e.child) })} yes=${t("yes.stop")}
        act=${(x) => api("POST", `/api/runs/${enc(x)}/stop`, {})} onError=${setErr} cls="btn danger" /><span class="muted small">${t("why.stopChild")}</span></div>
      <div><span class="muted small">${t("inner.noSkip")}</span></div>
    </div></details>`}
  </div>`;
}

function Current({ r, e, now, live, quiet }) {
  const [err, setErr] = useState(null);
  if (e.kind === "inner") return html`<${CurrentInner} r=${r} e=${e} live=${live} />`;
  const st = r.entries[e.id] || {};
  const sid = e.role && e.role !== "human" ? r.roles[e.role] : null;
  const since = r.agentWait ? r.agentWait.since : e.startedAt;
  return html`<div class="box cur">
    <div class="meta"><${Pill} tone=${!live ? "calm" : quiet ? "you" : "work"}>${quiet || !live ? describeRun(r).tag : t("run.now")}<//>
      <span class="muted small">${[live && !quiet && r.status !== "paused" && since ? t("run.running", { d: duration(now - since) }) : "", st.attempts > 1 ? t("run.attempt", { n: st.attempts }) : ""].filter(Boolean).join(" · ")}</span></div>
    <h3>${roleChip(e)}${entryPhrase(e)}</h3>
    ${quiet || !live ? "" : r.agentWait ? html`<p class="muted">${t("run.agentWaitNote", { note: r.agentWait.note })}</p>`
      : r.heldBy ? html`<p class="muted">${holdPhrase(r.heldBy)}</p>`
      : r.waitingOn ? html`<p class="muted">${t("wait.for", { what: eventPhrase(r.waitingOn) })}</p>`
      : e.kind === "agent" && html`<p class="muted">${t("run.agentSilent")}</p>`}
    <${Err} msg=${err} />
    ${sid && live && !quiet && html`<div class="acts"><button class="btn primary" onClick=${focus(sid, setErr)}><${Icon} name="terminal" />${t("act.openTerminalOf", { role: e.role })}</button></div>`}
    ${(e.kind === "agent" || e.kind === "human") && html`<${PromptFold} run=${r.id} entry=${e.id} step=${e.step} label=${e.kind === "agent" ? t("run.toldAgent") : t("proc.toldHuman")} />`}
    ${live && !quiet && html`<details class="more"><summary>${t("run.stepIn")}</summary><${ByHand} r=${r} /></details>`}
  </div>`;
}

function PromptFold({ run, entry, step, label }) {
  const [on, setOn] = useState(false);
  const { data, error } = useData(on ? `/api/runs/${enc(run)}/entries/${enc(entry)}/prompt` : null, false);
  return html`<details class="more" onToggle=${(ev) => setOn(ev.currentTarget.open)}><summary>${label}</summary>
    ${data ? (step ? html`<${Prompt} key=${getLang()} step=${step} text=${data.text} />` : html`<pre class="instr">${data.text}</pre>`)
      : error ? html`<p class="err-box">${error.message}</p>` : on && html`<p class="muted">${t("loading")}</p>`}
  </details>`;
}

const DefErrors = ({ p }) => html`
  ${p.errors.length > 0 && html`<div class="err-box">${[t("proc.invalid"), ...p.errors].join("\n")}</div>`}
  ${(p.triggerErrors || []).length > 0 && html`<div class="err-box">${[t("proc.triggerErrors"), ...p.triggerErrors].join("\n")}</div>`}`;


function Processes({ arg: name, sub, rest }) {
  const { data, error } = useData("/api/processes");
  const { data: steps } = useData("/api/steps", false);
  const { data: runs } = useData("/api/runs");
  if (!data) return html`<div class="page"><${Loading} error=${error} /></div>`;
  const list = [...data].sort((a, b) => Number(!a.valid) - Number(!b.valid));
  const p = name ? list.find((x) => x.name === name) : list[0];
  return html`<div class=${`split${name ? " picked" : ""}`}>
    <aside class="list" aria-label=${t("nav.processes")}>
      ${list.map((x) => html`<a class="item proc" href="#/process/${enc(x.name)}" aria-current=${p && p.name === x.name ? "true" : undefined} key=${x.name}>
        <b><${ProcessName}>${labelOf(x)}<//></b><span class="cnt">${x.openRuns.length || ""}</span><span class=${`sub${x.valid ? "" : " you-text"}`}>${x.valid ? descriptionOf(x) : t("proc.invalid")}</span></a>`)}
    </aside><${Grip} edge="list" />
    <main class="detail" key=${p ? p.name : ""}><a class="back" href="#/processes">← ${t("proc.all")}</a>
      ${p ? html`<${ProcessView} p=${p} sub=${sub} rest=${rest} runs=${runs} steps=${steps} key=${p.name} />`
        : name ? html`<p class="err-box">${t("proc.missing", { name })}</p>` : html`<p class="muted">${t("procs.empty")}</p>`}</main>
  </div>`;
}

const stepHref = (name, id) => `#/process/${enc(name)}/step/${enc(id)}`;

function ProcessView({ p, sub, rest, runs, steps }) {
  const human = p.entries.some((e) => e.role === "human");
  const at = sub === "step" ? p.entries.findIndex((e) => e.id === rest) : -1;
  return html`
    <section class="head">
      <div><h1><${ProcessName} size=${28}>${labelOf(p)}<//></h1></div>
      ${p.valid && html`<button class="btn primary" onClick=${() => go("start", p.name)}>${t("act.start")}</button>`}
    </section>
    ${descriptionOf(p) && html`<p class="body">${descriptionOf(p)}</p>`}
    <${DefErrors} p=${p} />
    <div class=${`read${at >= 0 ? " open" : ""}`}>
      <div class="readl">
        ${p.valid && html`<section><h2>${t("proc.when")}</h2><p>${processFacts(p).join(" · ")}</p></section>`}
        ${p.openRuns.length > 0 && html`<section><h2>${t("proc.openRuns")}</h2>${p.openRuns.map((rid) => {
          const r = (runs || []).find((x) => x.id === rid);
          return html`<p key=${rid}><a href="#/runs/${enc(rid)}">${r ? runTitle(r) || runName(r) : runLabel(rid)}</a>${r && repoName(r.vars) ? html` <span class="muted">· ${repoName(r.vars)} ·</span>` : ""}${r && html` <span class=${r.needsYou ? "you-text" : "muted"}>${headline(r).kind}</span>`}</p>`;
        })}</section>`}
        ${(p.roleDefs.length > 0 || human) && html`<section><h2>${t("proc.who")}</h2><dl class="goal">
          ${p.roleDefs.map((rd) => html`<dt>${rd.name}</dt><dd>${roleLine(rd, p.cwd)}</dd>`)}
          ${human && html`<dt>${t("You")}</dt><dd>${t("proc.youDo")}</dd>`}</dl></section>`}
        ${p.entries.length > 0 && html`<section><h2>${t("proc.stepsTitle")}</h2>
          <ol class="tl">${p.entries.map((e, i) => html`<${ProcessEntry} e=${e} p=${p} on=${i === at} panel=${at >= 0} key=${e.id} />`)}</ol>
          ${p.repeat && html`<p class="muted">${t("proc.again")}</p>`}
        </section>`}
        <details class="fold"><summary>${t("proc.file")}</summary><div><p>${t("proc.fileHint")}</p><p class="mono">${p.path}</p></div></details>
      </div>
      ${at >= 0 && html`<${StepPanel} p=${p} i=${at} steps=${steps} key=${p.entries[at].id} />`}
    </div>`;
}

function ProcessEntry({ e, p, on, panel }) {
  const badges = entryBadges(e);
  return html`<li><span class=${`dot ${e.kind === "human" ? "you-next" : "next"}`}></span><a class=${`pstep${on ? " on" : ""}`}
      href=${stepHref(p.name, e.id)} onClick=${panel ? inPanel(stepHref(p.name, e.id)) : undefined} aria-current=${on ? "step" : undefined}>
    <span>${roleChip(e)}${entryPhrase(e)}${e.detour ? html` <span class="muted">(${t("run.onlyIfNeeded")})</span>` : ""}</span>
    ${badges.length > 0 && html`<span class="muted small">${badges.map((b) => b.text).join(" · ")}</span>`}
    ${entryBranch(e, p.entries).map((b) => html`<span class="muted small">${b}</span>`)}
  </a></li>`;
}

function StepPanel({ p, i, steps }) {
  const e = p.entries[i];
  const { data: step, error } = useData(e.step ? `/api/steps/${enc(e.step)}` : null, false);
  const close = useRef(null);
  // below the breakpoint the panel is a sheet over the list: focus moves into it, off the hidden card
  useEffect(() => { if (matchMedia("(max-width: 1320px)").matches && close.current) close.current.focus(); }, []);
  useEffect(() => {
    const on = (ev) => { if (ev.key === "Escape") panelNav.close(`#/process/${enc(p.name)}`); };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [p.name]);
  const prev = p.entries[i - 1], next = p.entries[i + 1];
  const usedBy = ((steps || []).find((s) => s.id === e.step) || { usedBy: [] }).usedBy.filter((x) => x !== p.name);
  const short = (x) => { const s = entryPhrase(x); return s.length > 28 ? `${s.slice(0, 27)}…` : s; };
  return html`<aside class="panel" aria-label=${t("read.panel")}>
    <div class="phead">
      <div class="prow"><span class="small muted grow">${t("read.of", { n: i + 1, total: p.entries.length })}${e.step ? html` · <span class="mono">${e.step}</span>` : ""}</span>
        <a class="x" ref=${close} href=${`#/process/${enc(p.name)}`} aria-label=${t("act.close")}
          onClick=${(ev) => { if (plainClick(ev)) { ev.preventDefault(); panelNav.close(`#/process/${enc(p.name)}`); } }}><${Icon} name="close" /></a></div>
      <div class="ptitle"><div><span class="small muted">${entryWho(e, p.roleDefs)}</span><h2>${entryPhrase(e)}</h2></div></div>
    </div>
    <div class="pbody">
      <section><h3>${t("read.how")}</h3>
        <dl class="how">${entryFacts(e, p.roleDefs).map((f) => html`<dt>${f.k}</dt><dd class=${f.mono ? "mono" : ""}>${f.v}</dd>`)}</dl>
        ${entryBranch(e, p.entries).map((b) => html`<p class="branch small">${b}</p>`)}
      </section>
      ${e.step && html`<section>${step
        ? html`<${Prompt} key=${getLang()} step=${e.step} text=${step.body} head=${t(e.kind === "human" ? "proc.toldHuman" : "proc.told")} />`
        : html`<${Loading} error=${error} />`}</section>`}
      <section><h3>${t("read.where")}</h3>
        ${step && html`<${PathRow} label=${t("read.stepFile")} path=${step.path} />`}
        <${PathRow} label=${t("read.procFile", { n: i + 1 })} path=${p.path} />
        ${e.step && html`<p class="small muted">${steps ? (usedBy.length ? t("proc.usedIn", { list: usedBy.join(", ") }) : t("proc.usedNowhere")) : ""}</p>`}
      </section>
    </div>
    <div class="pfoot">
      ${prev ? html`<a class="btn quiet sm" href=${stepHref(p.name, prev.id)} onClick=${inPanel(stepHref(p.name, prev.id))}>‹ ${i} · ${short(prev)}</a>` : html`<span></span>`}
      ${next && html`<a class="btn quiet sm" href=${stepHref(p.name, next.id)} onClick=${inPanel(stepHref(p.name, next.id))}>${i + 2} · ${short(next)} ›</a>`}
    </div>
  </aside>`;
}

function PathRow({ label, path }) {
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard.writeText(path).then(() => setCopied(true), () => {});
  return html`<div class="path"><span class="grow"><small>${label}</small><span class="mono">${path}</span></span>
    <button class="btn sm" aria-label=${`${t("act.copy")}: ${label}`} onClick=${copy}><${Icon} name="copy" size=${16} />${t(copied ? "act.copied" : "act.copy")}</button></div>`;
}

/** A step's text as written, and — in a language other than English — a button that has flowd translate it. */
function Prompt({ step, text, head }) {
  const lang = getLang();
  const [tr, setTr] = useState(null); // null, "busy" or {text}
  const [show, setShow] = useState("tr");
  const [err, setErr] = useState(null);
  const translate = attempt(async () => {
    setTr("busy");
    try {
      setTr(await api("POST", `/api/steps/${enc(step)}/translate`, { lang }));
    } catch (e) {
      setTr(null);
      throw e;
    }
  }, setErr);
  const done = tr && tr !== "busy";
  const seg = (k, label) => html`<button class=${show === k ? "on" : ""} aria-pressed=${show === k} onClick=${() => setShow(k)}>${label}</button>`;
  return html`<div class="prompt">
    <div class="prow">${head && html`<h3 class="grow">${head}</h3>`}
      ${lang !== "en" && !tr && html`<button class="btn sm" onClick=${translate}><${Icon} name="translate" size=${18} />${t("read.translate")}</button>`}
      ${done && html`<div class="seg" role="group" aria-label=${t("read.textLang")}>${seg("tr", t("read.translation"))}${seg("orig", t("read.original"))}</div>`}
    </div>
    <${Err} msg=${err} />
    ${tr === "busy" && html`<p class="busy"><span class="spin" aria-hidden="true"></span>${t("read.translating")}</p>`}
    ${done && show === "tr" ? html`<pre class="instr tr">${tr.text}</pre><p class="small muted">${t("read.machine")}</p>` : html`<pre class="instr">${text}</pre>`}
  </div>`;
}

function StartForm({ arg: name }) {
  const { data: list, error } = useData("/api/processes", false);
  const { data: sessions } = useData("/api/sessions", false);
  const [bind, setBind] = useState({});
  const [err, setErr] = useState(null);
  if (!list) return html`<${Loading} error=${error} />`;
  const p = list.find((x) => x.name === name);
  if (!p) return html`<p class="err-box">${t("proc.missing", { name })}</p>`;
  const start = attempt(async () => {
    const r = await api("POST", "/api/runs", { process: name, bind: clean(bind) });
    go("run", r.run);
  }, setErr);
  return html`
    <a class="back small" href="#/process/${enc(name)}">← <${ProcessName}>${labelOf(p)}<//></a>
    <section class="head"><div><h1>${t("start.title", { name: labelOf(p) })}</h1>${descriptionOf(p) && html`<p class="lead">${descriptionOf(p)}</p>`}</div></section>
    ${p.roles.length > 0 && html`<div class="box form">${p.roles.map((role) => html`<label class="field">${t("start.who", { role })}
      <select value=${bind[role] || ""} onChange=${(e) => setBind({ ...bind, [role]: e.target.value })}>
        <option value="">${t("start.newTerminal")}</option>
        ${(sessions || []).map((s) => html`<option value=${s.id}>${sessionLabel(s)}</option>`)}
      </select></label>`)}</div>`}
    <${DefErrors} p=${p} />
    <${Err} msg=${err} />
    <div class="acts">${p.valid && html`<button class="btn primary" onClick=${start}>${t("act.start")}</button>`}
      <button class="btn quiet" onClick=${() => go("process", name)}>${t("act.cancel")}</button></div>`;
}

const LangSwitch = ({ lang, onLang }) => html`<div class="seg" role="group" aria-label=${t("lang.label")}>
  ${LANGS.map((l) => html`<button type="button" class=${l === lang ? "on" : ""} aria-pressed=${l === lang} onClick=${() => onLang(l)}>${l === "ru" ? "Русский" : "English"}</button>`)}
</div>`;

const Setting = ({ name, tone, children, action }) => html`<div class="setting"><strong>${name}</strong><span class=${tone || ""}>${children}</span>${action}</div>`;

function Settings({ lang, onLang, theme, onTheme, off, onOff }) {
  const { data, error } = useData("/api/plugins");
  const { data: cards, reload } = useData("/api/cards");
  const [err, setErr] = useState(null);
  const restart = async () => {
    await api("POST", "/api/restart");
    setTimeout(() => location.reload(), 2500);
  };
  const flip = (on) => async () => onOff((await api("POST", "/api/switch", { on })).off);
  const flipCards = attempt(async () => { await api("POST", "/api/cards", { on: !cards.on }); await reload(); }, setErr);
  const now = Date.now();
  return html`
    <h1>${t("set.title")}</h1>
    <${Err} msg=${err} />
    <section><h2>${t("set.plugins")}</h2>
      ${!data ? html`<${Loading} error=${error} />` : html`
        ${data.plugins.map((p) => html`<${Setting} name=${p.name} key=${p.name} tone=${p.lastError ? "you-text" : "ok-text"}>${p.lastError
          ? t("set.lastErrorAt", { when: p.lastErrorAt ? moment(p.lastErrorAt, now) : "", error: p.lastError }) : t("set.works")}<//>`)}
        <details class="fold"><summary>${t("set.tech")}</summary><div>
          <p class="muted small">${t("set.coreEvents")}: ${data.core.join(", ")}. ${t("set.adhoc")}</p>
          <div class="scroll"><table class="tech">
            <thead><tr><th>${t("set.plugin")}</th><th>${t("set.events")}</th><th>${t("set.actions")}</th><th>${t("set.watching")}</th></tr></thead>
            <tbody>${data.plugins.map((p) => html`<tr>
              <td>${p.name}<div class="muted src"><code>${p.source}</code></div></td>
              <td>${p.events.map((e) => `${p.name}.${e}`).join(", ")}</td>
              <td>${p.actions.join(", ") || "—"}</td>
              <td>${p.watches.length === 0 ? "—" : p.watches.map((w) => html`<div>${w.run === null
                ? html`${t("set.trigger")} · ${(w.processes || []).map((n, i) => html`${i ? ", " : ""}<a href="#/process/${enc(n)}"><${ProcessName}>${n}<//></a>`)} <span class="muted">${w.type}</span>`
                : html`<a href="#/run/${enc(w.run)}">${runLabel(w.run)}</a> · ${w.entry}`} ${w.error && html`<span class="err">${w.error}</span>`}</div>`)}</td>
            </tr>`)}</tbody>
          </table></div></div></details>`}
    </section>
    <section><h2>${t("set.service")}</h2>
      <${Setting} name=${t("set.processes")} action=${off !== undefined && (off === null
        ? html`<${AskButton} target="switch" label=${t("set.turnOff")} question=${t("sw.confirm")} yes=${t("yes.off")} act=${flip(false)} onError=${setErr} />`
        : html`<button class="btn" onClick=${attempt(flip(true), setErr)}>${t("sw.turnOn")}</button>`)}>${off === undefined ? "" : t(off === null ? "set.isOn" : "set.isOff")}<//>
      ${cards && html`<${Setting} name=${t("set.cards")} action=${html`<button class="btn" onClick=${flipCards}>${t(cards.on ? "set.turnOff" : "sw.turnOn")}</button>`}>${t(cards.on ? "set.cardsOn" : "set.cardsOff")}${cards.error
        && html`<br /><span class="you-text">${t("set.lastErrorAt", { when: moment(cards.error.at, now), error: cards.error.text })}</span>`}<//>`}
      <${Setting} name="flowd" action=${html`<${AskButton} target="flowd" label=${t("set.restart")} question=${t("set.restartConfirm")} yes=${t("yes.restart")} act=${restart} onError=${setErr} />`}>${t("set.flowdWorks")}<//>
    </section>
    <section><h2>${t("set.view")}</h2>
      <${Setting} name=${t("theme.label")} action=${theme && html`<button class="btn" onClick=${() => onTheme(null)}>${t("theme.auto")}</button>`}>${theme ? t(`theme.${theme}`) : t("theme.system")}<//>
      <${Setting} name=${t("set.language")} action=${html`<${LangSwitch} lang=${lang} onLang=${onLang} />`}><//>
    </section>`;
}

/** One button: the moon by day, the sun by night. */
function ThemeSwitch({ theme, onTheme }) {
  const other = (theme || systemTheme()) === "dark" ? "light" : "dark";
  return html`<button type="button" class="theme" aria-label=${t(other === "dark" ? "theme.toDark" : "theme.toLight")} title=${t(other === "dark" ? "theme.toDark" : "theme.toLight")}
    onClick=${() => onTheme(other)}><${Icon} name=${other === "dark" ? "moon" : "sun"} /></button>`;
}

// runs and processes lay their own list beside the page; the rest is one column
const PAGES = { runs: Now, done: Shipped, processes: Processes, process: Processes, run: Run, start: StartForm, settings: Settings, plugins: Settings };
const SPLIT = new Set([Now, Shipped, Processes]);
const TAB = { runs: "now", run: "now", done: "done", processes: "processes", process: "processes", start: "processes", settings: "settings", plugins: "settings" };
const NAV = [["now", "#/runs"], ["done", "#/done"], ["processes", "#/processes"], ["settings", "#/settings"]];

function pageTitle(page, arg, runs) {
  if (page === "runs" && arg === "new") return t("inbox.row");
  if ((page === "run" || page === "runs") && arg) {
    const r = (runs || []).find((x) => x.id === arg);
    return (r && runTitle(r)) || runLabel(arg);
  }
  if (page === "done" && arg && arg !== NONE) return arg.split("/").pop();
  if ((page === "process" || page === "start") && arg) return arg;
  return t(`nav.${TAB[page] || "now"}`);
}

function App() {
  const [page, arg, sub, rest] = useRoute();
  const [lang, setLangState] = useState(getLang());
  const [hidden, setHidden] = useState(savedHidden);
  const { data: openRuns } = useData("/api/runs");
  const { data: sw } = useData("/api/switch");
  const [offNow, setOffNow] = useState(undefined);
  const [offErr, setOffErr] = useState(null);
  // what the button just did wins until the stream brings the switch back
  const off = offNow !== undefined ? offNow : sw ? sw.off : undefined;
  useEffect(() => { setOffNow(undefined); }, [sw && sw.off]);
  // the tab's count and the favicon follow the home screen: a hidden process's runs are not counted
  const waiting = (openRuns || []).filter((r) => r.needsYou && !hidden.has(r.process)).length;
  const onHidden = (set) => {
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...set])); } catch { /* private window: the choice lasts this visit */ }
    setHidden(set);
  };
  const [theme, setThemeState] = useState(savedTheme);
  const onTheme = (x) => { setTheme(x); setThemeState(x); };
  const tab = TAB[page] || "now";
  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = waiting > 0 ? t("title.waiting", { n: waiting }) : t("title.page", { page: pageTitle(page, arg, openRuns) });
    const icon = document.getElementById("favicon");
    if (icon) icon.href = waiting > 0 ? "/icons/favicon-attention.svg" : "/icons/favicon.svg";
  });
  const onLang = (l) => {
    setLang(l);
    try { localStorage.setItem(LANG_KEY, l); } catch { /* private window: the choice lasts this visit */ }
    setLangState(l);
  };
  const Page = PAGES[page] || PAGES.runs;
  const page1 = html`<${Page} arg=${arg} sub=${sub} rest=${rest} lang=${lang} onLang=${onLang} theme=${theme} onTheme=${onTheme} off=${off} onOff=${setOffNow}
    hidden=${hidden} onHidden=${onHidden} key=${SPLIT.has(Page) ? TAB[page] || "now" : `${page}/${arg || ""}`} />`;
  return html`
    <header class="top">
      <a class="logo" href="#/runs">flows</a>
      <nav class="nav" aria-label=${t("nav.label")}>${NAV.map(([k, href]) => html`<a href=${href} aria-current=${tab === k ? "page" : undefined}><span class="tab" data-name=${t(`nav.${k}`)}>${t(`nav.${k}`)}</span>${k === "now" && waiting > 0 ? html`<span class="count">${waiting}</span>` : ""}</a>`)}</nav>
      <${ThemeSwitch} theme=${theme} onTheme=${onTheme} />
      <a class="btn startbtn" href="#/processes">${t("now.start")}</a>
    </header>
    ${off ? html`<div class="offbar" role="status"><span>${t("sw.bar", { when: moment(off, Date.now()) })}</span>
      <button class="btn" onClick=${attempt(async () => setOffNow((await api("POST", "/api/switch", { on: true })).off), setOffErr)}>${t("sw.turnOn")}</button>
      <${Err} msg=${offErr} /></div>` : ""}
    ${SPLIT.has(Page) ? page1 : html`<main class="page">${page1}</main>`}`;
}

// drawn whole: once the page's data and the fonts are here. Until then index.html shows the empty columns; a slow network is
// waited for a while, then the page says itself that it is loading
const fonts = [400, 600].map((w) => document.fonts.load(`${w} 16px "IBM Plex Sans"`, "aя"));
await Promise.race([Promise.allSettled([...fonts, ...needs(location.hash).map(load)]), new Promise((r) => setTimeout(r, 4000))]);
const root = document.getElementById("app");
root.textContent = "";
render(html`<${App} />`, root);
for (const path of later(location.hash)) load(path).catch(() => {});
