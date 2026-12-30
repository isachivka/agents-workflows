import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CommandPool } from "./command.ts";

export const LANG_NAMES: Record<string, string> = { ru: "Russian", en: "English" };

export const instruction = (lang: string): string =>
  `Translate the text on stdin into ${LANG_NAMES[lang] ?? lang}. Keep code, commands, shell snippets, {{placeholders}}, ` +
  "URLs, file paths and Markdown exactly as they are. Output only the translation, nothing else.";

export interface TranslatorOptions {
  /** the command; the instruction is appended as its last argument and the text goes to stdin */
  argv: string[];
  /** where translations are cached, one file per command, instruction and text */
  dir: string;
  timeoutMs: number;
  /** how many may run at once; the rest wait in line */
  max: number;
}

/** Translates a step's text for the person reading it, with a local command (Codex by default). */
export class Translator {
  private o: TranslatorOptions;
  private pool: CommandPool;
  private pending = new Map<string, Promise<string>>();
  private read = new Map<string, string>();

  constructor(o: TranslatorOptions) {
    this.o = o;
    this.pool = new CommandPool({ name: "the translator", timeoutMs: o.timeoutMs, max: o.max });
  }

  /** Where a translation of this text lands: the command and the instruction are in the key, so changing either does not serve old translations. */
  private keyOf(body: string, lang: string): string {
    return createHash("sha256").update(JSON.stringify([[...this.o.argv, instruction(lang)], body])).digest("hex");
  }

  isCached(body: string, lang: string): boolean {
    return existsSync(join(this.o.dir, `${this.keyOf(body, lang)}.txt`));
  }

  /** The translation when it is there already; reading it starts nothing. */
  cached(body: string, lang: string): string | null {
    const key = this.keyOf(body, lang);
    const was = this.read.get(key);
    if (was !== undefined) return was;
    try {
      const text = readFileSync(join(this.o.dir, `${key}.txt`), "utf8");
      this.read.set(key, text);
      return text;
    } catch { return null; }
  }

  /** A translation runs or waits for its turn: work done ahead of time stays out of the way. */
  get busy(): boolean {
    return this.pool.busy;
  }

  /** Deletes the cached translations of every text but these. */
  prune(keep: { body: string; lang: string }[]): void {
    const wanted = new Set(keep.map((k) => `${this.keyOf(k.body, k.lang)}.txt`));
    let files: string[] = [];
    try { files = readdirSync(this.o.dir); } catch { return; }
    for (const f of files) if (f.endsWith(".txt") && !wanted.has(f)) rmSync(join(this.o.dir, f), { force: true });
  }

  translate(body: string, lang: string): Promise<string> {
    const argv = [...this.o.argv, instruction(lang)];
    const key = this.keyOf(body, lang);
    const file = join(this.o.dir, `${key}.txt`);
    if (existsSync(file)) return Promise.resolve(readFileSync(file, "utf8"));
    let p = this.pending.get(key);
    if (!p) {
      p = this.pool.run(argv, body)
        .then((text) => {
          const part = `${file}.${process.pid}.part`;
          try {
            mkdirSync(this.o.dir, { recursive: true });
            writeFileSync(part, text);
            renameSync(part, file); // a reader never sees half a file
          } catch {
            rmSync(part, { force: true }); // the cache is best effort: a good translation is not lost over it
          }
          return text;
        })
        .finally(() => this.pending.delete(key));
      this.pending.set(key, p);
    }
    return p;
  }

  close(): void {
    this.pool.close();
  }
}
