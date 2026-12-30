import { cardRequest, digest, lastWords, parseCard, readNew, transcriptOf, type Card, type CardInput } from "./cards.ts";
import { CommandPool } from "./command.ts";
import type { Store } from "./store.ts";

export const LANGS = ["ru", "en"];

export interface KeeperOptions {
  store: Store;
  claudeDir: string;
  /** the command: the request on stdin, `claude -p --output-format json`'s answer on stdout */
  argv: string[];
  timeoutMs: number;
  /** ends of turn within this time make one card */
  delayMs: number;
  /** the same for a run that waits for the person: only long enough for the transcript to be written */
  soonMs: number;
  /** how long an agent works in one turn before its next card */
  midMs: number;
  /** what the run is, for the request; null: it is gone */
  about: (run: string) => Pick<CardInput, "process" | "step" | "title"> | null;
  changed: () => void;
  log: (m: string) => void;
  now: () => number;
}

/** Keeps every open run's card (src/cards.ts) up to date: reads what was added to its agent's transcript, then asks the model. */
export class CardKeeper {
  private o: KeeperOptions;
  private pool: CommandPool;
  /** by session: the run its next card is for, and the timer to it */
  private due = new Map<string, { run: string; soon: boolean; timer: ReturnType<typeof setTimeout> }>();
  private busy = new Map<string, Promise<void>>();
  /** by session: when its conversation was last read for a card */
  private readAt = new Map<string, number>();
  private closed = false;
  private error: { text: string; at: number } | null = null;

  constructor(o: KeeperOptions) {
    this.o = o;
    this.pool = new CommandPool({ name: "the card writer", timeoutMs: o.timeoutMs, max: 2 });
  }

  get on(): boolean { return this.o.store.setting("cards") === "on"; }
  get lang(): string { return this.o.store.setting("lang") ?? "en"; }

  state(): { on: boolean; lang: string; error: { text: string; at: number } | null } {
    return { on: this.on, lang: this.lang, error: this.on ? this.error : null };
  }

  /** `flow`, run by an agent, says which Claude session the terminal session is. */
  heard(session: string, claude: string): void {
    this.o.store.setTranscript(session, claude);
  }

  /** The run's agent ended a turn: a card is due. */
  touch(run: string, session: string, soon: boolean): void {
    if (this.closed || !this.on) return;
    const was = this.due.get(session);
    if (was && was.run === run && (was.soon || !soon)) return;
    if (was) clearTimeout(was.timer);
    const timer = setTimeout(() => {
      this.due.delete(session);
      this.start(session, run);
    }, soon ? this.o.soonMs : this.o.delayMs);
    timer.unref();
    this.due.set(session, { run, soon, timer });
  }

  /** The run's agent is in the middle of a turn: a long one gets cards on the way too. */
  working(run: string, session: string): void {
    if (this.o.now() - (this.readAt.get(session) ?? -Infinity) >= this.o.midMs) this.touch(run, session, false);
  }

  /** The card as the UI shows it: in its language, else in the one it has. */
  card(run: string): (Card & { made: number | null }) | null {
    const c = this.on ? this.o.store.card(run) : null;
    const text = c && (c.texts[this.lang] ?? Object.values(c.texts)[0]);
    return text ? { ...text, made: c.made } : null;
  }

  /** The agent's last words, kept even when no card could be written. */
  said(run: string): string | null { return this.on ? this.o.store.card(run)?.said ?? null : null; }

  /** Another language: the open runs' cards are translated from themselves, no transcript is read. */
  translate(runs: string[]): void {
    if (this.closed || !this.on) return;
    const lang = this.lang;
    for (const run of runs) {
      const c = this.o.store.card(run);
      const from = c && !c.texts[lang] ? Object.values(c.texts)[0] : undefined;
      if (!c || !from) continue;
      void this.ask(run, lang, from, "").then((card) => {
        const latest = this.o.store.card(run);
        if (!card || latest?.made !== c.made) return; // a newer card came meanwhile, already in this language
        this.o.store.setCard(run, { ...latest, texts: { ...latest.texts, [lang]: card } });
        this.o.changed();
      });
    }
  }

  close(): void {
    this.closed = true;
    for (const d of this.due.values()) clearTimeout(d.timer);
    this.due.clear();
    this.pool.close();
  }

  /** Until no card is being written (tests). */
  async idle(): Promise<void> {
    while (this.busy.size) await Promise.all(this.busy.values());
  }

  /** One at a time per session: the next one reads from where this one ends. */
  private start(session: string, run: string): void {
    this.readAt.set(session, this.o.now());
    const before = this.busy.get(session) ?? Promise.resolve();
    const p = before.then(() => this.make(session, run)).catch((e) => this.o.log(`card of ${run}: ${(e as Error).message}`))
      .finally(() => { if (this.busy.get(session) === p) this.busy.delete(session); });
    this.busy.set(session, p);
  }

  private async make(session: string, run: string): Promise<void> {
    if (this.closed || !this.on) return;
    const { store } = this.o;
    const t = store.transcript(session);
    const path = t && transcriptOf(this.o.claudeDir, t.claude);
    const read = path ? readNew(path, t.seen) : null;
    if (!t || !read) return;
    const old = store.card(run);
    const messages = digest(read.messages);
    if (!messages) return store.setSeen(session, t.claude, read.seen);
    const said = lastWords(read.messages) ?? old?.said ?? null;
    if (said !== old?.said) {
      store.setCard(run, { texts: old?.texts ?? {}, made: old?.made ?? null, said });
      this.o.changed();
    }
    const lang = this.lang;
    const card = await this.ask(run, lang, old ? old.texts[lang] ?? Object.values(old.texts)[0] ?? null : null, messages);
    if (!card) return; // what was read is read again with the next turn
    store.tx(() => {
      store.setCard(run, { texts: { [lang]: card }, said, made: this.o.now() });
      store.setSeen(session, t.claude, read.seen);
    });
    this.o.changed();
    if (this.lang !== lang) this.translate([run]);
  }

  private async ask(run: string, lang: string, previous: Card | null, messages: string): Promise<Card | null> {
    const about = this.o.about(run);
    if (!about) return null;
    try {
      const card = parseCard(await this.pool.run(this.o.argv, cardRequest({ lang, ...about, previous, messages })));
      this.error = null;
      return this.closed ? null : card;
    } catch (e) {
      if (this.closed) return null;
      this.error = { text: (e as Error).message, at: this.o.now() };
      this.o.log(`card of ${run}: ${this.error.text}`);
      return null;
    }
  }
}
