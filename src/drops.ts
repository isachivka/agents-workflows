import { randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Where dropped files land. flowd deletes nothing here: the system clears /tmp. */
export const DROP_ROOT = "/tmp/flows";
export const DROP_BYTES = 16 * 1024 * 1024;
const DROP_TOTAL = 256 * 1024 * 1024;

const size = (n: number) => (n < 1024 * 1024 ? `${Math.ceil(n / 1024)} KB` : `${Math.round(n / 1024 / 1024)} MB`);

/** The path is read out of a sentence, so the name keeps only what cannot end it early. macOS names arrive decomposed. */
function safe(name: string): string {
  const base = name.normalize("NFC").split(/[\\/]/).at(-1)!;
  const [, stem, ext] = /^(.+)(\.[A-Za-z0-9]{1,16})$/s.exec(base) ?? [, base, ""];
  return ([...stem!.replace(/[^\p{L}\p{N}_-]+/gu, "-")].slice(0, 60).join("").replace(/^-+|-+$/g, "") || "file") + ext;
}

/** What the drops take on disk; a file that goes away meanwhile counts for nothing. */
function used(root: string): number {
  let sum = 0;
  for (const e of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    try { sum += statSync(join(e.parentPath, e.name)).size; } catch { /* cleared meanwhile */ }
  }
  return sum;
}

/** Keeps a dropped file, whatever it is, under a folder of its own with a random name, readable by this user only. */
export function saveDrop(root: string, name: string, data: Buffer, limits = { file: DROP_BYTES, total: DROP_TOTAL }): { path: string } | { status: number; error: string } {
  if (data.length > limits.file) return { status: 413, error: `the file is ${size(data.length)}: at most ${size(limits.file)}` };
  // anyone can create names in /tmp: a link or another user's folder put there first must not get the file
  try { mkdirSync(root, { mode: 0o700 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  const st = lstatSync(root);
  if (!st.isDirectory() || st.uid !== process.getuid!()) return { status: 409, error: `${root} is not a folder of this user: remove it and drop the file again` };
  chmodSync(root, 0o700);
  if (used(root) + data.length > limits.total) return { status: 409, error: `the folder for dropped files is full (${size(limits.total)}): clear ${root}` };
  const dir = join(root, randomBytes(8).toString("hex"));
  mkdirSync(dir, { mode: 0o700 });
  const path = join(dir, safe(name));
  writeFileSync(path, data, { mode: 0o600, flag: "wx" });
  return { path };
}
