// A message field that takes files, dropped on it or chosen. A page never learns where such a file lies, so each one is
// uploaded, and the path of flowd's copy goes into the message for the agent to open.
import { html, useEffect, useLayoutEffect, useRef, useState } from "./vendor/preact-htm.js";
import { api } from "./lib.js";
import { t } from "./text.js";

const MOST = 16 * 1024 * 1024;

export const withPath = (text, path) => `${text}${!text || text.endsWith("\n") ? "" : "\n"}${path}`;

/** Why a file is not sent at all; null: it is. */
export function refusal(file, folder = false) {
  if (folder) return t("drop.folder", { name: file.name });
  if (file.size > MOST) return t("drop.tooBig", { name: file.name });
  return null;
}

/** One after another, so the paths come in the order of the files; returns what went wrong. `folders`: which ones are folders, by number. */
export async function dropAll(files, send, onPath, folders = []) {
  const errors = [];
  for (const [i, file] of files.entries()) {
    const why = refusal(file, folders.includes(i));
    if (why) { errors.push(why); continue; }
    try { onPath(await send(file)); } catch (e) { errors.push(`${file.name}: ${e.message}`); }
  }
  return errors;
}

const base64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result.slice(r.result.indexOf(",") + 1));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});
// an empty file may read as a bare "data:", with no comma to cut at
const upload = async (file) => (await api("POST", "/api/drops", { name: file.name, data: file.size ? await base64(file) : "" })).path;

/** Uploads files for one field: `take(files, folders)`. `onPath` gets each path, `onBusy` whether an upload is under way, `onError` a message or null. */
export function useUploads({ onPath, onBusy, onError }) {
  const there = useRef(true);
  const waiting = useRef(0);
  useEffect(() => () => { there.current = false; }, []);
  // once the field is gone its message is too: a late path must not land in another run's
  const still = (fn) => (x) => { if (there.current) fn(x); };
  return async (files, folders = []) => {
    onError(null);
    waiting.current++;
    onBusy(true);
    const errors = await dropAll(files, upload, still(onPath), folders);
    waiting.current--;
    if (errors.length) still(onError)(errors.join("\n"));
    still(onBusy)(waiting.current > 0);
  };
}

/** The textarea; `take` gets what is dropped on it. */
export function DropField({ value, rows, onText, onKeyDown, take }) {
  const over = (e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } };
  const drop = (e) => {
    const files = [...e.dataTransfer.files];
    if (!files.length) return; // dropped text goes where the browser puts it
    e.preventDefault();
    // a folder comes as a file that cannot be read; only now, before any await, can the page tell them apart
    take(files, [...e.dataTransfer.items].filter((x) => x.kind === "file").flatMap((x, i) => (x.webkitGetAsEntry?.()?.isDirectory ? [i] : [])));
  };
  return html`<textarea rows=${rows} value=${value} onInput=${(e) => onText(e.target.value)} onKeyDown=${onKeyDown} onDragOver=${over} onDrop=${drop} />`;
}

/** What was chosen. Emptied after, or choosing the same file again would be no change. */
export function chosen(input) {
  const files = [...input.files];
  input.value = "";
  return files;
}

/**
 * Tells whether a press on the button opened no picker. An app's web view may refuse one, and then the choice is cancelled
 * at once. A picker that opens takes the page's focus or hides the page before it can be cancelled.
 */
export function watchPicker(tell, win = globalThis, doc = document) {
  let left = false;
  const leave = () => { left = true; tell(false); };
  const hide = () => { if (doc.hidden) leave(); };
  win.addEventListener("blur", leave);
  doc.addEventListener("visibilitychange", hide);
  return {
    pressed() { left = false; tell(false); },
    cancelled() { if (!left) tell(true); },
    stop() { win.removeEventListener("blur", leave); doc.removeEventListener("visibilitychange", hide); },
  };
}

/** For a touch screen, which has nothing to drop a file with: the system's picker. The style hides it elsewhere. */
export function Attach({ take }) {
  const input = useRef(null);
  const picker = useRef(null);
  const [shut, setShut] = useState(false);
  useLayoutEffect(() => { picker.current = watchPicker(setShut); return picker.current.stop; }, []);
  return html`<div class="attach"><button type="button" class="btn" onClick=${() => { picker.current.pressed(); input.current.click(); }}>${t("drop.attach")}</button>
    <input ref=${input} type="file" multiple hidden onCancel=${() => picker.current.cancelled()}
      onChange=${(e) => { const files = chosen(e.currentTarget); if (files.length) take(files); }} />
    ${shut && html`<p class="small muted" role="status">${t("drop.shut")}</p>`}</div>`;
}

export const Uploading = ({ on }) => (on ? html`<p class="small muted" role="status">${t("drop.busy")}</p>` : null);
