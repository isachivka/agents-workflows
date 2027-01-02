// Writing to flows without choosing a run: one field, and under it what became of each message.
import { html, useState } from "./vendor/preact-htm.js";
import { api, useData, attempt, enc, Err, Loading } from "./lib.js";
import { Attach, DropField, Uploading, useUploads, withPath } from "./drop.js";
import { Autopilot, savedAutopilot, saveAutopilot } from "./autopilot.js";
import { repoName } from "./pr.js";
import { t, listTitle, moment, runLabel } from "./text.js";

/** The route of this page beside the list: `#/runs/new` (a run's id always has a number sign). */
export const NEW = "new";

// kept while the person looks at a run and comes back
let draft = "";

export function Inbox({ runs, now }) {
  const { data, error } = useData("/api/inbox");
  const [text, setText] = useState(draft);
  const [auto, setAuto] = useState(savedAutopilot);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const type = (x) => { draft = x; setText(x); };
  const take = useUploads({ onPath: (p) => type(withPath(draft, p)), onBusy: setUploading, onError: setErr });
  const send = attempt(async () => {
    if (!text.trim() || busy || uploading) return;
    setBusy(true);
    try {
      await api("POST", "/api/inbox", { text, autopilot: auto });
      type("");
    } finally { setBusy(false); }
  }, setErr);
  const keys = (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } };
  if (!data) return html`<${Loading} error=${error} />`;
  const router = runs.find((r) => r.inbox && r.needsYou);
  return html`<h1>${t("inbox.title")}</h1>
    <form class="write" onSubmit=${(e) => { e.preventDefault(); send(); }}>
      <label>${t("inbox.hint")}<${DropField} rows="5" value=${text} onText=${type} onKeyDown=${keys} take=${take} /></label>
      <${Attach} take=${take} />
      <${Uploading} on=${uploading} />
      <${Autopilot} on=${auto} onFlip=${(on) => { setAuto(on); saveAutopilot(on); }} />
      <${Err} msg=${err} />
      <button class="btn primary" type="submit" disabled=${!text.trim() || busy || uploading}>${t("write.send")}</button>
    </form>
    ${router && html`<p class="you-text">${t("inbox.stuck")} <a href="#/runs/${enc(router.id)}">${t("inbox.look")}</a></p>`}
    ${data.messages.length > 0 && html`<ul class="msgs" aria-label=${t("inbox.sent")}>${data.messages.map((m) => html`<${Message} m=${m} runs=${runs} now=${now} key=${m.id} />`)}</ul>`}`;
}

function Message({ m, runs, now }) {
  const [err, setErr] = useState(null);
  const run = m.run && runs.find((r) => r.id === m.run);
  const link = m.run && html`<a href="#/runs/${enc(m.run)}">${run ? listTitle(run) : runLabel(m.run)}</a>${run && repoName(run.vars) ? ` · ${repoName(run.vars)}` : ""}`;
  return html`<li><p class="msg">${m.text}</p>
    ${m.state === "answered" ? html`<p class="msg answer">${m.answer}</p>` : html`<p class="small muted">${t(`inbox.${m.state}`)} ${link}</p>`}
    ${m.state === "offered" && html`<button type="button" class="btn" onClick=${attempt(() => api("POST", `/api/inbox/${m.id}/send`), setErr)}>${t("inbox.sendThere")}</button>`}
    <${Err} msg=${err} /><span class="small muted">${moment(m.created, now)}</span></li>`;
}
