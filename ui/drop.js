// A message field that takes dropped files. A page never learns where a dropped file lies, so each one is
// uploaded, and the path of flowd's copy goes into the message for the agent to open.
import { html, useEffect, useRef } from "./vendor/preact-htm.js";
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

/** The textarea. `onPath` gets each path, `onBusy` whether an upload is under way, `onError` a message or null. */
export function DropField({ value, rows, onText, onKeyDown, onPath, onBusy, onError }) {
  const there = useRef(true);
  const waiting = useRef(0);
  useEffect(() => () => { there.current = false; }, []);
  // once the field is gone its message is too: a late path must not land in another run's
  const still = (fn) => (x) => { if (there.current) fn(x); };
  const over = (e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } };
  const drop = async (e) => {
    const files = [...e.dataTransfer.files];
    if (!files.length) return; // dropped text goes where the browser puts it
    e.preventDefault();
    // a folder comes as a file that cannot be read; only now, before any await, can the page tell them apart
    const folders = [...e.dataTransfer.items].filter((x) => x.kind === "file").flatMap((x, i) => (x.webkitGetAsEntry?.()?.isDirectory ? [i] : []));
    onError(null);
    waiting.current++;
    onBusy(true);
    const errors = await dropAll(files, upload, still(onPath), folders);
    waiting.current--;
    if (errors.length) still(onError)(errors.join("\n"));
    still(onBusy)(waiting.current > 0);
  };
  return html`<textarea rows=${rows} value=${value} onInput=${(e) => onText(e.target.value)} onKeyDown=${onKeyDown} onDragOver=${over} onDrop=${drop} />`;
}

export const Uploading = ({ on }) => (on ? html`<p class="small muted" role="status">${t("drop.busy")}</p>` : null);
