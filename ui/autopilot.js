// The autopilot switch: a task that asks the person nothing. On the "Write" page it goes with the message, on a task's page it acts at once.
import { html, useState } from "./vendor/preact-htm.js";
import { api, attempt, enc, Err } from "./lib.js";
import { t } from "./text.js";

const KEY = "flows.autopilot";
/** The switch of the "Write" page, as the person last left it in this browser. */
export function savedAutopilot() {
  try { return localStorage.getItem(KEY) === "on"; } catch { return false; }
}
export function saveAutopilot(on) {
  try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* private window: the choice lasts this visit */ }
}

export const Autopilot = ({ on, busy, onFlip }) => html`<label class="autopilot"><input type="checkbox" role="switch" checked=${on} disabled=${busy}
  onChange=${(e) => onFlip(e.currentTarget.checked)} /><span><strong>${t("auto.name")}</strong><small>${t("auto.why")}</small></span></label>`;

/** An open task's own switch; nothing for a run that is no task. */
export function TaskAutopilot({ r }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  if (typeof r.autopilot !== "boolean") return null;
  const flip = attempt(async (on) => {
    setBusy(true);
    setErr(null);
    try { await api("POST", `/api/runs/${enc(r.id)}/autopilot`, { on }); } finally { setBusy(false); }
  }, setErr);
  return html`<${Autopilot} on=${r.autopilot} busy=${busy} onFlip=${flip} /><${Err} msg=${err} />`;
}
