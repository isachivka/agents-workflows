import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, watch as fsWatch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Cron } from "croner";
import { linkedDirs, linkedState, loadDefs, type DefCtx } from "./defs.ts";
import { envName, formatDuration, matches, missingProcess, newRun, ordinal, passOf, renderData, renderPrompt, renderWith, step } from "./engine.ts";
import { composerText, expandHome, shq, type Hold, type ReviewResult, type SessionInfo, type SessionList, type SpawnOpts, type Terminal } from "./agterm.ts";
import { zmxName } from "./zmx.ts";
import { shrankFromEnd, type DraftBox } from "./input.ts";
import { currentClaudeSession, findClaudeSession, findCodexSession } from "./transcripts.ts";
import { agentOf, agentSpawn, lineSkills, resumeSpawn } from "./skills.ts";
import { PluginHost, msg, readPluginConfig, subscriptionKey, type ActiveChat, type ChatMessage, type PageAnswer, type Watch } from "./plugins.ts";
import { Store, type Call, type OutboxRow, type StoredEvent } from "./store.ts";
import { decide } from "./calls.ts";
import { atDialog, toolPrompt, type ToolPrompt } from "./prompts.ts";
import { ASKED_COMMAND, parseVerdict, type AskedInput } from "./asked.ts";
import type { Presence } from "./presence.ts";
import { renderTemplate } from "./template.ts";
import { CardKeeper } from "./card-keeper.ts";
import { CARD_COMMAND, LANGS, transcriptOf, type CardTexts } from "./cards.ts";
import { CommandPool, killGroup } from "./command.ts";
import { Translator } from "./translate.ts";
import { Reports } from "./reports.ts";
import { askPage, parseAnswer } from "./ask.ts";
import { TERMINAL } from "./types.ts";
import type { Answer, Asleep, Defs, Question, Dict, Entry, FlowEvent, InboxMessage, Input, Notify, OnFail, Process, Remark, Review, RunState, RunStatus, SessionStatus, StepResult, Stuck, WaitContent } from "./types.ts";

export interface FlowdOptions {
  home: string;
  statePath: string;
  agterm: Terminal;
  /** headless sessions for processes with `terminal: zmx` */
  zmx?: Terminal;
  pluginDirs: string[];
  now?: () => number;
  tickMs?: number;
  flushMs?: number;
  gapMs?: number;
  spawnGraceMs?: number;
  watchDefs?: boolean;
  retryBaseMs?: number;
  log?: (m: string) => void;
  /** Claude Code's config, read to tell whether a spawn's folder is trusted */
  claudeConfig?: string;
  /** Claude Code's own directory: transcripts in `projects/`, the user's skills, installed plugins. Default `$CLAUDE_CONFIG_DIR`, else `~/.claude` */
  claudeDir?: string;
  /** Codex's own directory: `config.toml` (trusted folders), `sessions/`. Default `$CODEX_HOME`, else `~/.codex` */
  codexDir?: string;
  /** the translator for step prompts: an argv; the instruction is appended, the text goes to stdin (default: Codex gpt-6-luna) */
  translate?: string[];
  /** how long a translation may take before its process group is killed (default 2 minutes) */
  translateTimeoutMs?: number;
  /** languages every step's prompt is translated into ahead of time, while the translator is idle (none by default) */
  pretranslate?: string[];
  /** how long after a step file changes the steps are translated ahead (default 1 minute; twice that after start) */
  pretranslateDelayMs?: number;
  /** what writes the runs' cards: an argv, the request on stdin (default: Claude Haiku) */
  cardCommand?: string[];
  /** what tells whether the person asked for a tool's call: an argv, the request on stdin (default: Claude Sonnet) */
  askedCommand?: string[];
  /** ends of turn within this time make one card (default 20 s) */
  cardDelayMs?: number;
  /** the same once the run waits for the person (default 1 s: the transcript is written by then) */
  cardSoonMs?: number;
  /** how often the folder-trust dialog is looked for after a spawn (30 looks) */
  trustPollMs?: number;
  /** pause_on: between Esc to an agent and the line telling it to stop */
  pauseKeyDelayMs?: number;
  /** a done run's zmx agent: how long after its last turn is confirmed over flowd closes it (default 60 s) */
  zmxQuietMs?: number;
  /**
   * A line held back by a person's draft that nobody has touched for this long clears it with Ctrl+U and
   * goes out (default 10 minutes; 0: never, drafts are left alone).
   */
  draftClearMs?: number;
  /** between one Ctrl+U of that clearing and reading the box again (default 400 ms) */
  draftKeyMs?: number;
  /** whether somebody is at this computer (src/presence.ts); null, or absent: it cannot be told */
  presence?: () => Promise<Presence | null>;
  /** how often every open run's title is re-read from its PR (0: never on a timer) */
  titleMs?: number;
  /** agents' reports: where the copies live and the public base of their links (FLOWS_REPORTS_URL); none: not served */
  reports?: { dir: string; url: string };
  /** how a shell entry's command is run; the command is appended (default: a login zsh) */
  shell?: string[];
}

export interface Result {
  error?: string; run?: string; queued?: { position: number; open: number; max: number };
  /** a start taken as the choice for a run's inner still ahead: `process` runs inside `in` once it gets there */
  nests?: { process: string; in: string };
}

export interface PlanItem {
  id: string; kind: string; role: string | null; detour: boolean; waitFor: string | null; status: string;
  step: string | null; summary: string | null; summaries: Record<string, string>; do: string | null; startedAt: number | null; note: string | null;
  onFail: OnFail; after: { goto: string } | null;
  /** a pause entry's length (ms) */
  waitMs: number | null;
  /** a shell entry's command */
  sh: string | null;
}

/** Why a request about a finished run was not done; `code` for the page to say it in its own language. */
export type Refused = { error: string; code?: "moved" | "off" };

/** A finished task as the Done page reads it (`GET /api/done`). */
export interface DoneTask {
  id: string; process: string; label: string; labels: Record<string, string> | null;
  /** only what names it: `title`, `project`, `pr` */
  vars: Record<string, string>;
  created: number;
  /** its first ending (ms); `finished.at` is the last one */
  first: number;
  /** how many times the person sent it back with a remark */
  remarks: number;
  finished: NonNullable<RunSummary["finished"]>;
}

export interface RunSummary {
  /** what a person calls it (runName), and its process (`label:`, else the name; `labels` in each language it has) */
  id: string; name: string; label: string; labels: Record<string, string> | null; process: string;
  /** roles put to sleep by hibernate: the next line to one resumes its conversation */
  asleep: string[]; iteration: number; status: string; reason: string | null;
  /** who paused it: "off" (flows is off), "pause_on" (its process's switch), null (the person) */
  pausedBy: string | null;
  current: string | null; currentStatus: string | null; currentKind: string | null; waitingOn: string | null;
  /** how many times the current entry has been started in this round: a Done from the UI names it, with `iteration` */
  currentAttempt: number | null;
  roles: Record<string, string | null>; vars: Record<string, string>; needsYou: boolean;
  agentWait: { note: string; human: boolean; since: number } | null;
  /** the current entry is a pause: when it ends (ms) */
  waitUntil: number | null;
  /** what the run is about, for the UI (cards on, a Claude agent, and one written so far), and the agent's own last words */
  card: { texts: CardTexts; made: number | null } | null;
  said: string | null;
  /** the open review the run waits on (`flow review`): its id */
  review: string | null;
  /** a nested run: the run whose agent it works in; and the nested run working in this one's */
  parent: string | null;
  child: string | null;
  /** queued for a hold: its name and the run that has it */
  heldBy: { hold: string; run: string | null } | null;
  /** it waits for the person because a line for this agent cannot go out, or the agent asks in its terminal (`asks`): why, and since when */
  lineHeld: { role: string; reason: string; since: number } | null;
  /** a queued run: its place in line and how full its process is */
  queue: { position: number; open: number; max: number } | null;
  /** it ended and its process takes remarks (`remark:`): which ending, whether the person accepted it, the last agent's report */
  finished: { ending: number; at: number; accepted: boolean; report: string | null } | null;
  /** sent back to work with these words, and its first agent has not begun yet */
  returned: { text: string } | null;
  /** it takes the messages written without a run (`inbox: true`) */
  inbox: boolean;
  /** which program each role runs, as its spawn command says */
  agents: Record<string, "claude" | "codex" | "other">;
  /** agent roles run by Claude in agterm: their conversation can be reopened once the session is gone */
  resumable: string[];
  /** a task of the person's that goes on without asking them; null: not a task, or it has ended */
  autopilot: boolean | null;
  /** its process has `restore:`: restoring a session brings the run back, and a lost window can be opened again */
  restores: boolean;
  created: number; updated: number;
  plan: PlanItem[];
}

const pad = (n: number) => String(n).padStart(2, "0");
/**
 * What a person calls a run: its title first (`<title> · <label>`), else `<label> · DD.MM HH:MM`, when it
 * was created in local time — a sync is known by its day, not its number. The label is the process's
 * `label:`, else its name.
 */
export function runName(run: RunState, label: string | undefined, created: number): string {
  const what = label ?? run.process;
  const title = run.vars.title?.trim();
  if (title) return `${title} · ${what}`;
  const d = new Date(created);
  return `${what} · ${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A step's shell sees every var's name in capitals, so any spelling of this one would pass there for the switch. */
const setsAutopilot = (vars: unknown): boolean => Object.keys(stringVars(vars)).some((k) => envName(k) === "AUTOPILOT");
/** the agent whose step it is, standing at a question */
interface Asking { entry: string; pass: string; role: string; session: string }

const NOT_A_VAR = "autopilot is not set as a variable: only the person turns it on or off, on the task's page or beside Send";

/** What an agent does where it would have asked the person (autopilot). */
const ALONE = "Decide by your own recommendation and go on with the step; a plan that waited for their yes is approved as written. "
  + "Leave undone what cannot be taken back and goes beyond the request. Name what you decided, and what only they can do, in the task's report; "
  + "`flow failed` only when the step cannot be finished without them.";

/** how long every list agterm gives must lack a session before flowd takes it for closed by itself */
const GONE_MS = 60_000;
/** how long a line waits before the log and the run's page say why */
const LINE_HELD_MS = 600_000;
/** what a stuck run tells the person, by reason */
const STUCK_TEXT: Record<string, (role: string) => string> = {
  asks: (role) => `${role} waits for an answer in its terminal`,
  covered: (role) => `flows cannot write to ${role}: a window is open over its terminal`,
  draft: (role) => `flows cannot write to ${role}: unsent text is in its input box`,
  preview: (role) => `flows cannot write to ${role}: the caret is in a file preview, finish there and press Esc`,
  unclear: (role) => `flows cannot write to ${role}: its input box cannot be read`,
  unreachable: () => "flows cannot write to its agents: agterm does not answer or takes no text",
  missing: (role) => `flows cannot write to ${role}: agterm does not have its terminal`,
};
const AGTERM_STATUSES = new Set(["active", "completed", "idle", "blocked"]);
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const stepBodies = (d: Defs) => JSON.stringify(Object.values(d.steps).map((s) => [s.id, s.summary, s.body]));
/** Text already mostly in a language's script needs no translation into it. */
const SCRIPTS: Record<string, RegExp> = { ru: /\p{Script=Cyrillic}/gu, en: /\p{Script=Latin}/gu };
const writtenIn = (text: string, lang: string): boolean => {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const own = SCRIPTS[lang] ? text.match(SCRIPTS[lang])?.length ?? 0 : 0;
  // commands and paths are Latin in any language: a third in Cyrillic is a Russian prompt
  return letters > 0 && own / letters > (lang === "ru" ? 0.3 : 0.7);
};
const strings = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.map(String) : undefined);
const stringVars = (v: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(v && typeof v === "object" ? (v as Dict) : {}).map(([k, x]) => [k, String(x)]));


// the login shell finds codex; "$@" passes the argv through without quoting anything into a string
const TRANSLATE = ["/bin/zsh", "-lc", 'exec "$@"', "zsh", "codex", "exec", "-m", "gpt-6-luna", "--sandbox", "read-only",
  "--ephemeral", "--skip-git-repo-check", "-c", "model_reasoning_effort=low"];

/** A question an agent asks before it reads its first line; `marker` and `yes` match the screen with its whitespace taken out. */
interface StartQuestion { who: string; about: string; marker: string; yes: RegExp; choice: string; down: boolean }

export class Flowd {
  home: string;
  store: Store;
  agterm: Terminal;
  zmx: Terminal | undefined;
  plugins: PluginHost;
  defs: Defs = { processes: {}, steps: {}, invalid: {} };
  now: () => number;
  private o: FlowdOptions;
  private log: (m: string) => void;
  private chain: Promise<unknown> = Promise.resolve();
  /** work started beside the event chain (answering a trust dialog); idle() and close() wait for it */
  private side = new Set<Promise<unknown>>();
  /** running shell entries, killed on close */
  private children = new Set<ChildProcess>();
  private closing = false;
  /** the event being processed: a run that ends while it is is ended by it (zmx closing measures from it) */
  private processingEvent: number | undefined;
  /** the zmx closing pass in flight: one at a time, and close() waits for it */
  private zmxClosingPass: Promise<void> | undefined;
  /** the sidebar row's status is being brought up to date (lightRow) */
  private lighting = false;
  private answering = false;
  /** sessions whose dialog is left to the person, with that dialog; `said`: until they write something more */
  private leftPrompts = new Map<string, { key: string; said?: string }>();
  /** sessions whose dialog flowd is answering now */
  private keying = new Set<string>();
  /** by session: the check of its dialog (src/asked.ts); no answer yet while it runs */
  private checks = new Map<string, { of: string; answer?: "yes" | "no" }>();
  private askedPool = new CommandPool({ name: "the check", timeoutMs: 60_000, max: 4 });
  /** an asking of the terminals for unannounced closes is out (startUnannounced) */
  private unannounced = false;
  private stop!: () => void;
  /** settles when close() begins */
  private stopping = new Promise<void>((resolve) => { this.stop = resolve; });
  /**
   * Drafts holding a line back, per session: a hash of what the box showed (text and caret) and since when it
   * has not changed. In memory only (a restart starts the clock over), never the draft's text. `given`: a
   * clearing stopped on this very box, or the caret is not at its end; nothing more until the box changes.
   */
  private drafts = new Map<string, { hash: string; since: number; given: boolean }>();
  private warmTimer: ReturnType<typeof setTimeout> | undefined;
  private warming = false;
  private warmAgain = false;
  private listeners = new Set<(what: "runs" | "defs") => void>();
  private lastTyped = new Map<string, number>();
  /** lines that could not go out at the last flush, by outbox row; in memory only, a restart starts the clock over */
  private holds = new Map<number, { run: string; role: string; reason: Hold | "asks"; since: number; told: boolean; answer: boolean }>();
  /** agterm sessions open runs hold that its lists lack, and since when: see noteAgtermList */
  private missingSince = new Map<string, number>();
  /** logOnce: the faults logged and not over */
  private faults = new Map<string, string>();
  private spawning = new Set<string>();
  /** processes their `pause_on` switch has paused: their starts queue, their queue waits */
  private pausedProcesses = new Set<string>();
  /** hibernate: sessions of runs that ended, closed once their agent's last turn is over */
  private endedSessions = new Map<string, string>();
  /** sessions a stop is closing now */
  private closingSessions = new Set<string>();
  /** a look for windows without a run is under way */
  private leftWindows = false;
  /** sessions told to stop by a switch: the turn the stop line starts is theirs to finish, not stopped again */
  private stoppedSessions = new Set<string>();
  /** when flows was switched off (nothing new starts, runs pause, events wait), or null while it is on */
  private off: number | null = null;
  /** hibernate: `<run>\0<role>\0<session>` being put to sleep, or with no conversation to resume */
  private sleeping = new Set<string>();
  private flushRun: Promise<void> | undefined;
  private timers: ReturnType<typeof setInterval>[] = [];
  private crons: Cron[] = [];
  private watcher: FSWatcher | undefined;
  /** directories outside the home its definitions link to, by path: a pull there is an edit too */
  private linkWatchers = new Map<string, FSWatcher>();
  private reloadTimer: ReturnType<typeof setTimeout> | undefined;
  /** what linked definitions looked like at the last tick: a change the file events missed reloads */
  private linkedSeen = "";
  private loaded = false;
  private queueing = false;
  private translator: Translator;
  private cards: CardKeeper;
  /** by id: what stops the wait for a review's end */
  private reviewWaits = new Map<string, AbortController>();
  private reviewFaults = new Map<string, string>();
  /** callsNow: under way, asked for again meanwhile, and the runs whose call is being posted */
  private calling = false;
  private callAgain = false;
  private sendingCalls = new Set<string>();
  private openingReview = new Set<string>();
  reports: Reports | undefined;
  private closingQuestions = false;
  private notices: Promise<unknown> = Promise.resolve();
  private opening = new Map<string, Promise<string>>(); // a root run's conversation being opened
  private subscribing = false; // set by init once stored events replayed: a trigger may start runs from then on

  constructor(o: FlowdOptions) {
    this.o = o;
    this.translator = new Translator({
      argv: o.translate ?? TRANSLATE, dir: join(dirname(o.statePath), "translations"),
      timeoutMs: o.translateTimeoutMs ?? 120_000, max: 2,
    });
    this.reports = o.reports ? new Reports(o.reports) : undefined;
    if (this.reports) this.reports.questions = { state: (t) => this.questionState(t), post: (t, kind, body) => this.enqueue(() => this.questionPost(t, kind, body)) };
    this.home = o.home;
    this.agterm = o.agterm;
    this.zmx = o.zmx;
    this.now = o.now ?? Date.now;
    this.log = o.log ?? ((m) => console.error(`[flowd] ${m}`));
    this.store = new Store(o.statePath);
    this.cards = new CardKeeper({
      store: this.store, claudeDir: this.claudeDir(), argv: o.cardCommand ?? CARD_COMMAND, timeoutMs: 90_000,
      delayMs: o.cardDelayMs ?? 20_000, soonMs: o.cardSoonMs ?? 1_000, midMs: 120_000, now: this.now, log: this.log,
      changed: () => this.changed("runs"),
      about: (id) => {
        const run = this.store.getRun(id);
        if (!run) return null;
        const p = this.defs.processes[run.process], cur = this.currentEntry(run);
        return { process: [p?.label ?? run.process, p?.description].filter(Boolean).join(": "), title: run.vars.title ?? null,
          step: cur?.step ? this.defs.steps[cur.step]?.summary ?? cur.step : cur?.id ?? null };
      },
    });
    this.plugins = new PluginHost({
      dirs: o.pluginDirs,
      config: readPluginConfig(o.home, this.log),
      sink: (e) => { void this.submit(e); },
      onMessage: (adapter, m) => { void this.enqueue(() => this.incoming(adapter, m)); },
      onAnswer: (adapter, a) => { void this.enqueue(async () => this.answerFrom(adapter, a)); },
      log: this.log,
      retryBaseMs: o.retryBaseMs,
      refresh: (w) => this.waitNow(w),
    });
  }

  async init(): Promise<void> {
    mkdirSync(this.home, { recursive: true });
    await this.plugins.load();
    this.reloadDefs();
    const off = this.store.setting("off");
    this.off = off === null ? null : Number(off);
    // a switch that was off stays off until its plugin says otherwise: no queued run slips out meanwhile
    // (anything submitted from here on, the sessions' reconcile first, may start queued runs)
    for (const run of this.store.openRuns()) if (run.pausedBy === "pause_on") this.pausedProcesses.add(run.process);
    // the session check refreshes the statuses first, but what it found (a session gone, a turn that
    // ended) is queued after the events stored and not processed before the restart: a report written
    // before a crash still finds its session bound, then the session's close unbinds it
    const pending = this.store.unprocessed();
    const found = await this.reconcileSessions();
    for (const e of pending) void this.enqueue(() => this.process(e.id));
    for (const e of found) void this.submit(e);
    this.plugins.startAll();
    // runs resuming come first: the steps are translated ahead a while after start
    this.scheduleWarm(2 * (this.o.pretranslateDelayMs ?? 60_000));
    // Behind the replayed events, so a report stored before a crash wins, and before any watch is
    // armed, so an action a fresh event starts is not mistaken for one the restart cut off.
    void this.enqueue(async () => {
      for (const run of this.store.openRuns()) {
        const cur = this.currentEntry(run);
        if (cur?.kind === "action" && (cur.do?.includes(".") || cur.sh !== undefined) && run.entries[cur.id]?.status === "active") {
          // its promise (or its shell) died with the old process: fail the entry so on_fail decides
          const note = cur.sh !== undefined ? "flowd restarted while the command ran" : "flowd restarted while the action ran";
          await this.process(this.store.addEvent({ type: "entry.report", data: { run: run.id, entry: cur.id, outcome: "failed", note, by: "system" }, source: "flowd" }, this.now()));
        }
      }
      // a nested run that ended while flowd was down: its parent still waits on inner
      for (const run of this.store.openRuns()) {
        const child = run.current ? run.entries[run.current]?.child : undefined;
        if (child && TERMINAL.includes(this.store.getRun(child)?.status ?? "done")) await this.nestedEnd(child);
      }
      for (const run of this.store.openRuns()) this.rearm(run);
      this.grantHolds();
      await this.startQueued();
      this.subscribing = true;
      this.syncSubscriptions();
    });
    this.watchReviews();
    this.pruneCallFiles();
    const tickMs = this.o.tickMs ?? 5_000;
    const flushMs = this.o.flushMs ?? 1_000;
    if (tickMs > 0) this.timers.push(setInterval(() => { void this.tickNow(); }, tickMs));
    if (flushMs > 0) this.timers.push(setInterval(() => { void this.flush(); }, flushMs));
    const titleMs = this.o.titleMs ?? 600_000;
    if (this.reports) {
      this.reports.prune();
      this.timers.push(setInterval(() => this.reports?.prune(), 86_400_000));
    }
    if (titleMs > 0) {
      this.timers.push(setInterval(() => { void this.refreshTitles(); }, titleMs));
      this.background(this.refreshTitles()); // runs that got their PR while flowd was down
    }
    if (this.o.watchDefs !== false) {
      this.watcher = fsWatch(this.home, { recursive: true }, () => this.scheduleReload());
      this.watchLinked();
      this.linkedSeen = linkedState(this.home);
    }
  }

  /** Watches what the home's links point to; called on every reload, as links come and go. */
  private watchLinked(): void {
    if (!this.watcher) return;
    const dirs = new Set(linkedDirs(this.home));
    for (const [dir, w] of this.linkWatchers) if (!dirs.has(dir)) { w.close(); this.linkWatchers.delete(dir); }
    for (const dir of dirs) {
      if (this.linkWatchers.has(dir)) continue;
      try {
        this.linkWatchers.set(dir, fsWatch(dir, () => this.scheduleReload()));
      } catch (e) {
        this.log(`watching ${dir}, which definitions link to: ${msg(e)}`);
      }
    }
  }

  async close(): Promise<void> {
    this.closing = true;
    this.stop(); // an asking of the terminals in flight is not waited for
    await this.zmxClosingPass; // a kill in flight is recorded before the store closes
    clearTimeout(this.warmTimer);
    this.translator.close();
    this.cards.close();
    this.askedPool.close();
    for (const w of this.reviewWaits.values()) w.abort(); // the reviews stay open: the next flowd waits for them
    for (const c of this.children) killGroup(c); // a restart fails what was cut off: see init
    for (const t of this.timers) clearInterval(t);
    for (const c of this.crons) c.stop();
    clearTimeout(this.reloadTimer);
    this.watcher?.close();
    for (const w of this.linkWatchers.values()) w.close();
    this.linkWatchers.clear();
    await this.plugins.stopAll();
    await this.flushRun;
    await this.idle();
    this.store.close();
  }

  /** Resolves once every queued event has been processed. */
  async idle(): Promise<void> {
    let seen: Promise<unknown>;
    do {
      seen = this.chain;
      await seen;
      await Promise.all([...this.side]);
    } while (seen !== this.chain || this.side.size > 0);
  }

  private background(p: Promise<unknown>): void {
    const tracked = p.catch((e) => this.log(msg(e))).finally(() => this.side.delete(tracked));
    this.side.add(tracked);
  }

  on(fn: (what: "runs" | "defs") => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  /** Logs a fault that repeats every second or so once, and again only when it changes; null: it is over. */
  private logOnce(what: string, fault: string | null): void {
    if (fault === null) { this.faults.delete(what); return; }
    if (this.faults.get(what) !== fault) this.log(`${what}: ${fault}`);
    this.faults.set(what, fault);
  }

  private changed(what: "runs" | "defs"): void {
    for (const fn of this.listeners) fn(what);
  }

  defCtx(): DefCtx {
    return { steps: this.defs.steps, eventTypes: this.plugins.eventTypes(), actionNames: this.plugins.actionNames() };
  }

  /** Where a process's plugins run: its cwd, ~ expanded. */
  private cwdOf(process: string): string {
    return expandHome(this.defs.processes[process]?.cwd ?? "~");
  }

  private currentEntry(run: RunState) {
    return run.current ? this.defs.processes[run.process]?.entries.find((x) => x.id === run.current) : undefined;
  }

  reloadDefs(): void {
    const before = this.defs;
    this.defs = loadDefs(this.home, this.plugins.eventTypes(), this.plugins.actionNames());
    this.watchLinked();
    if (this.watcher) this.linkedSeen = linkedState(this.home);
    // an edit that does not parse or validate is not taken (a typo, a save halfway): open runs go on with
    // the last good version; new starts are refused with the edit's errors
    for (const [name, p] of Object.entries(before.processes)) if (!this.defs.processes[name] && this.defs.invalid[`process:${name}`]) this.defs.processes[name] = p;
    for (const [id, s] of Object.entries(before.steps)) if (!this.defs.steps[id] && this.defs.invalid[`step:${id}`]) this.defs.steps[id] = s;
    // an edited prompt is translated ahead once the edits settle (the UI editor saves often)
    if (this.loaded && stepBodies(before) !== stepBodies(this.defs)) this.scheduleWarm(this.o.pretranslateDelayMs ?? 60_000);
    // A waiting entry whose wait_for was edited gets its watch armed again from the new definition.
    // Unchanged ones keep theirs: a fresh watch can miss what happened since the last poll (gh.review
    // takes its baseline at start). The first load arms nothing; init does that once events replayed.
    if (this.loaded) {
      for (const run of this.store.openRuns()) {
        if (!run.current || run.entries[run.current]?.status !== "waiting") continue;
        const was = before.processes[run.process]?.entries.find((x) => x.id === run.current)?.waitFor;
        if (JSON.stringify(was) === JSON.stringify(this.currentEntry(run)?.waitFor)) continue;
        this.plugins.unwatch(run.id, run.current);
        this.rearm(run);
      }
    }
    if (this.loaded) void this.enqueue(async () => { this.grantHolds(); await this.startQueued(); }); // a hold gone, max_runs raised
    this.loaded = true;
    for (const c of this.crons) c.stop();
    this.crons = [];
    for (const p of Object.values(this.defs.processes)) {
      for (const t of p.triggers) {
        if (!t.cron) continue;
        this.crons.push(new Cron(t.cron, () => { void this.submit({ type: "run.start", data: { process: p.name, trigger: "cron" }, source: "cron" }); }));
      }
    }
    if (this.subscribing) this.syncSubscriptions();
    this.changed("defs");
  }

  /**
   * Every on: trigger for a plugin event is a standing subscription through the plugin's watch().
   * Identical ones (type, cwd, with) are shared; unchanged ones keep their plugin state (a baseline).
   */
  private syncSubscriptions(): void {
    const wanted = new Map<string, Watch>();
    for (const p of Object.values(this.defs.processes)) {
      // a pause_on switch is a standing subscription too, served like a trigger's
      for (const t of [...p.triggers, ...(p.pauseOn ? [p.pauseOn] : [])]) {
        if (!t.on || !this.plugins.loaded.has(t.on.split(".")[0])) continue; // flow.* and signal.* need no plugin
        const w: Watch = { type: t.on, with: t.with, cwd: expandHome(p.cwd), vars: {}, processes: [p.name] };
        const k = subscriptionKey(w);
        const same = wanted.get(k);
        if (same) same.processes!.push(p.name);
        else wanted.set(k, w);
      }
    }
    for (const k of this.plugins.subscriptionKeys()) if (!wanted.has(k)) this.plugins.unsubscribe(k);
    for (const [k, w] of wanted) {
      const have = this.plugins.subscription(k);
      if (have) have.processes = w.processes; // the same subscription, perhaps asked for by other processes now
      else this.plugins.watch(w);
    }
  }

  /** "<type>: <error>" for each failing trigger subscription this process asked for. */
  triggerErrors(process: string): string[] {
    return this.plugins.status().flatMap((p) => p.watches)
      .filter((w) => w.run === null && w.error && w.processes?.includes(process))
      .map((w) => `${w.type}: ${w.error}`);
  }

  /**
   * A file event for a directory outside the home can come late or not at all (a busy machine, a
   * `git pull` replacing files): each tick compares what the links point to, and reloads on a change.
   */
  private checkLinked(): void {
    if (!this.watcher) return;
    const now = linkedState(this.home);
    if (now === this.linkedSeen) return;
    this.linkedSeen = now;
    this.scheduleReload();
  }

  private scheduleReload(): void {
    clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => this.reloadDefs(), 300);
  }

  /** The terminal a session lives in: its id says which. */
  termOf(session: string): Terminal {
    if (!session.startsWith("zmx:")) return this.agterm;
    if (!this.zmx) throw new Error(`${session} is a zmx session and zmx is not configured in this flowd`);
    return this.zmx;
  }

  /** Sessions bound to open runs. */
  private heldSessions(): Set<string> {
    return new Set(this.store.openRuns().flatMap((r) => Object.values(r.roles)).filter((s): s is string => Boolean(s)));
  }

  /** Every session the terminals know of; flows' zmx sessions too after their run ended (kept for a look). */
  async sessions(): Promise<SessionInfo[]> {
    const zmx = this.zmx ? await this.zmx.tree().catch(() => []) : [];
    return [...await this.agterm.tree(), ...zmx];
  }

  private async sessionTurn(session: string, status: SessionStatus): Promise<Result> {
    this.store.setSessionStatus(session, status, this.now());
    if (status === "active") this.drafts.delete(session);
    // somebody else's key, or the next question: what was checked for the last one says nothing of it
    if (!this.keying.has(session)) this.checks.delete(session);
    for (const r of this.store.openRuns()) {
      if (!Object.values(r.roles).includes(session)) continue;
      if (status === "active") {
        // a turn starts every clock over here, not at the next flush: a short one may be over by then
        for (const [row, h] of [...this.holds]) if (h.run === r.id && r.roles[h.role] === session) this.holds.delete(row);
        if (r.stuck && r.roles[r.stuck.role] === session) {
          await this.apply(r.id, { kind: "stuck" });
          this.changed("runs");
        }
      }
      await this.apply(r.id, { kind: "session", session, status });
      // an agent starting a turn in a run its switch paused (it was spawned just before, or reached by a
      // line typed meanwhile) is stopped like the others
      if (status === "active" && r.status === "paused" && !this.stoppedSessions.has(session)) {
        if (r.pausedBy === "pause_on") this.background(this.stopAgent(r.id, session, this.switchLine(r.id, r.process)));
        else if (r.pausedBy === "off") this.background(this.stopAgent(r.id, session, this.offLine(r.id)));
      }
    }
    if (status !== "active") void this.flush();
    if (status !== "active" && status !== "closed") {
      const held = this.store.runBySession(session); // after the turn's end was applied: does it wait for the person now
      if (held && !this.defs.processes[held.run.process]?.inbox) this.cards.touch(held.run.id, session, this.needsYou(held.run));
    }
    return {};
  }

  /** `flow` run inside a Claude session names it: that is where the card's text is read. */
  heardClaude(session: unknown, claude: unknown): void {
    if (typeof session === "string" && session && typeof claude === "string" && claude && this.store.runBySession(session)) this.cards.heard(session, claude);
  }

  private cardsOfLongTurns(): void {
    for (const run of this.store.openRuns()) {
      if (this.defs.processes[run.process]?.inbox) continue; // the router is about no work of its own
      for (const s of Object.values(run.roles)) {
        if (s && this.store.sessionStatus(s) === "active" && this.store.runBySession(s)?.run.id === run.id) this.cards.working(run.id, s);
      }
    }
  }

  cardState() { return this.cards.state(); }

  /** Turns the cards on or off. */
  setCards(o: { on?: unknown }): ReturnType<CardKeeper["state"]> | { error: string } {
    if (typeof o.on !== "boolean") return { error: "on is true or false" };
    this.store.setSetting("cards", o.on ? "on" : null);
    if (o.on) {
      for (const r of this.store.openRuns()) if (!this.defs.processes[r.process]?.inbox) for (const s of Object.values(r.roles)) if (s && this.store.runBySession(s)?.run.id === r.id) this.cards.touch(r.id, s, true);
    }
    this.changed("runs");
    return this.cards.state();
  }

  /** Refreshes the sessions' statuses from the terminals; returns the events that tell the runs what changed. */
  private async reconcileSessions(): Promise<FlowEvent[]> {
    let live: SessionInfo[] | undefined;
    try {
      live = await this.agterm.tree();
    } catch (e) {
      this.log(`agterm tree: ${msg(e)}`);
    }
    for (const s of live ?? []) {
      // active before the restart and cleared now: the turn ended while flowd was down
      // (agterm resets completed to idle on the user's first key), so it counts as completed
      const was = this.store.sessionStatus(s.id);
      const shown = s.status && s.status !== "idle" ? s.status : undefined; // agterm omits idle
      const now = shown ?? (was === "active" ? "completed" : "idle");
      this.store.setSessionStatus(s.id, now, this.now());
    }
    this.noteAgtermList(live);
    const held = [...this.heldSessions()];
    // zmx shows no turn status: a zmx session keeps the one its hooks last reported
    let zmxLive: SessionInfo[] | undefined;
    if (this.zmx && held.some((s) => s.startsWith("zmx:"))) {
      try {
        zmxLive = await this.zmx.tree();
      } catch (e) {
        this.log(`zmx list: ${msg(e)}`);
      }
    }
    const ids = new Set([...live ?? [], ...zmxLive ?? []].map((s) => s.id));
    const found: FlowEvent[] = [];
    for (const session of held) {
      if (!(session.startsWith("zmx:") ? zmxLive || !this.zmx : live)) continue; // cannot tell
      // a turn that ended while flowd was down must still start its reminder clock
      if (ids.has(session)) found.push({ type: "agterm.status", data: { session, status: this.store.sessionStatus(session) }, source: "flowd" });
      // agterm may still be bringing its sessions back: the ticks decide (noteAgtermList)
      else if (session.startsWith("zmx:")) found.push({ type: "agterm.closed", data: { session }, source: "flowd" });
    }
    return found;
  }

  /**
   * Two agents in one split session share one status row, and agterm announces only its changes: a turn that
   * ends while the other pane works, or anything while the other is blocked, comes with no event. The tree
   * still says which panes work. A status newer than the question stands.
   */
  private catchUpTurn(session: string, pane: { working: boolean; blocked: boolean }, askedAt: number): void {
    if ((this.store.sessionStatusAt(session) ?? -Infinity) >= askedAt) return;
    const known = this.store.sessionStatus(session);
    if (known === "closed" || (known === "blocked" && pane.blocked)) return;
    const status = pane.working ? "active" : known === "active" || known === "blocked" ? "completed" : known;
    if (status && status !== known) void this.submit({ type: "agterm.status", data: { session, status }, source: "flowd" });
  }

  /**
   * What agterm's list of sessions, or none, says of those open runs hold; returns the ones to take for closed:
   * missing from every list for GONE_MS. A restarting agterm answers nothing at first, then a list that is not
   * complete yet, so one list without a session proves nothing, and no list starts the minute again.
   */
  private noteAgtermList(list: SessionInfo[] | undefined): string[] {
    if (!list) { this.missingSince.clear(); return []; }
    const live = new Set(list.map((s) => s.id));
    const missing = [...this.heldSessions()].filter((s) => !s.startsWith("zmx:") && !live.has(s));
    for (const s of [...this.missingSince.keys()]) if (!missing.includes(s)) this.missingSince.delete(s);
    for (const s of missing) if (!this.missingSince.has(s)) this.missingSince.set(s, this.now());
    return missing.filter((s) => this.now() - this.missingSince.get(s)! >= GONE_MS);
  }

  /**
   * Sessions whose close nobody announced: a zmx session (missing from `zmx list`), a split pane (agterm
   * reports a closed split as hidden; gone from the tree once its pane is destroyed), any agterm session
   * closed while flowd or agterm was down.
   */
  private async checkUnannounced(): Promise<void> {
    const held = [...this.heldSessions()];
    for (const [term, ids] of [[this.zmx, held.filter((s) => s.startsWith("zmx:"))], [this.agterm, held.filter((s) => !s.startsWith("zmx:"))]] as const) {
      if (!term || !ids.length) continue;
      const list = term === this.agterm ? "session list" : "zmx session list";
      // a list is only as new as its question: a session bound after it was asked is not missing from it
      const asked = this.store.lastEventId();
      const askedAt = this.now();
      let tree: SessionInfo[];
      try {
        tree = await term.tree();
      } catch (e) {
        if (term === this.agterm) this.noteAgtermList(undefined);
        this.logOnce(list, msg(e));
        continue;
      }
      if (this.closing) return; // a late answer after close(): the store may be gone
      this.logOnce(list, null);
      const live = new Set(tree.map((s) => s.id));
      const holding = this.heldSessions();
      for (const s of tree) if (s.split && holding.has(s.id)) this.catchUpTurn(s.id, s.split, askedAt);
      const rebound = (session: string) => this.store.openRuns()
        .some((r) => Object.values(r.roles).includes(session) && (this.store.lastBindIn(r.id, session)?.id ?? 0) > asked);
      const gone = term === this.agterm ? this.noteAgtermList(tree) : ids;
      for (const session of gone) {
        if (!live.has(session) && holding.has(session) && !rebound(session) && this.store.sessionStatus(session) !== "closed") {
          void this.submit({ type: "agterm.closed", data: { session }, source: "flowd" });
        }
      }
    }
  }

  /** A failed wait about to be retried, with the run's vars and `with` as they are now; null when it no longer waits there. */
  private waitNow(w: Watch): Watch | null {
    const run = w.run ? this.store.getRun(w.run) : null;
    const cur = run && w.entry ? this.defs.processes[run.process]?.entries.find((x) => x.id === w.entry) : undefined;
    if (!run || !cur?.waitFor || cur.waitFor.on !== w.type || run.entries[cur.id]?.status !== "waiting") return null;
    return { ...w, with: renderWith(cur.waitFor.with, run), cwd: this.cwdOf(run.process), vars: run.vars };
  }

  private rearm(run: RunState): void {
    const cur = run.current ? this.defs.processes[run.process]?.entries.find((x) => x.id === run.current) : undefined;
    if (!cur?.waitFor || run.entries[cur.id]?.status !== "waiting" || run.entries[cur.id]?.queued) return;
    let w: Dict;
    try {
      w = renderWith(cur.waitFor.with, run);
    } catch (e) {
      void this.submit({ type: "run.halt", run: run.id, data: { reason: `${cur.id}: ${msg(e)}` }, source: "flowd" });
      return;
    }
    const woke = run.entries[cur.id]?.woke;
    const previous = woke?.type === cur.waitFor.on ? woke : undefined;
    this.plugins.watch({ run: run.id, entry: cur.id, type: cur.waitFor.on, with: w, cwd: this.cwdOf(run.process), vars: run.vars, ...(previous ? { previous } : {}) });
  }

  submit(e: FlowEvent): Promise<Result> {
    const id = this.store.addEvent({ ...e, data: e.data ?? {} }, this.now());
    return this.enqueue(() => this.process(id));
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async process(id: number): Promise<Result> {
    const e = this.store.event(id);
    if (!e || e.processed) return {};
    // kept as it is, unprocessed, and acted on when flows is on again
    if (this.off !== null && this.keptWhileOff(e)) return {};
    let result: Result;
    this.processingEvent = id;
    try {
      result = await this.handle(e);
    } catch (err) {
      this.log(`event ${id} ${e.type}: ${msg(err)}`);
      result = { error: msg(err) };
    } finally {
      this.processingEvent = undefined;
    }
    // not flowd's own: a stop reads that one to close a window that opened too late
    if (result.error && e.type === "role.bind" && e.data.by !== "spawn") this.store.markRefused(id);
    this.store.markProcessed(id);
    this.changed("runs");
    return result;
  }

  /**
   * While off nothing moves on its own: plugin events, signals, flowd's own `flow.*` events, a report or a wait
   * from an agent or a command, a nested run's end. What the person does from the UI or `--human` goes through,
   * and so does the bookkeeping (session statuses, bindings), and a start, which `startRun` queues or skips.
   */
  private keptWhileOff(e: StoredEvent): boolean {
    if (e.type === "entry.report") return (e.data as Dict).by !== "human";
    if (e.type === "entry.wait" || e.type === "run.nested-end") return true;
    return !/^(run|entry|role|agterm|claude)\./.test(e.type);
  }

  /** When flows was switched off, or null while it is on. */
  offSince(): number | null {
    return this.off;
  }

  /**
   * Switches flows off: every running run pauses as the switch's (`pausedBy: "off"`), an agent mid-turn gets Esc
   * and a line to stop; from now on nothing new starts and events wait (see keptWhileOff).
   */
  turnOff(): Promise<Result> {
    return this.enqueue(async () => {
      if (this.off === null) {
        this.off = this.now();
        this.store.setSetting("off", String(this.off));
        this.log("flows is off: nothing new starts, running runs pause");
      }
      // runs it paused before (a repeated off) are gone over too: one of their agents may still work
      for (const run of this.store.openRuns().filter((r) => r.status === "running" || r.pausedBy === "off")) {
        if (run.status === "running" && (await this.apply(run.id, { kind: "pause", by: "off" })).error) continue;
        for (const session of new Set(Object.values(run.roles).filter((s): s is string => Boolean(s)))) {
          const status = this.store.sessionStatus(session);
          if (status === "active" || status === "blocked") await this.stopAgent(run.id, session, this.offLine(run.id));
        }
      }
      this.changed("runs");
      return {};
    });
  }

  private offLine(run: string): string {
    return `▶ flow: ${run} is paused: flows is off. Stop now: put back anything you changed in the person's setup, then end your turn. flowd tells you when to go on.`;
  }

  /**
   * Switches flows on: the runs the switch paused go on, the events kept meanwhile are acted on in order, an
   * agent whose step is still open is told to carry on, the queue moves. A schedule missed meanwhile stays missed.
   */
  turnOn(): Promise<Result> {
    return this.enqueue(async () => {
      if (this.off === null) return {};
      this.off = null;
      this.store.setSetting("off", null);
      this.log("flows is on");
      const resumed: string[] = [];
      for (const run of this.store.openRuns().filter((r) => r.status === "paused" && r.pausedBy === "off")) {
        for (const s of Object.values(run.roles)) if (s) this.stoppedSessions.delete(s);
        if (!(await this.apply(run.id, { kind: "resume" })).error) resumed.push(run.id);
      }
      for (const e of this.store.unprocessed()) await this.process(e.id);
      for (const id of resumed) {
        const run = this.store.getRun(id);
        const cur = run ? this.currentEntry(run) : undefined;
        if (run?.status === "running" && cur?.kind === "agent" && cur.role && run.roles[cur.role] && run.entries[cur.id]?.status === "active") {
          this.store.enqueue(id, cur.role, `▶ flow: ${id} goes on: flows is on again. Carry on with step ${cur.id} from where you stopped (\`flow show\` has the instructions).`, null, this.now());
        }
      }
      await this.startQueued();
      this.changed("runs");
      void this.flush();
      return {};
    });
  }

  private async handle(e: StoredEvent): Promise<Result> {
    const d = e.data as Record<string, unknown>;
    const run = e.run ?? "";
    const entry = e.entry ?? "";
    switch (e.type) {
      case "run.start":
        if (setsAutopilot(d.vars)) return { error: NOT_A_VAR };
        return this.startRun(String(d.process ?? ""), stringVars(d.bind), str(d.trigger), undefined, stringVars(d.vars), { inner: strings(d.inner) });
      case "run.nested-end":
        return this.nestedEnd(run);
      case "run.nest": {
        // an inner entry's start-child: the next process of the chain, on the agent the entry lends
        // from --inner (entry named; a refusal fails the inner) or from the UI (the current entry;
        // a refusal is the answer, the person picks again)
        const ui = d.ui === true;
        const parent = this.store.getRun(run);
        const cur = parent && this.currentEntry(parent);
        const at = ui ? cur?.id : entry;
        if (!parent || !cur || cur.id !== at || cur.kind !== "inner" || parent.entries[cur.id].child || parent.entries[cur.id].status !== "waiting") {
          return ui ? { error: `${run} is not waiting for a nested process` } : {};
        }
        const p = this.defs.processes[String(d.process)];
        const role = p && (p.roles[cur.role!] ? cur.role! : Object.keys(p.roles).length === 1 ? Object.keys(p.roles)[0] : undefined);
        const res = !p ? { error: `no valid process ${String(d.process)}` }
          : !role ? { error: `${p.name} has roles ${Object.keys(p.roles).join(", ")}; none is ${cur.role}` }
          : !parent.roles[cur.role!] ? { error: `${cur.role} has no session to lend ${p.name}` }
          : await this.startRun(p.name, { [role]: parent.roles[cur.role!]! }, undefined, undefined, {}, { inner: strings(d.chain), parent: { run, entry: cur.id } });
        if (res.error && !ui) return this.apply(run, { kind: "report", entry: cur.id, outcome: "failed", note: res.error, by: "system" });
        return res;
      }
      case "agterm.status":
      case "agterm.closed": {
        const session = String(d.session ?? "");
        if (!session) return { error: "no session" };
        if (e.type === "agterm.closed") {
          // a closed session takes its split pane with it
          if (!session.endsWith(":right") && this.heldSessions().has(`${session}:right`)) await this.sessionTurn(`${session}:right`, "closed");
          return this.sessionTurn(session, "closed");
        }
        // a status belongs to the pane that set it; the scratch pane runs no agent of flows
        if (d.pane === "scratch") return {};
        const pane = d.pane === "right" && !session.endsWith(":right") ? `${session}:right` : session;
        return this.sessionTurn(pane, (AGTERM_STATUSES.has(String(d.status)) ? d.status : "idle") as SessionStatus);
      }
      case "claude.status": {
        // Claude Code's own hooks: the turn signal for zmx sessions, which have no agterm to report it
        const session = String(d.session ?? "");
        // a done run's agent waiting to be closed is followed too: its final line goes out on its turn's end
        if (!session.startsWith("zmx:") || !(this.store.runBySession(session) || this.store.zmxClose(session)?.state === "pending")) return {};
        // Only the agent's own Claude moves the turn, not a `claude -p` it runs: the id it reported
        // first is kept (in the store, so a restart keeps it too). A compaction gives the agent a
        // new id mid-turn; /clear and a resume do at its prompt — mid-turn they are a nested claude.
        const claude = str(d.claude);
        const known = this.store.sessionClaude(session);
        const current = this.store.sessionStatus(session);
        if (d.event === "start") {
          const moves = d.source === "compact" || ((d.source === "clear" || d.source === "resume") && current !== "active");
          if (claude && (!known || moves)) this.store.setSessionClaude(session, claude, this.now());
          return {};
        }
        if (claude && known && claude !== known) return {};
        if (claude && !known) this.store.setSessionClaude(session, claude, this.now());
        // idle_prompt: Claude has sat at its prompt for a minute. It heals a turn whose Stop was
        // missed (flowd down, an Esc); otherwise it says nothing new.
        if (d.event === "idle") return current === "active" ? this.sessionTurn(session, "completed") : {};
        const status = ({ active: "active", completed: "completed", blocked: "blocked" } as Record<string, SessionStatus>)[String(d.event)];
        return status ? this.sessionTurn(session, status) : { error: `unknown Claude event ${String(d.event)}` };
      }
      case "claude.compacted": {
        const session = String(d.session ?? "");
        for (const r of this.store.openRuns()) {
          if (Object.values(r.roles).includes(session)) await this.apply(r.id, { kind: "compacted", session });
        }
        return {};
      }
      case "entry.report": {
        const outcome = d.outcome === "done" || d.outcome === "failed" ? (d.outcome as "done" | "failed") : null;
        if (!outcome) return { error: "outcome must be done or failed" };
        const by = (d.by === "human" || d.by === "system" ? d.by : "agent") as "agent" | "human" | "system";
        // the person's report skips the agent's guards (the step reached it, it is its own): it must say
        // which step it closes, or from an agent's session it would close a step the agent never saw
        if (by === "human" && !(str(d.run) && str(d.entry))) {
          return { error: `flow ${outcome} --human closes a step as the person: name it with --run and --step (flow ls shows them); to report your own step, leave out --human` };
        }
        const t = this.resolveTarget(d);
        if ("error" in t) return t;
        if (by === "agent") {
          const foreign = this.foreignAgent(d, t);
          if (foreign) return { error: foreign };
        }
        const pin = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : undefined);
        return this.apply(t.run, { kind: "report", entry: t.entry, outcome, note: str(d.note), evidence: str(d.evidence), by, iteration: pin(d.iteration), attempt: pin(d.attempt) });
      }
      case "entry.wait": {
        const t = this.resolveTarget(d);
        if ("error" in t) return t;
        const foreign = d.human === true ? undefined : this.foreignAgent(d, t);
        if (foreign) return { error: foreign };
        const run = this.store.getRun(t.run);
        const alone = run && d.human === true ? this.nobodyToAsk(run) : undefined;
        if (alone) return { error: alone };
        const role = run ? this.currentEntry(run)?.role : undefined;
        const bound = run && role ? run.roles[role] : null;
        // Mid-turn (active, or blocked on a prompt) the wait parks on that turn's end, whoever sent it;
        // an agent already idle has no turn end coming, so the wait parks at once. Unknown status:
        // a call from the agent's own session is mid-turn by definition.
        const st = bound ? this.store.sessionStatus(bound) : null;
        const sessionActive = st === "active" || st === "blocked" || (st === null && Boolean(bound) && d.session === bound);
        return this.apply(t.run, { kind: "wait", entry: t.entry, note: String(d.note ?? ""), human: d.human === true, sessionActive, ...(d.say ? { say: d.say as WaitContent } : {}) });
      }
      case "entry.delivered":
        return this.apply(run, { kind: "delivered", entry });
      case "entry.skip": {
        // flow skip names a run or comes from its session: the step is that run's current one
        const target = run ? this.store.getRun(run) : str(d.session) ? this.store.runBySession(String(d.session))?.run : undefined;
        if (!entry && !run && !str(d.session)) return { error: "no session: run this inside a flow session, or pass a run" };
        if (!target) return { error: run ? `no run ${run}` : "no open run is bound to this session" };
        return this.apply(target.id, { kind: "skip", entry: entry || (target.current ?? ""), note: String(d.note ?? "") });
      }
      case "entry.goto":
        return this.apply(run, { kind: "goto", entry });
      case "run.reopen":
        return this.reopen(run, String(d.entry ?? ""), str(d.note));
      case "entry.retry":
        return this.apply(run, { kind: "retry", entry });
      case "run.pause":
        return this.apply(run, { kind: "pause" });
      case "run.resume": {
        const r = await this.apply(run, { kind: "resume" });
        void this.flush();
        return r;
      }
      case "run.stop":
        return this.stopRun(run);
      case "run.set":
        if (setsAutopilot(d.vars)) return { error: NOT_A_VAR };
        return this.apply(run, { kind: "set", vars: stringVars(d.vars) });
      case "run.ping":
        return this.apply(run, { kind: "ping" });
      case "role.bind": {
        const session = str(d.session) ?? null;
        const by = d.by === "spawn" ? "spawn" : "human";
        if (session && by === "human") {
          const role = String(d.role ?? "");
          const target = this.store.getRun(run);
          const other = target ? Object.keys(target.roles).find((k) => k !== role && target.roles[k] === session) : undefined;
          if (other) return { error: `session ${session} is already ${other} of ${run}: one session plays one role of a run; bind ${role} to another session or leave it for flowd to spawn` };
          const taken = this.store.runBySession(session);
          if (taken && taken.run.id !== run) return { error: `session ${session} is already bound to ${taken.run.id}` };
        }
        const bound = await this.apply(run, { kind: "bind", role: String(d.role ?? ""), session, by });
        // its terminal was still opening when the run was stopped
        if (bound.error && session && by === "spawn" && this.store.getRun(run)?.status === "stopped") {
          this.background(Promise.race([this.closeStopped(run, new Set([run]), [...new Set([...Object.values(this.store.getRun(run)!.roles).filter((s): s is string => Boolean(s)), session])], new Set()), this.stopping]));
        }
        if (session && !bound.error) this.store.dropZmxClose(session); // bound again: not the ended run's to close
        return bound;
      }
      case "role.respawn": {
        // the agent being replaced goes: left open, it works on beside the new one and cannot report
        const old = this.store.getRun(run)?.roles[String(d.role ?? "")];
        const res = await this.apply(run, { kind: "respawn", role: String(d.role ?? "") });
        if (!res.error && old && !old.includes(":")) this.background(Promise.resolve(this.termOf(old).close?.(old)).catch((e) => this.log(`${run}: closing the replaced agent's ${old}: ${msg(e)}`)));
        return res;
      }
      case "role.sleep": {
        // checked again here, in the event chain: the run may have woken since the tick looked
        const r = this.store.getRun(run);
        const role = String(d.role ?? ""), session = String(d.session ?? "");
        const status = this.store.sessionStatus(session);
        if (!r || !this.parked(r) || this.waitsForPerson(r, role) || (status !== "completed" && status !== "idle") || this.store.pendingOutbox().some((x) => x.run_id === run && x.role === role)) {
          return { error: `${run} ${role} is busy again` };
        }
        const agent = d.agent === "codex" ? "codex" : "claude";
        return this.apply(run, { kind: "sleep", role, session, asleep: { agent, conversation: String(d.conversation ?? ""), cwd: String(d.cwd ?? ""), since: this.now() } });
      }
      case "role.failed":
      case "run.halt":
        return this.apply(run, { kind: "halt", reason: String(d.reason ?? "role failed") });
      case "run.prompt": // one stored by an earlier flowd and not acted on yet
        return {};
      case "entry.start-blocked":
        return this.apply(run, { kind: "start-blocked", entry, reason: String(d.reason ?? "") });
    }
    return this.route(e);
  }

  private async route(e: StoredEvent): Promise<Result> {
    const ev: FlowEvent = { id: e.id, type: e.type, outcome: e.outcome, data: e.data, run: e.run, entry: e.entry, source: e.source };
    if (e.run) return this.apply(e.run, { kind: "event", event: ev });
    if (e.subscription) {
      // From a trigger subscription: it starts only the processes whose trigger it serves (same type,
      // cwd and with, and a matching where), and wakes no wait, since waits have their own watches.
      for (const name of this.plugins.subscription(e.subscription)?.processes ?? []) {
        const p = this.defs.processes[name];
        const po = p?.pauseOn;
        if (po && po.on === e.type && subscriptionKey({ type: po.on, cwd: expandHome(p!.cwd), with: po.with }) === e.subscription) {
          if (matches(po.where, e.data)) await this.pauseProcess(name);
          else await this.resumeProcess(name);
        }
        for (const t of p?.triggers ?? []) {
          if (t.on !== e.type || !matches(t.where, e.data)) continue;
          if (subscriptionKey({ type: t.on, cwd: expandHome(p!.cwd), with: t.with }) !== e.subscription) continue;
          await this.startRun(name, {}, e.type, ev);
        }
      }
      return {};
    }
    for (const run of this.store.openRuns()) {
      const cur = run.current ? this.defs.processes[run.process]?.entries.find((x) => x.id === run.current) : undefined;
      if (cur?.waitFor?.on === e.type && run.entries[cur.id]?.status === "waiting" && matches(cur.waitFor.where, e.data)) {
        await this.apply(run.id, { kind: "event", event: ev });
      }
    }
    for (const p of Object.values(this.defs.processes)) {
      for (const t of p.triggers) {
        if (t.on === e.type && matches(t.where, e.data)) await this.startRun(p.name, {}, e.type, ev);
      }
    }
    return {};
  }

  /**
   * An agent naming a step with --run/--step from a session that is not the step's: another agent
   * working on the same thing. Its report would race the agent flowd gives the next steps to, and
   * both would do them (a review request posted twice).
   */
  private foreignAgent(d: Dict, t: { run: string; entry: string }): string | undefined {
    const session = str(d.session);
    if (!session || !str(d.run)) return undefined;
    const run = this.store.getRun(t.run);
    const role = run ? this.defs.processes[run.process]?.entries.find((x) => x.id === t.entry)?.role : undefined;
    const own = run && role && role !== "human" ? run.roles[role] : null;
    if (!own || own === session) return undefined;
    return `step ${t.entry} of ${t.run} is its ${role} agent's (session ${own}), and flowd gives that agent the steps that follow: do not do them from this session. To close it as the person, add --human`;
  }

  resolveTarget(d: Dict): { run: string; entry: string } | { error: string } {
    if (typeof d.run === "string" && d.run && typeof d.entry === "string" && d.entry) return { run: d.run, entry: d.entry };
    const session = typeof d.session === "string" ? d.session : "";
    if (!session) return { error: "no session: run this inside a flow session, or pass --run and --step" };
    const hit = this.store.runBySession(session);
    if (!hit) return { error: "no open run is bound to this session" };
    if (hit.run.status === "queued") {
      return { error: `${hit.run.id} is queued (${ordinal(this.queueOf(hit.run).position)} in line); its first step comes when a run of ${hit.run.process} ends` };
    }
    const cur = hit.run.current ? this.defs.processes[hit.run.process]?.entries.find((x) => x.id === hit.run.current) : undefined;
    if (!cur || cur.role !== hit.role) {
      return { error: `no active step for this session (${hit.run.id} is at ${hit.run.current ?? "nothing"}${cur?.role ? `, role ${cur.role}` : ""})` };
    }
    return { run: hit.run.id, entry: cur.id };
  }

  private async startRun(name: string, bind: Record<string, string>, trigger?: string, ev?: FlowEvent, vars: Record<string, string> = {},
    opts: { inner?: string[]; parent?: { run: string; entry: string } } = {}): Promise<Result> {
    const p = this.defs.processes[name];
    const why = this.defs.invalid[`process:${name}`];
    // an invalid edit's last good version serves the runs it has, not new ones
    if (!p || why) return { error: `no valid process ${name}${why ? `: ${why.join("; ")}` : ""}` };
    // one session plays one role of a run: flow finds a session's step by its role, so a second role there
    // could never be reported. Checked first, before a start becomes the choice for a parent's inner.
    const roleOf = new Map<string, string>();
    for (const [role, session] of Object.entries(bind)) {
      const other = roleOf.get(session);
      if (other) return { error: `session ${session} is given to two roles of ${name}, ${other} and ${role}: one session plays one role of a run; bind the other role to another session or leave it for flowd to spawn` };
      roleOf.set(session, role);
    }
    const chainError = this.chainError(name, opts.inner ?? []);
    if (chainError) return { error: chainError };
    let parent = opts.parent;
    for (const [role, session] of Object.entries(bind)) {
      if (!p.roles[role]) return { error: `${name} has no role ${role}` };
      const taken = this.store.runBySession(session);
      if (!taken || taken.run.id === parent?.run) continue;
      const at = this.lendingEntry(taken.run, session);
      if (!at && !parent && this.innerAhead(taken.run, taken.role)) {
        // the inner is still ahead: this start is its choice, as --inner at that run's start would have been
        const host = taken.run;
        if (host.inner?.length) return { error: `${host.id} already runs ${host.inner[0]} inside when it reaches inner; stop ${host.id} to choose again` };
        if (Object.keys(vars).length) return { error: `${name} cannot keep --var until ${host.id} reaches inner: start it then, or without --var` };
        const chain = [name, ...(opts.inner ?? [])];
        const why = this.chainError(host.process, chain);
        if (why) return { error: why };
        host.inner = chain;
        this.store.saveRun(host, this.now());
        this.changed("runs");
        return { run: host.id, nests: { process: name, in: host.id } };
      }
      if (!at || parent) {
        const nests = this.defs.processes[taken.run.process]?.entries.some((e) => e.kind === "inner");
        return { error: nests && !parent
          ? `${taken.role} is busy with ${taken.run.id} at step ${taken.run.current ?? "none"}; a nested process can start when it reaches inner`
          : `session ${session} is already bound to ${taken.run.id}` };
      }
      parent = { run: taken.run.id, entry: at };
    }
    const parentRun = parent ? this.store.getRun(parent.run) : null;
    if (parent && parentRun) {
      const lent = Object.keys(bind).filter((r) => Object.values(parentRun.roles).includes(bind[r]));
      const clears = p.entries.find((e) => e.do === "clear" && lent.includes(e.role ?? ""));
      if (clears) return { error: `${name} clears ${clears.role}'s context, which ${parent.run} still needs; use compact` };
      vars = { ...parentRun.vars, ...vars };
    }
    const runs = this.store.openRuns().filter((r) => r.process === name);
    const cap = this.capacity(p, runs);
    const { open, max } = cap;
    // a process its pause_on switch paused, or flows switched off, takes starts into its queue
    const full = cap.full || this.pausedProcesses.has(name) || this.off !== null;
    // a schedule fires again; a start by hand or by an event is work that must not be lost. A start
    // that flow.trigger.skipped itself caused is refused without another one: that would feed itself
    if (full && (trigger === "cron" || trigger === "flow.trigger.skipped")) {
      if (trigger === "cron") void this.submit({ type: "flow.trigger.skipped", data: { process: name, trigger }, source: "flow" });
      if (this.off !== null) return { error: `flows is off: ${name} does not start (a schedule missed now is not run later)` };
      return { error: `${name} already has ${open} ${p.maxWorking === undefined ? "open" : "working"} run(s) (${p.maxWorking === undefined ? "max_runs" : "max_working"} ${max})` };
    }
    const n = this.store.nextRunNumber(name);
    const run = newRun(`${name}#${n}`, p, bind);
    if (opts.inner?.length) run.inner = opts.inner;
    if (parent) {
      run.parent = { ...parent, vars: { ...vars } };
      // attached before it starts, so a run that ends at once still finds its parent waiting
      const attached = await this.apply(parent.run, { kind: "child", entry: parent.entry, child: run.id });
      if (attached.error) return attached;
    }
    const event = ev ? { type: ev.type, outcome: ev.outcome, data: ev.data, source: ev.source } : undefined;
    if (full) {
      const position = runs.filter((r) => r.status === "queued").length + 1;
      Object.assign(run, { status: "queued", vars: { ...vars }, queuedEvent: event, queuePos: position });
      this.store.createRun(run, n, this.now());
      this.changed("runs");
      return { run: run.id, queued: { position, open, max } };
    }
    this.store.createRun(run, n, this.now());
    return this.apply(run.id, { kind: "start", vars, event });
  }

  /** A nested run ended: its parent's inner closes with it, done with the vars it set, else failed. */
  private async nestedEnd(childId: string): Promise<Result> {
    const child = this.store.getRun(childId);
    const link = child?.parent;
    const parent = link && this.store.getRun(link.run);
    if (!child || !link || !parent || parent.current !== link.entry || parent.entries[link.entry]?.child !== childId) return {};
    if (child.status !== "done") {
      return this.apply(parent.id, { kind: "report", entry: link.entry, outcome: "failed", note: `${childId} ${child.status}${child.reason ? `: ${child.reason}` : ""}`, by: "system" });
    }
    const set = Object.fromEntries(Object.entries(child.vars).filter(([k, v]) => link.vars[k] !== v));
    if (Object.keys(set).length) await this.apply(parent.id, { kind: "set", vars: set });
    return this.apply(parent.id, { kind: "report", entry: link.entry, outcome: "done", note: `${childId} done`, by: "system" });
  }

  /** Why `--inner` cannot be placed: each process but the last needs an inner entry for the next. */
  private chainError(name: string, chain: string[]): string | undefined {
    let host = name;
    for (const [i, next] of chain.entries()) {
      if (!this.defs.processes[host]?.entries.some((e) => e.kind === "inner")) return `${host} has no inner step, so ${next} has nowhere to go`;
      if (next === "none") return i === chain.length - 1 ? undefined : "none must be the last of --inner";
      const p = this.defs.processes[next];
      const why = this.defs.invalid[`process:${next}`];
      if (!p || why) return `no valid process ${next}${why ? `: ${why.join("; ")}` : ""}`;
      if (p.repeat) return `${next} repeats (repeat: true), so it never ends and cannot run nested`;
      host = next;
    }
    return undefined;
  }

  /** Whether the run has an inner entry for this role still to come in this iteration. */
  private innerAhead(run: RunState, role: string): boolean {
    return (this.defs.processes[run.process]?.entries ?? []).some((e) =>
      e.kind === "inner" && e.role === role && (run.entries[e.id]?.status ?? "pending") === "pending");
  }

  /** The inner entry a run lends this session's agent on: current, waiting, nobody nested yet. */
  private lendingEntry(run: RunState, session: string): string | undefined {
    const cur = this.currentEntry(run);
    const s = cur && run.entries[cur.id];
    if (run.status !== "running" || cur?.kind !== "inner" || s?.status !== "waiting" || s.child || run.roles[cur.role!] !== session) return undefined;
    return cur.id;
  }

  private async apply(runId: string, input: Input): Promise<Result> {
    const run = this.store.getRun(runId);
    if (!run) return { error: `no run ${runId}` };
    const res = step(run, input, this.ctxFor(run));
    if (res.error) return { error: res.error, run: runId };
    this.commit(res);
    this.grantHolds();
    await this.startQueued();
    if (res.run.vars.pr && res.run.vars.pr !== run.vars.pr) this.background(this.refreshTitle(runId));
    return { run: runId };
  }

  /** The run a nested run works for, all the way up: the stack talks in its conversation. */
  private rootOf(run: RunState): RunState {
    let r = run;
    for (let up = r.parent && this.store.getRun(r.parent.run); up; up = r.parent && this.store.getRun(r.parent.run)) r = up;
    return r;
  }

  /** The root run's conversation in the active messenger, opened once: callers at the same time share it. */
  private chatFor(root: RunState, a: ActiveChat): Promise<string> {
    const had = this.store.chatOf(root.id);
    if (had?.adapter === a.name) return Promise.resolve(had.address);
    let p = this.opening.get(root.id);
    if (!p) {
      p = (async () => {
        const address = await a.chat.open({ id: root.id, process: root.process, title: root.vars.title, name: this.nameOf(root) }, a.ctx);
        this.store.setChat(root.id, a.name, address);
        return address;
      })().finally(() => this.opening.delete(root.id));
      this.opening.set(root.id, p);
    }
    return p;
  }

  /**
   * The person wrote in a run's conversation: the agent of the step the stack is on gets it, through
   * the outbox, so it is typed once the agent's turn has ended and nobody types in the terminal.
   */
  private async incoming(adapter: string, m: ChatMessage): Promise<void> {
    const root = this.store.runByChat(adapter, m.address);
    if (!root) { this.log(`[${adapter}] a message in a conversation no run has (${m.address})`); return; }
    const reply = (text: string) => {
      const a = this.plugins.chat();
      if (!a || "error" in a || a.name !== adapter) return;
      this.background(Promise.resolve(a.chat.post(m.address, { text }, a.ctx)).catch((e) => this.plugins.fault(adapter, e)));
    };
    const why = await this.toAgent(root, m.text, m.from, (id) => `${m.from} wrote in the run's ${adapter} conversation (${id}):`,
      `${m.from} reads ${adapter}, not this terminal: when you answer, answer with \`flow say "…"\`. A go-ahead needs no answer — just carry on.`);
    if (why) reply(why);
    else this.personSaid(root.id, m.text);
  }

  /** `POST /api/runs/:id/message`: what the person wrote on the run's page goes to its agent like a messenger's message. */
  message(id: string, text: string): Promise<{ run: string } | { error: string }> {
    return this.enqueue(async () => {
      const run = this.store.getRun(id);
      if (!run) return { error: `no run ${id}` };
      const why = await this.toAgent(this.rootOf(run), text, "the person", (top) => `The person wrote on the run's page in flows (${top}):`,
        "Answer here as usual. A go-ahead needs no answer — just carry on.");
      if (!why) this.personSaid(this.rootOf(run).id, text);
      return why ? { error: why } : { run: id };
    });
  }

  /** Kept word for word: the line the agent gets has flowd's words around it. What came through the router is in the inbox. */
  private personSaid(root: string, text: string): void {
    this.store.markProcessed(this.store.addEvent({ type: "person.said", run: root, data: { text }, source: "flowd" }, this.now()));
  }

  /** A finished run and the ending a page showed for it; refused when it went back to work or ended again since. */
  private atEnding(id: string, ending: number): { run: RunState } | Refused {
    const run = this.store.getRun(id);
    if (!run) return { error: `no run ${id}` };
    if (run.parent || !this.defs.processes[run.process]?.remark) return { error: `${id} is not accepted or sent back: that needs a process with \`remark:\` (docs/processes.md) and a run that is not nested` };
    if (run.status !== "done" || this.store.ending(id)?.id !== ending) return { error: `${id} has moved on since this page was drawn: look at it again`, code: "moved" };
    return { run };
  }

  /** Whether the run is a task the person wrote for, which is what autopilot is offered on: not nested, its process takes remarks. */
  private isTask(run: RunState): boolean {
    return !run.parent && Boolean(this.defs.processes[run.process]?.remark);
  }

  /** The person said this task needs nothing from them; a nested run follows the task it works for. */
  private onAutopilot(run: RunState): boolean {
    const root = this.rootOf(run);
    return root.vars.autopilot === "yes" && this.isTask(root);
  }

  /** What an agent hears instead of an answer when it asks the person on autopilot. */
  private nobodyToAsk(run: RunState): string | undefined {
    if (!this.onAutopilot(run)) return undefined;
    return `${this.rootOf(run).id} is on autopilot: the person is not asked. ${ALONE}`;
  }

  /** `POST /api/runs/:id/autopilot`. */
  setAutopilot(id: string, on: boolean): Promise<{ run: string } | { error: string }> {
    return this.enqueue(async () => {
      const why = await this.switchAutopilot(id, on);
      this.changed("runs");
      return why ? { error: why } : { run: id };
    });
  }

  /** Turned on while an agent of the task waits for the person: what it asked is withdrawn and it is told to go on. Returns why it could not. */
  private async switchAutopilot(id: string, on: boolean): Promise<string | undefined> {
    const run = this.store.getRun(id);
    if (!run) return `no run ${id}`;
    if (!this.isTask(run) || TERMINAL.includes(run.status)) return `${id} has no autopilot: that is for an open run of a process with \`remark:\` (docs/concepts.md#autopilot) that is not nested`;
    if (this.onAutopilot(run) === on) return undefined;
    const r = await this.apply(id, { kind: "set", vars: { autopilot: on ? "yes" : "" } });
    if (r.error) return r.error;
    this.log(`${id}: autopilot ${on ? "on" : "off"}`);
    if (!on) return undefined;
    let top = this.store.getRun(id)!;
    for (let c = this.childOf(top); c; c = this.childOf(top)) top = c;
    const cur = this.currentEntry(top);
    const wait = cur ? top.entries[cur.id]?.wait : undefined;
    if (!cur?.role || !wait?.human) return undefined;
    for (const rv of this.store.openReviews().filter((x) => x.run === top.id && x.entry === cur.id && x.iteration === top.iteration)) {
      this.store.endReview(rv.id, this.now()); // first: its end is not news for the agent
      this.background(Promise.resolve(this.agterm.cancelReview?.(rv.id)).catch((e) => this.log(`${top.id}: cancelling review ${rv.id}: ${msg(e)}`)));
    }
    this.background(this.closeQuestions());
    // no longer the person's wait: the line below starts the agent's next turn, which uses it up
    await this.apply(top.id, { kind: "wait", entry: cur.id, note: "autopilot is on: it goes on by itself", human: false, sessionActive: !wait.parked });
    this.store.enqueue(top.id, cur.role, `▶ flow: the person turned autopilot on for ${id}: what you asked ("${wait.note}") gets no answer. ${ALONE}`, null, this.now(), true);
    void this.flush();
    return undefined;
  }

  /** `POST /api/runs/:id/accept`: the person has looked at what a finished run did, or takes that back. */
  accept(id: string, on: boolean, ending: number): Promise<{ run: string } | Refused> {
    return this.enqueue(async () => {
      const at = this.atEnding(id, ending);
      if ("error" in at) return at;
      this.store.setAccepted(id, on ? ending : null);
      this.changed("runs");
      return { run: id };
    });
  }

  /** `POST /api/runs/:id/remark`: a finished run back to work with the person's words, as the router's --to does it. */
  remark(id: string, text: string, ending: number): Promise<{ run: string } | Refused> {
    return this.enqueue(async () => {
      const at = this.atEnding(id, ending);
      if ("error" in at) return at;
      if (this.off !== null) return { error: "flows is off: turn it on, then send it back", code: "off" };
      const r = await this.reopen(id, this.defs.processes[at.run.process].remark!, "a remark", { text, note: "" });
      if (r.error) return { error: r.error };
      this.personSaid(id, text);
      this.changed("runs");
      return { run: id };
    });
  }

  /** The process that takes the messages written without a run. */
  private inboxProcess(): string | undefined {
    return Object.values(this.defs.processes).find((p) => p.inbox)?.name;
  }

  inbox(): { on: boolean; messages: InboxMessage[] } {
    return { on: this.inboxProcess() !== undefined, messages: this.store.messages() };
  }

  /** `POST /api/inbox`: the person wrote without choosing a run. Kept first, then typed to the router, which is started or brought back. */
  write(text: string, autopilot = false): Promise<{ id: number } | { error: string }> {
    return this.enqueue(async () => {
      if (this.off !== null) return { error: "flows is off: turn it on, then write" };
      const name = this.inboxProcess();
      if (!name) return { error: "no process takes messages: one needs `inbox: true` (docs/processes.md)" };
      const at = await this.routerRun(name);
      if ("error" in at) return at;
      const id = this.store.tx(() => {
        const n = this.store.addMessage(text, this.now(), autopilot);
        this.store.enqueue(at.run, at.role, `▶ flow: message ${n} from the person:\n${text}\n↳ Send it on with \`flow route ${n} …\`; its text goes along by itself.`, null, this.now(), true);
        return n;
      });
      this.changed("runs");
      void this.flush();
      return { id };
    });
  }

  /** The router's run, able to take a line: a lost terminal or an ended run comes back at its step with the same conversation. */
  private async routerRun(name: string): Promise<{ run: string; role: string } | { error: string }> {
    const entry = this.defs.processes[name].entries[0];
    const role = entry.role!;
    const last = this.store.listRuns().filter((r) => r.process === name).sort((a, b) => (this.store.runTimes(b.id)?.created ?? 0) - (this.store.runTimes(a.id)?.created ?? 0));
    const run = last.find((r) => !TERMINAL.includes(r.status)) ?? last[0];
    if (!run) {
      const r = await this.startRun(name, {});
      return r.run ? { run: r.run, role } : { error: r.error ?? `${name} did not start` };
    }
    const lost = run.status === "needs-human" && !run.roles[role] && !run.asleep?.[role];
    if (lost) await this.apply(run.id, { kind: "stop" });
    if (lost || TERMINAL.includes(run.status)) {
      const r = await this.reopen(run.id, entry.id, "a new message");
      if (r.error) return { error: r.error };
    }
    return { run: run.id, role };
  }

  /** `flow route`: the router says where messages go. Their text is taken from the store, never from the router. */
  routeMessages(q: { session?: string; ids: number[]; start?: string; to?: string; offer?: string; reply?: string; vars?: Record<string, string>; note?: string }): Promise<{ run?: string } | { error: string }> {
    return this.enqueue(async () => {
      const hit = q.session ? this.store.runBySession(q.session) : null;
      if (!hit || !this.defs.processes[hit.run.process]?.inbox) return { error: "only the router's own session routes messages" };
      if ([q.start, q.to, q.offer, q.reply].filter((x) => x !== undefined).length !== 1) return { error: "say one of --start PROCESS, --to RUN, --offer RUN, --reply TEXT" };
      if (!q.ids.length) return { error: "say which message: flow route ID…" };
      if (setsAutopilot(q.vars)) return { error: NOT_A_VAR };
      const texts: string[] = [];
      let autopilot = false;
      for (const id of q.ids) {
        const m = this.store.inboxMessage(id);
        if (!m) return { error: `no message ${id}` };
        if (m.state === "started" || m.state === "passed") return { error: `message ${id} already went to ${m.run}` };
        texts.push(m.text);
        autopilot ||= m.autopilot;
      }
      const text = texts.join("\n\n");
      const note = q.note?.trim() || null;
      let to: Pick<InboxMessage, "state" | "run" | "note" | "answer">;
      if (q.start !== undefined) {
        if (this.defs.processes[q.start]?.inbox) return { error: `${q.start} takes the messages itself: start the process that does the work` };
        if (q.vars?.ask !== undefined || q.vars?.note !== undefined) return { error: "ask is the person's text and note is --note: flowd sets both" };
        const r = await this.startRun(q.start, {}, undefined, undefined, { ...q.vars, ask: text, ...(note ? { note } : {}), ...(autopilot && this.defs.processes[q.start]?.remark ? { autopilot: "yes" } : {}) });
        if (!r.run) return { error: r.error ?? `${q.start} did not start` };
        to = { state: "started", run: r.run, note, answer: null };
      } else if (q.reply !== undefined) {
        if (!q.reply.trim()) return { error: "--reply needs a text" };
        to = { state: "answered", run: null, note, answer: q.reply.trim() };
      } else {
        const run = this.store.getRun((q.to ?? q.offer)!);
        if (!run) return { error: `no run ${q.to ?? q.offer}` };
        if (this.defs.processes[run.process]?.inbox) return { error: `${run.id} is the router itself` };
        const root = this.rootOf(run);
        const ended = TERMINAL.includes(root.status);
        const at = this.defs.processes[root.process]?.remark;
        if (ended && (q.to === undefined || !at)) return { error: `${run.id} has ended: start a new run and name ${run.id} in --note` };
        const why = q.to === undefined ? undefined
          : ended ? (await this.reopen(root.id, at!, "a remark", { text, note: note ?? "" })).error
          : await this.fromInbox(run, text, note);
        if (why) return { error: why };
        if (autopilot && q.to !== undefined) await this.switchAutopilot(root.id, true);
        to = { state: q.to !== undefined ? "passed" : "offered", run: run.id, note, answer: null };
      }
      this.store.tx(() => { for (const id of q.ids) this.store.routeMessage(id, to); });
      // the router's step never ends: having routed, it may end its turn without a reminder
      const cur = this.currentEntry(this.store.getRun(hit.run.id)!);
      const st = this.store.sessionStatus(q.session!);
      if (cur) await this.apply(hit.run.id, { kind: "wait", entry: cur.id, note: "the next message", human: false, sessionActive: st !== "completed" && st !== "idle" });
      this.changed("runs");
      return to.run ? { run: to.run } : {};
    });
  }

  /** The person pressed the button under an offered message. */
  sendOffered(id: number): Promise<{ run: string } | { error: string }> {
    return this.enqueue(async () => {
      const m = this.store.inboxMessage(id);
      if (!m || m.state !== "offered" || !m.run) return { error: `message ${id} is not waiting to be sent` };
      const run = this.store.getRun(m.run);
      const why = run ? await this.fromInbox(run, m.text, m.note) : `no run ${m.run}`;
      if (why) return { error: why };
      if (m.autopilot) await this.switchAutopilot(this.rootOf(run!).id, true);
      this.store.routeMessage(id, { ...m, state: "passed" });
      this.changed("runs");
      return { run: m.run };
    });
  }

  private fromInbox(run: RunState, text: string, note: string | null): Promise<string | undefined> {
    return this.toAgent(this.rootOf(run), text, "the person", (top) => `The person wrote in flows (${top}):`,
      `Answer here as usual. A go-ahead needs no answer — just carry on.${note ? `\n↳ The router's note, not the person's words: ${note}` : ""}`);
  }

  /** Queues a person's message for the agent of the step the stack is on, or the process's `talk` role; returns why it could not. */
  private async toAgent(root: RunState, text: string, from: string, head: (run: string) => string, where: string): Promise<string | undefined> {
    if (TERMINAL.includes(root.status)) return `${root.id} has ended`;
    let top = root;
    for (let c = this.childOf(top); c; c = this.childOf(top)) top = c;
    const cur = this.currentEntry(top);
    const st = cur ? top.entries[cur.id] : undefined;
    // a sleeping agent counts: the message wakes it into its conversation (hibernate)
    const has = (r: string) => Boolean(top.roles[r] || top.asleep?.[r]);
    const onStep = top.status === "running" && cur?.kind === "agent" && cur.role && has(cur.role) && st?.status !== "pending" ? cur.role : undefined;
    // the person writes whenever they like: between steps (theirs, a wait) the agent that worked last answers,
    // else any agent the run has
    const talk = top.status === "running" ? this.defs.processes[top.process]?.talk : undefined;
    const role = (talk && has(talk) ? talk : undefined) ?? onStep ?? this.lastAgent(top) ?? Object.keys(top.roles).find(has);
    if (!role) {
      const at = top.status !== "running" ? `it is ${top.status}` : `it is at ${cur?.id ?? "nothing"} (${cur?.kind ?? "no step"})`;
      return `${top.id} has no agent yet: ${at}. Write again once one has started`;
    }
    // stopped for the person at an agent's step (it failed, it ran out of retries): what they write is their answer
    // to that, so the step opens again and the agent reads the message before the step's own line
    const reopens = top.status === "needs-human" && cur?.kind === "agent" && cur.role === role && Boolean(top.roles[role]) ? cur.id : undefined;
    const off = onStep === role ? ""
      : reopens ? `\n↳ The run had stopped at ${reopens} for ${from}; this message opens the step again: carry on with it as they say, and close it with flow done or flow failed.`
      : `\n↳ The run is ${top.status === "running" ? "" : `${top.status} `}at ${cur?.id ?? "no step"}${top.status === "running" ? ", not a step of yours" : ""}: answer, and do not run flow done or flow failed for it.`;
    // the agent is told plainly where the person is, or it answers in a terminal nobody reads; not that it
    // must answer: a go-ahead needs none, and a forced "ok, going on" is noise
    this.store.enqueue(top.id, role,
      `${head(top.id)}\n${text}\n↳ ${where}${off}`,
      null, this.now(), true);
    if (reopens) {
      const r = await this.apply(top.id, { kind: "retry", entry: reopens });
      if (r.error) this.log(`${top.id}: a message did not reopen ${reopens}: ${r.error}`);
    }
    void this.flush();
    return undefined;
  }

  /** The role whose agent step started last in this iteration and whose session is still bound. */
  private lastAgent(run: RunState): string | undefined {
    let best: { role: string; at: number } | undefined;
    for (const e of this.defs.processes[run.process]?.entries ?? []) {
      const at = run.entries[e.id]?.startedAt;
      if (e.kind !== "agent" || !e.role || !(run.roles[e.role] || run.asleep?.[e.role]) || at === undefined || run.entries[e.id].status === "pending") continue;
      if (!best || at >= best.at) best = { role: e.role, at };
    }
    return best?.role;
  }

  /** The open nested run standing on this run's current inner entry. */
  private childOf(run: RunState): RunState | undefined {
    const id = run.current ? run.entries[run.current]?.child : undefined;
    const c = id ? this.store.getRun(id) : null;
    return c && !TERMINAL.includes(c.status) ? c : undefined;
  }

  /** `flow publish`: a copy of the file under an unguessable link. */
  publish(file: string): { url: string } | { error: string } {
    if (!this.reports) {
      const pa = this.plugins.pagesAdapter();
      if (pa && !("error" in pa)) return { error: `reports are not served here: publish ${basename(file)} where ${pa.name} keeps pages and post its link with flow say --link` };
      return { error: "reports are not served: set FLOWS_REPORTS_URL (docs/cli.md#flow-publish)" };
    }
    return this.reports.publish(file);
  }

  /**
   * `flow ask`: the agent's question fragment as a page the person answers from anywhere (the link is the
   * key). The step waits for the person; the answer is typed into the asking role (questionPost).
   */
  async ask(q: { session?: string; run?: string; entry?: string; file?: string; link?: string; note: string }): Promise<{ url: string; chat?: string } | { error: string }> {
    if (q.file && q.link) return { error: "give the question as a FILE or as --link, not both" };
    if (!q.file && !q.link) return { error: "give the question as a FILE (a fragment) or as --link (a page you made)" };
    // first: on autopilot no refusal below may point to another way to ask
    const asking = this.resolveTarget({ session: q.session, run: q.run, entry: q.entry });
    const asker = "error" in asking ? null : this.store.getRun(asking.run);
    const alone = asker && this.nobodyToAsk(asker);
    if (alone) return { error: alone };
    const p = this.plugins.pagesAdapter();
    if (p && "error" in p) return p;
    // a fragment goes to the listener while it is on; a page of the agent's own only an adapter can read answers from
    const adapter = q.link || !this.reports ? p : null;
    if (q.link && !adapter) return { error: "a page of your own needs a pages adapter that reads its answers (docs/reports.md#pages-from-a-plugin): ask with a fragment FILE instead" };
    if (!adapter && !this.reports) return { error: "question pages need a pages adapter (a plugin with `pages`) or the reports listener: set FLOWS_REPORTS_URL (docs/reports.md), or ask in the agterm overlay" };
    if (q.link && !/^https?:\/\/\S+$/.test(q.link)) return { error: `${q.link}: a link starts with https:// or http://` };
    let fragment: string | undefined;
    if (q.file) {
      if (!existsSync(q.file)) return { error: `no file ${q.file}` };
      fragment = readFileSync(q.file, "utf8");
      if (/<(html|head|body)[\s>]/i.test(fragment)) return { error: `${q.file} is a whole page: write a fragment (no <html>, <head> or <body>); flowd wraps it with the form and the Send button` };
    }
    const t = this.resolveTarget({ session: q.session, run: q.run, entry: q.entry });
    if ("error" in t) return t;
    const run = this.store.getRun(t.run)!;
    const role = this.currentEntry(run)?.role;
    if (!role || role === "human" || !run.roles[role]) return { error: `${t.run} is at ${t.entry}, which is not an agent's step: only an agent asks` };
    let page: { token: string; url: string };
    if (adapter) {
      // the plugin keeps the page; flowd keeps only the question, under an id of its own
      const id = randomBytes(16).toString("hex");
      try {
        const made = await adapter.pages.ask({ id, run: run.id, process: run.process, entry: t.entry, title: q.note, ...(q.link ? { link: q.link } : { fragment }) }, adapter.ctx);
        if (typeof made?.url !== "string" || !/^https?:\/\//.test(made.url)) throw new Error("it gave no http(s) link for the page");
        page = { token: id, url: made.url };
        this.plugins.works(adapter.name);
      } catch (e) {
        this.plugins.fault(adapter.name, e);
        return { error: `${adapter.name}: ${msg(e)}` };
      }
    } else page = this.reports!.publishText("ask.html", askPage(fragment!, q.note));
    this.store.addQuestion({ token: page.token, run: run.id, entry: t.entry, iteration: run.iteration, role, url: page.url, created: this.now(), ...(adapter ? { adapter: adapter.name } : {}) });
    const r = await this.submit({ type: "entry.wait", data: { session: q.session, run: run.id, entry: t.entry, note: `${q.note} · ${page.url}`, human: true, ...(this.callsFirst(run) || this.keptOut(run) ? { say: { text: q.note, links: [page.url], about: page.token } } : {}) }, source: "cli" });
    if (r.error) return { error: r.error };
    this.log(`${run.id} ${role}: asked at ${t.entry}: ${page.url}`);
    const said = this.callsFirst(run) ? {} : await this.say({ run: run.id, text: `${q.note}\n${page.url}` });
    return { url: page.url, ...(said.error ? { chat: said.error } : {}) };
  }

  /** `flow review`: the person annotates a file or a diff over the agent's own session; the run waits for them. */
  async review(q: { session?: string; run?: string; entry?: string; file?: string; diff?: { cwd: string; revs: string[]; paths: string[] }; cards?: string; note: string }): Promise<{ id: string; chat?: string } | { error: string }> {
    const note = q.note.replace(/\s+/g, " ").trim();
    if (!note) return { error: "say what is asked of the person, in a line: --note" };
    if (Boolean(q.file) === Boolean(q.diff)) return { error: "review a FILE or a --diff, one of them" };
    if (q.file && !existsSync(q.file)) return { error: `no file ${q.file}` };
    if (q.cards && !existsSync(q.cards)) return { error: `no file ${q.cards}` };
    const flag = q.diff?.revs.find((r) => r.startsWith("-"));
    if (flag) return { error: `${flag} is not a revision: name commits or branches, and paths after --` };
    if (q.diff && q.diff.revs.length > 2) return { error: "a diff takes two revisions at most; paths go after --" };
    const t = this.resolveTarget({ session: q.session, run: q.run, entry: q.entry });
    if ("error" in t) return t;
    const run = this.store.getRun(t.run)!;
    const role = this.currentEntry(run)?.role;
    const session = role && role !== "human" ? run.roles[role] : null;
    if (!role || !session || run.current !== t.entry) return { error: `${t.run} is at ${t.entry}, which is not an agent's step: only an agent asks for a review` };
    const alone = this.nobodyToAsk(run);
    if (alone) return { error: alone };
    if (session.startsWith("zmx:") || !this.agterm.openReview) return { error: `${role} does not run in agterm, so there is nothing to show a review over: ask on a page with \`flow ask\`` };
    const open = this.store.openReviews().find((r) => r.run === run.id && r.entry === t.entry && r.iteration === run.iteration);
    if (open || this.openingReview.has(run.id)) return { error: `a review of this step is open already${open ? ` (${open.id})` : ""}: end your turn, its answer arrives here` };
    this.openingReview.add(run.id);
    try {
      let id: string;
      try {
        id = await this.agterm.openReview(session, { title: note, ...(q.file ? { file: q.file } : { diff: q.diff }), ...(q.cards ? { cards: q.cards } : {}) });
      } catch (e) {
        return { error: /ENOENT/.test(msg(e)) ? "agterm is not on this host: ask on a page with `flow ask`" : msg(e) };
      }
      this.store.addReview({ id, run: run.id, entry: t.entry, iteration: run.iteration, role, note, created: this.now() });
      const text = `${note}\nThe review is open in agterm, on the Mac.`;
      const r = await this.submit({ type: "entry.wait", data: { session: q.session, run: run.id, entry: t.entry, note, human: true, ...(this.callsFirst(run) || this.keptOut(run) ? { say: { text, about: id } } : {}) }, source: "cli" });
      if (r.error) {
        this.store.endReview(id, this.now()); // first: its end is not news for the agent
        await this.agterm.cancelReview?.(id).catch((e) => this.log(`${run.id}: cancelling review ${id}: ${msg(e)}`));
        return { error: r.error };
      }
      this.log(`${run.id} ${role}: a review at ${t.entry}: ${id}`);
      this.watchReviews();
      this.changed("runs");
      const said = this.callsFirst(run) ? {} : await this.say({ run: run.id, text });
      return { id, ...(said.error ? { chat: said.error } : {}) };
    } finally {
      this.openingReview.delete(run.id);
    }
  }

  /** One waiting `agtermctl` per open review; one that died is started again at the next tick, and after a restart. */
  private watchReviews(): void {
    if (this.closing || !this.agterm.reviewResult) return;
    for (const r of this.store.openReviews()) {
      if (this.reviewWaits.has(r.id)) continue;
      const stop = new AbortController();
      this.reviewWaits.set(r.id, stop);
      this.agterm.reviewResult(r.id, stop.signal).then(
        (res) => { if (!this.closing) this.reviewEnded(r, res); },
        (e) => {
          if (this.closing || this.reviewFaults.get(r.id) === msg(e)) return; // the same failure at every tick is one line
          this.reviewFaults.set(r.id, msg(e));
          this.log(`${r.run}: waiting for review ${r.id}: ${msg(e)}`);
        },
      ).catch((e) => this.log(`${r.run}: review ${r.id}: ${msg(e)}`)).finally(() => this.reviewWaits.delete(r.id));
    }
  }

  /** Tells the agent how its review ended, once. Only what the person submitted is their answer. */
  private reviewEnded(r: Review, res: ReviewResult): void {
    this.reviewFaults.delete(r.id);
    const result = `agtermctl review result ${r.id} --json`;
    const again = "End your turn with `flow wait --human --note \"…\"`, or open the review again when they ask for it.";
    let line: string;
    let person = true;
    if (res.outcome === "submitted" && res.by === "user") {
      const answer = JSON.stringify({ notes: res.notes, replies: res.replies });
      const big = Buffer.byteLength(answer) > 8 * 1024;
      line = `▶ flow: the person reviewed "${r.note}": ${big ? `${res.notes.length} notes, ${res.replies.length} replies, too long to type here: read them with \`${result}\`` : answer}\n`
        + "↳ Notes are feedback. Only what a card asked and they picked is an approval.";
    } else if (res.outcome === "submitted") {
      person = false;
      line = `▶ flow: the review "${r.note}" was submitted by ${res.by || "someone"}, not by the person: this is not their answer and approves nothing. ${again}`;
    } else if (res.outcome === "cancelled") {
      line = `▶ flow: the review "${r.note}" was closed without an answer: nothing is approved. ${again}`;
    } else {
      person = false;
      line = `▶ flow: agterm no longer knows the review "${r.note}": there is no answer, and nothing is approved. Open it again with \`flow review\`.`;
    }
    const run = this.store.getRun(r.run);
    const here = Boolean(run && !TERMINAL.includes(run.status) && run.current === r.entry && run.iteration === r.iteration);
    const told = this.store.tx(() => {
      if (!this.store.endReview(r.id, this.now())) return false;
      if (here) this.store.enqueue(r.run, r.role, line, null, this.now(), person);
      if (here && person) this.callAnswered(r.run, r.id);
      return true;
    });
    if (!told) return;
    this.log(`${r.run} ${r.role}: review ${r.id} ${res.outcome}${here ? "" : ` after the run moved on: not typed; \`${result}\` prints it`}`);
    this.changed("runs");
    void this.flush();
  }

  /** Whether a question still takes answers: the run stands on the entry that asked, in that iteration, and not on autopilot. */
  private questionOpen(q: Question): boolean {
    const run = this.store.getRun(q.run);
    return Boolean(run && !TERMINAL.includes(run.status) && run.current === q.entry && run.iteration === q.iteration && !this.onAutopilot(run));
  }

  private questionState(token: string): Record<string, unknown> | null {
    const q = this.store.question(token);
    if (!q) return null;
    return { open: this.questionOpen(q), answer: q.answer ?? null, draft: q.draft ?? null };
  }

  /** A draft is kept for the page; an answer is kept and typed into the role that asked. */
  private async questionPost(token: string, kind: "answer" | "draft", body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
    const q = this.store.question(token);
    if (!q) return { status: 404, body: { error: "no such question" } };
    const answer = parseAnswer(body);
    if ("error" in answer) return { status: 400, body: answer };
    if (!this.questionOpen(q)) return { status: 410, body: { error: "this question is closed: the run has moved on" } };
    if (kind === "draft") { this.store.setDraft(token, answer); return { status: 200, body: { ok: true } }; }
    this.deliverAnswer(q, answer);
    return { status: 200, body: { ok: true } };
  }

  /** A pages adapter's answer: the same as one POSTed to the listener, but nobody waits for a status. */
  private answerFrom(adapter: string, a: PageAnswer): void {
    const id = typeof a?.id === "string" ? a.id : "";
    const q = id ? this.store.question(id) : null;
    if (!q || q.adapter !== adapter) return this.log(`${adapter}: an answer to ${id || "no id"}, a question it was not asked: dropped`);
    const answer = parseAnswer(a.answer);
    if ("error" in answer) return this.log(`${adapter}: the answer to ${q.url} is not one (${answer.error}): dropped`);
    if (q.closed || !this.questionOpen(q)) return this.log(`${adapter}: an answer to ${q.url} after the run moved on: dropped`);
    this.deliverAnswer(q, answer);
  }

  /** Keeps the answer and types it into the role that asked. */
  private deliverAnswer(q: Question, answer: Answer): void {
    this.store.setAnswer(q.token, answer, this.now());
    this.callAnswered(q.run, q.token);
    const a = this.plugins.chat();
    const chat = a && !("error" in a) && !this.defs.processes[this.rootOf(this.store.getRun(q.run)!).process]?.notify?.off ? a.name : undefined;
    this.store.enqueue(q.run, q.role,
      `▶ flow: the person ${q.answer ? "changed their answer to" : "answered"} your question (${q.url}):\n${JSON.stringify(answer)}` +
      (chat ? `\n↳ They answered on the page and read ${chat}, not this terminal: if you need to tell them something, use \`flow say "…"\`.` : ""),
      null, this.now(), true);
    this.log(`${q.run} ${q.role}: ${q.answer ? "a changed answer" : "an answer"} to ${q.url}`);
    void this.flush();
  }

  /** A plugin's question whose run has left the entry that asked is closed there, once; a failure is tried at the next tick. */
  private async closeQuestions(): Promise<void> {
    if (this.closingQuestions) return;
    this.closingQuestions = true;
    try {
      const done = this.store.openAdapterQuestions().filter((q) => !this.questionOpen(q));
      const p = done.length ? this.plugins.pagesAdapter() : null;
      if (!p || "error" in p) return;
      for (const q of done) {
        if (q.adapter !== p.name) continue; // the adapter that made it is gone: there is nobody to tell
        try {
          await p.pages.close(q.token, p.ctx);
          this.store.closeQuestion(q.token, this.now());
          this.plugins.works(p.name);
        } catch (e) {
          this.plugins.fault(p.name, e);
        }
      }
    } finally {
      this.closingQuestions = false;
    }
  }

  /** Whether a question an agent of this run asks goes out as a held call: `away_after` is set and `flow say` would not be refused. */
  private callsFirst(run: RunState): boolean {
    const a = this.plugins.chat();
    return Boolean(a && !("error" in a) && a.awayMs) && !this.keptOut(run);
  }

  /** The run's conversation belongs to a process that stays out of the messenger: what an agent writes does not go there. */
  private keptOut(run: RunState): boolean {
    return this.defs.processes[this.rootOf(run).process]?.notify?.off === true;
  }

  /** `flow say`: the agent writes to its run's conversation. */
  async say(q: { session?: string; run?: string; text: string; file?: string; links?: string[] }): Promise<{ error?: string }> {
    const a = this.plugins.chat();
    if (!a) return { error: "no chat is set up: add a telegram section to $FLOWS_HOME/plugins.yaml (docs/plugins.md)" };
    if ("error" in a) return a;
    const run = q.run ? this.store.getRun(q.run) : q.session ? this.store.runBySession(q.session)?.run : undefined;
    if (!run) return { error: q.run ? `no run ${q.run}` : q.session ? "no open run is bound to this session" : "no session: run this inside a flow session, or pass --run" };
    // a process kept out of the messenger stays out: an agent's own message opens no conversation either
    if (this.keptOut(run)) {
      return { error: `${this.rootOf(run).process} keeps out of ${a.name} (notify: false): nothing was sent. Put what the person needs in your step's report note instead` };
    }
    const c = await this.content(q);
    if ("error" in c) return c;
    const m = { text: [q.text, ...c.links].join("\n"), ...(c.file ? { file: c.file } : {}) };
    try {
      await a.chat.post(await this.chatFor(this.rootOf(run), a), m, a.ctx);
      this.plugins.works(a.name);
      return {};
    } catch (e) {
      this.plugins.fault(a.name, e);
      return { error: `${a.name}: ${msg(e)}` };
    }
  }

  /** What goes to the person beside a text: links, checked, and a file, an HTML one as the link it is served under. */
  private async content(q: { file?: string; links?: string[] }): Promise<{ links: string[]; file?: string } | { error: string }> {
    if (q.file && !existsSync(q.file)) return { error: `no file ${q.file}` };
    const links = q.links ?? [];
    for (const l of links) if (!/^https?:\/\/\S+$/.test(l)) return { error: `${l}: a link starts with https:// or http://` };
    const pa = this.plugins.pagesAdapter();
    const pages = pa && !("error" in pa) ? pa : null;
    if (pages?.pages.check) {
      for (const l of links) {
        try { await pages.pages.check(l, pages.ctx); } catch (e) { return { error: `${pages.name} refused ${l}: ${msg(e)}` }; }
      }
    }
    const page = Boolean(q.file && /\.html?$/i.test(q.file));
    if (page && !this.reports && pages) {
      return { error: `pages are not served here: publish the page where ${pages.name} keeps them and pass its link with --link` };
    }
    if (page && this.reports) {
      // a page reads better as a link than as a download
      const p = this.reports.publish(q.file!);
      return "error" in p ? p : { links: [p.url, ...links] };
    }
    return { links, ...(q.file ? { file: q.file } : {}) };
  }

  /** `flow wait`: the agent ends its turn on purpose; waiting for the person, links and a file go with the note. */
  async wait(q: { session?: string; run?: string; entry?: string; note: string; human: boolean; file?: string; links?: string[] }): Promise<{ error?: string }> {
    let say: WaitContent | undefined;
    let note = q.note;
    if (q.file || q.links?.length) {
      if (!q.human) return { error: "--link and --file go to the person: add --human" };
      const c = await this.content(q);
      if ("error" in c) return c;
      const a = this.plugins.chat();
      if (c.file && a && !("error" in a) && a.awayMs) c.file = this.keepCallFile(c.file);
      say = { text: q.note, ...c };
      note = [q.note, c.file, ...c.links].filter(Boolean).join(" · "); // the run's page and `flow show`
    }
    const r = await this.submit({ type: "entry.wait", data: { session: q.session, run: q.run, entry: q.entry, note, human: q.human, ...(say ? { say } : {}) }, source: "cli" });
    if (r.error && say?.file) this.dropCallFile(say.file);
    return r;
  }

  /** Re-reads every open run's title from its PR: a renamed PR renames the run. */
  refreshTitles(): Promise<void> {
    return Promise.all(this.store.openRuns().filter((r) => r.vars.pr).map((r) => this.refreshTitle(r.id))).then(() => undefined);
  }

  private async refreshTitle(runId: string): Promise<void> {
    const run = this.store.getRun(runId);
    if (!run?.vars.pr || this.closing) return;
    const title = await this.plugins.titleOf(run.vars, this.cwdOf(run.process));
    // the PR may have changed while gh answered
    if (title && title !== run.vars.title && this.store.getRun(runId)?.vars.pr === run.vars.pr) {
      await this.submit({ type: "run.set", run: runId, data: { vars: { title } }, source: "flowd" });
    }
  }

  private ctxFor(run: RunState) {
    return { process: this.defs.processes[run.process], defs: this.defs, now: this.now(), holders: this.holders() };
  }

  /** Each hold name and the open run standing on an entry that holds it (not queued for it). */
  holders(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const run of this.store.openRuns()) {
      const hold = this.currentEntry(run)?.hold;
      if (hold && !run.entries[run.current!]?.queued) out[hold] = run.id;
    }
    return out;
  }

  /**
   * Starts queued runs, oldest first, while their process has fewer than max_runs open, then tells
   * the rest their new place. Every apply ends here, so it runs inside itself: the flag stops that.
   */
  private async startQueued(): Promise<void> {
    if (this.queueing || this.off !== null) return;
    this.queueing = true;
    try {
      const open = this.store.openRuns();
      for (const name of new Set(open.filter((r) => r.status === "queued").map((r) => r.process))) {
        const p = this.defs.processes[name];
        if (!p || this.pausedProcesses.has(name)) continue;
        let position = 0;
        for (const r of open.filter((x) => x.process === name && x.status === "queued")) {
          // read again each time: a run just started counts as working (it may park at once)
          const cap = this.capacity(p, this.store.openRuns().filter((x) => x.process === name));
          if (!cap.full) {
            const started = await this.apply(r.id, { kind: "start", event: r.queuedEvent });
            if (!started.error) this.changed("runs");
            continue;
          }
          position++;
          if (r.queuePos !== position) await this.apply(r.id, { kind: "queued", position, open: cap.open, max: cap.max });
        }
      }
    } finally {
      this.queueing = false;
    }
  }

  /** Hands every free hold to the running run that queued for it first. */
  private grantHolds(): void {
    const held = this.holders();
    const queued = this.store.openRuns()
      .filter((r) => r.status === "running" && r.current && r.entries[r.current]?.queued)
      .sort((a, b) => a.entries[a.current!].queued!.since - b.entries[b.current!].queued!.since);
    for (const run of queued) {
      const hold = run.entries[run.current!].queued!.hold;
      if (held[hold]) continue;
      const res = step(run, { kind: "hold-free" }, { ...this.ctxFor(run), holders: held });
      if (res.error) continue;
      this.commit(res);
      held[hold] = run.id;
      this.changed("runs");
    }
  }

  private commit(res: StepResult): void {
    const runId = res.run.id;
    const before = this.store.getRun(runId);
    const emitted: number[] = [];
    this.store.tx(() => {
      this.store.saveRun(res.run, this.now());
      for (const a of res.actions) {
        if (a.kind === "deliver") this.store.enqueue(runId, a.role, a.text, a.entry ?? null, this.now(), false, a.pass ?? null);
        if (a.kind === "emit") emitted.push(this.store.addEvent(a.event, this.now()));
      }
      if (res.run.status === "stopped") this.store.dropOutbox(runId);
      this.saveCall(before, res.run);
    });
    const asked = before && this.waitContent(before)?.file;
    if (asked && asked !== this.waitContent(res.run)?.file) this.dropCallFile(asked);
    if (TERMINAL.includes(res.run.status)) {
      // a hibernating process does not keep agents of a finished run: they close once idle (hibernate()); a stop
      // closes what is flowd's to close itself, and what it leaves open stays (stopRun)
      const p = this.defs.processes[res.run.process];
      if (before && !TERMINAL.includes(before.status) && res.run.status === "done" && p && p.terminal !== "zmx" && !res.run.parent
        && (p.hibernateMs !== undefined || p.entries.some((e) => e.hibernateMs !== undefined))) {
        for (const s of Object.values(res.run.roles)) if (s && !s.includes(":")) this.endedSessions.set(s, runId);
      }
      if (before && !TERMINAL.includes(before.status) && res.run.status === "done") this.recordZmxCloses(res.run);
      if (res.run.parent) void this.submit({ type: "run.nested-end", run: runId, data: {}, source: "flowd" });
      for (const c of this.store.childrenOf(runId)) void this.submit({ type: "run.stop", run: c.id, data: {}, source: "flowd" });
    }
    for (const a of res.actions) {
      if (a.kind === "watch") this.plugins.watch({ run: runId, entry: a.entry, type: a.waitFor.on, with: a.waitFor.with, cwd: this.cwdOf(res.run.process), vars: res.run.vars, ...(a.previous ? { previous: a.previous } : {}) });
      else if (a.kind === "unwatch") this.plugins.unwatch(runId, a.entry);
      else if (a.kind === "plugin-action") void this.runAction(runId, a.entry, a.name, a.with);
      else if (a.kind === "shell") this.background(this.runShell(runId, a.entry, a.command, a.cwd, a.env, a.timeoutMs));
      else if (a.kind === "start-child") void this.submit({ type: "run.nest", run: runId, entry: a.entry, data: { process: a.process, chain: a.chain }, source: "flowd" });
    }
    for (const id of emitted) void this.enqueue(() => this.process(id));
    if (res.actions.some((a) => a.kind === "deliver")) void this.flush();
    this.announce(before, res.run);
    if (this.store.call(runId)?.sent === null) this.background(this.callsNow());
  }

  /**
   * flowd's own words in the run's conversation, each switched and worded by `notify`: an entry is done
   * (off unless asked), the run comes to need the person, the run ends (then the conversation closes).
   */
  private announce(before: RunState | null, run: RunState): void {
    const a = this.plugins.chat();
    if (!a || "error" in a) return;
    const open = (r: RunState | null) => r !== null && !TERMINAL.includes(r.status);
    const entries = this.defs.processes[run.process]?.entries ?? [];
    const off = this.defs.processes[run.process]?.notify?.off === true;
    const says: (() => Promise<unknown>)[] = [];
    const say = (text: string, file?: string) => { says.push(async () => a.chat.post(await this.chatFor(this.rootOf(run), a), { text, ...(file ? { file } : {}) }, a.ctx)); };
    const post = (text: string) => { if (!off) say(text); };

    // entries that turned done in this commit (a new iteration starts them all over: nothing turned done)
    if (before && before.iteration === run.iteration) {
      for (const e of entries) {
        if (run.entries[e.id]?.status !== "done" || before.entries[e.id]?.status === "done") continue;
        const n = this.notifyOf(e);
        if (!n.done) continue;
        const note = run.entries[e.id]?.note ?? "";
        post(this.notice(n.doneText, run, e, note, `${run.id}: ${e.id} done${note ? `: ${note}` : ""}`));
      }
    }
    // a title that came or changed renames the root's open conversation
    const named = a.chat.rename && !run.parent && open(run) && before && before.vars.title !== run.vars.title && this.store.chatOf(run.id);
    if (named && named.adapter === a.name) {
      const name = this.nameOf(run);
      says.push(() => a.chat.rename!(named.address, name, a.ctx) as Promise<unknown>);
    }
    if (open(before) && !open(run)) {
      const had = this.store.chatOf(run.id);
      // a nested run's end is its root's business; with no conversation, none is opened to say so
      if (!run.parent && had?.adapter === a.name) {
        const n = this.defs.processes[run.process]?.notify ?? {};
        const text = run.status === "done"
          ? this.notice(n.doneText, run, undefined, "", `${run.id} is done`)
          : this.notice(n.stoppedText, run, undefined, run.reason ?? "", `${run.id} was stopped${run.reason ? `: ${run.reason}` : ""}`);
        says.push(async () => {
          if (n.end !== false && !n.off) await a.chat.post(had.address, { text }, a.ctx);
          await a.chat.close(had.address, { outcome: run.status as "done" | "stopped" }, a.ctx);
        });
      }
    } else if (!a.awayMs && open(run) && this.needsYou(run) && !this.arrived(before, run) && (!(before && open(before) && this.needsYou(before))
      // a question they answered, and the answer does not arrive
      || (this.stuckNow(run)?.answer && !before.stuck?.answer)
      // a new question with something to show is told even in place of a wait the person knows of
      || (this.waitContent(run) && this.callKey(run) !== this.callKey(before)))) {
      const m = this.callOf(run);
      if (m) say(m.text, m.file); // its switches are looked at there
    }
    // ponytail: one chain for every run's notices, so a run's "done", "waits" and "end" keep their order; per run if it gets slow
    for (const say of says) this.notices = this.notices.then(say).catch((e) => this.plugins.fault(a.name, e));
    if (says.length) this.background(this.notices);
  }

  /**
   * What a run that waits for the person tells them; null: nothing (switched off). `waits: false` silences
   * a plain wait, not one its agent gave something to show: that is the agent's own word, and like
   * `flow say` it is up to the root's process whether it may go to the messenger.
   */
  private callOf(run: RunState): { text: string; note: string; file?: string } | null {
    const cur = this.currentEntry(run);
    const n = cur ? this.notifyOf(cur) : {};
    const say = run.status === "needs-human" || this.stuckNow(run) ? undefined : this.waitContent(run);
    const plain = this.defs.processes[run.process]?.notify?.off === true || n.waits === false; // flowd's own words are off
    if (say ? this.keptOut(run) : plain) return null;
    const note = say?.text ?? this.waitsFor(run);
    // the person acts from the message (a phone): the PR is one tap away
    const text = plain ? note : this.notice(n.waitsText, run, cur, note, `${run.id} waits for you: ${note}${run.vars.pr ? `\n${run.vars.pr}` : ""}`);
    const links = (say?.links ?? []).filter((l) => !text.split(/\s+/).includes(l));
    return { text: [text, ...links].join("\n"), note, ...(say?.file ? { file: say.file } : {}) };
  }

  /** What the current step's agent gave the person with its wait. */
  private waitContent(run: RunState): WaitContent | undefined {
    const wait = run.current ? run.entries[run.current]?.wait : undefined;
    return wait?.human ? wait.say : undefined;
  }

  /** Which wait for the person the run is in: a new question on the same step is another one. null: none. */
  private callKey(run: RunState | null): string | null {
    if (!run || TERMINAL.includes(run.status) || !this.needsYou(run)) return null;
    const stuck = this.stuckNow(run);
    if (stuck) return ["stuck", stuck.role, stuck.since].join("/");
    const s = run.current ? run.entries[run.current] : undefined;
    return [run.current, run.iteration, run.status === "needs-human" ? "stopped" : "waits", s?.wait?.since ?? s?.startedAt ?? ""].join("/");
  }

  /** The person's own answer got through at last: the question it answers waits until the agent starts on it, and is no news. */
  private arrived(before: RunState | null, run: RunState): boolean {
    return Boolean(before?.stuck?.answer && !this.stuckNow(run)) && this.callKey({ ...before!, stuck: undefined }) === this.callKey(run);
  }

  /** Keeps the run's call in step with its state, in the same transaction: a crash loses neither. */
  private saveCall(before: RunState | null, run: RunState): void {
    const key = this.callKey(run);
    if (key === this.callKey(before)) { // still the same wait: called already, or it began before the setting
      // what holds the run may have changed meanwhile: the banner's repeat and the message say what does now
      const c = this.stuckNow(run) && this.store.call(run.id) ? this.callOf(run) : null;
      if (c) this.store.rewordCall(run.id, c.text, c.note);
      return;
    }
    this.store.dropCall(run.id);
    if (this.arrived(before, run)) return;
    const a = this.plugins.chat();
    if (!key || !a || "error" in a || !a.awayMs) return;
    const c = this.callOf(run);
    if (c) this.store.putCall({ run: run.id, key, ...c }, this.now());
  }

  /** The person answered this page or review; the agent just has not started on it yet. A later question stays open. */
  private callAnswered(id: string, about: string): void {
    const run = this.store.getRun(id);
    const c = this.store.call(id);
    if (c && run && this.waitContent(run)?.about === about) this.store.markCall(id, c.key, "sent", this.now());
  }

  /**
   * Calls the person: a banner at the computer first, the messenger once nobody is there or no banner can
   * be shown (src/calls.ts). After each commit that made a call, and at every tick.
   */
  private async callsNow(): Promise<void> {
    if (this.calling) { this.callAgain = true; return; }
    this.calling = true;
    try {
      do {
        this.callAgain = false;
        const a = this.plugins.chat();
        const due = this.store.openCalls().filter((c) => !this.sendingCalls.has(c.run) && (c.tried === null || this.now() - c.tried >= 60_000));
        if (!due.length || !a || "error" in a) return;
        const presence = await Promise.race([(this.o.presence?.() ?? Promise.resolve(null)).catch(() => null), this.stopping]) ?? null;
        for (const was of due) {
          if (this.closing) return;
          if (!this.stillDue(was)) continue;
          const c = this.store.call(was.run)!; // its words may have changed since
          const what = decide(c, presence, this.now(), a.awayMs);
          if (what === "wait") continue;
          if (what === "send" || !(await this.banner(c, what === "repeat"))) this.sendCall(c, a);
          else if (!this.closing) this.store.markCall(c.run, c.key, what === "repeat" ? "repeated" : "bannered", this.now());
        }
      } while (this.callAgain && !this.closing);
    } finally {
      this.calling = false;
    }
  }

  /** The run still waits for what this call is about, and the messenger has not got it. */
  private stillDue(c: Call): boolean {
    const now = this.store.call(c.run);
    return now?.key === c.key && now.sent === null && this.callKey(this.store.getRun(c.run)) === c.key;
  }

  /** A banner on the session of the step's agent, else of another role of the run or its root; false: none was shown. */
  private async banner(c: Call, sound: boolean): Promise<boolean> {
    const run = this.store.getRun(c.run)!;
    const role = this.stuckNow(run)?.role ?? this.currentEntry(run)?.role;
    const session = [role ? run.roles[role] : null, ...Object.values(run.roles), ...Object.values(this.rootOf(run).roles)].find((s) => s && !s.startsWith("zmx:"));
    if (!session || !this.agterm.notify) return false;
    try {
      const shown = this.agterm.notify(session, { title: this.nameOf(this.rootOf(run)), body: c.note, sound });
      return (await Promise.race([shown, this.stopping])) !== false;
    } catch (e) {
      this.log(`${c.run}: no banner (${msg(e)}): the messenger gets the call`);
      return false;
    }
  }

  /** Posts a call in its turn among the run's other notices; a failed one is tried again after a minute. */
  private sendCall(c: Call, a: ActiveChat): void {
    if (this.sendingCalls.has(c.run)) return;
    this.sendingCalls.add(c.run);
    this.notices = this.notices.then(async () => {
      try {
        if (!this.stillDue(c)) return; // answered while it stood in line
        const address = await this.chatFor(this.rootOf(this.store.getRun(c.run)!), a);
        if (!this.stillDue(c)) return; // or while the conversation was being opened
        await a.chat.post(address, { text: this.store.call(c.run)!.text, ...(c.file ? { file: c.file } : {}) }, a.ctx);
        this.store.markCall(c.run, c.key, "sent", this.now());
        this.plugins.works(a.name);
      } catch (e) {
        this.store.markCall(c.run, c.key, "tried", this.now());
        this.plugins.fault(a.name, e);
      } finally {
        this.sendingCalls.delete(c.run);
      }
    });
    this.background(this.notices);
  }

  /** Files that go with calls are kept as they were when the agent asked: a held call may be posted much later. */
  private callFiles(): string { return join(dirname(this.o.statePath), "calls"); }

  private keepCallFile(file: string): string {
    const dir = join(this.callFiles(), randomBytes(8).toString("hex"));
    mkdirSync(dir, { recursive: true });
    copyFileSync(file, join(dir, basename(file)));
    return join(dir, basename(file));
  }

  private dropCallFile(file: string): void {
    if (dirname(dirname(file)) === this.callFiles()) rmSync(dirname(file), { recursive: true, force: true });
  }

  /** At start: copies no waiting run shows any more. */
  private pruneCallFiles(): void {
    let names: string[] = [];
    try { names = readdirSync(this.callFiles()); } catch { return; }
    const asked = new Set(this.store.openRuns().map((r) => this.waitContent(r)?.file).filter(Boolean).map((f) => dirname(f!)));
    for (const n of names) if (!asked.has(join(this.callFiles(), n))) rmSync(join(this.callFiles(), n), { recursive: true, force: true });
  }

  /** An entry's notify: its own keys over its step file's. */
  private notifyOf(e: Entry): Notify {
    return { ...(e.step ? this.defs.steps[e.step]?.notify : undefined), ...e.notify };
  }

  /** A notify text rendered for this run; one that cannot be rendered gives way to the default, with a line in the log. */
  private notice(text: string | undefined, run: RunState, e: Entry | undefined, note: string, fallback: string): string {
    if (!text) return fallback;
    const n = Number(run.id.split("#").pop());
    const data = {
      ...renderData(run),
      run: { ...(renderData(run).run as Dict), n, title: run.vars.title ?? "" },
      step: { id: e?.id ?? "", summary: (e?.step && this.defs.steps[e.step]?.summary) || "" },
      note, reason: run.reason ?? "",
    };
    try {
      return renderTemplate(text, data);
    } catch (err) {
      this.log(`${run.id}: a notify text was not used (${msg(err)}); sent the default instead`);
      return fallback;
    }
  }

  private needsYou(run: RunState): boolean {
    return this.asksYou(run) || Boolean(this.stuckNow(run));
  }

  /** The run stands still, and that is what the person is told: a question or a stop of its own comes first, unless it is their answer that did not arrive. */
  private stuckNow(run: RunState): Stuck | undefined {
    return run.stuck && run.status === "running" && (run.stuck.answer || !this.asksYou(run)) ? run.stuck : undefined;
  }

  /** It waits for the person by its own steps: a stop, a step or a question of theirs, a process to choose. */
  private asksYou(run: RunState): boolean {
    const cur = this.currentEntry(run);
    const s = cur ? run.entries[cur.id] : undefined;
    return run.status === "needs-human" || (cur?.kind === "human" && (s?.status === "active" || s?.status === "waiting")) || Boolean(s?.wait?.human)
      // a bare inner: nothing nested, nothing chosen at start, so the person picks or skips
      || (run.status === "running" && cur?.kind === "inner" && s?.status === "waiting" && !s.child && !run.inner?.length);
  }

  private waitsFor(run: RunState): string {
    const cur = this.currentEntry(run);
    const s = cur ? run.entries[cur.id] : undefined;
    const stuck = this.stuckNow(run);
    if (stuck) return STUCK_TEXT[stuck.reason]?.(stuck.role) ?? `flows cannot write to ${stuck.role}`;
    if (s?.wait?.human) return s.wait.note;
    if (run.status === "needs-human") return run.reason ?? "it stopped";
    if (cur?.kind === "human") return (cur.step && this.defs.steps[cur.step]?.summary) || cur.id;
    return `its ${cur?.id} step: start the process to run inside, or skip it`;
  }

  private async runAction(run: string, entry: string, name: string, args: Dict): Promise<void> {
    let outcome: "done" | "failed" = "done";
    let note: string | undefined;
    try {
      await this.plugins.runAction(name, args);
    } catch (e) {
      outcome = "failed";
      note = msg(e);
    }
    await this.submit({ type: "entry.report", data: { run, entry, outcome, note, by: "system" }, source: "flowd" });
  }

  /**
   * A run ended done: the zmx sessions flowd made for it (the newest bind of each is this run's spawn, with
   * its token) are to be closed once their last turn is confirmed over (closeDoneZmx). Sessions bound by
   * hand, lent by a parent, or of runs that ended otherwise are never recorded.
   */
  private recordZmxCloses(run: RunState): void {
    const end = this.processingEvent ?? this.store.lastEventId();
    for (const session of Object.values(run.roles)) {
      if (!session?.startsWith("zmx:")) continue;
      // flowd's spawn is this run's last word on the session, and no other run has it (a hand-over that took)
      const bind = this.store.lastBindIn(run.id, session);
      if (!bind || bind.by !== "spawn" || !bind.token) continue;
      if (this.store.runsHolding(session).some((id) => id !== run.id)) continue;
      this.store.addZmxClose(session, run.id, bind.token, end, this.now());
    }
  }

  /**
   * Closes the done runs' zmx agents whose last turn is over: Claude reported a turn starting after the
   * line last sent to the role began to go out, and that turn ending after the run ended. Anything that
   * cannot be confirmed stays open (and listed) for a look. Before a kill the session's token must match
   * the spawn's; a kill whose outcome was not recorded (closing) is looked at again, never assumed.
   */
  /** Ticks overlap (a slow zmx); closing must not: a second pass waits for the one running. */
  private closeDoneZmxOnce(): Promise<void> {
    if (!this.zmxClosingPass) this.zmxClosingPass = this.closeDoneZmx().finally(() => { this.zmxClosingPass = undefined; });
    return this.zmxClosingPass;
  }

  private async closeDoneZmx(): Promise<void> {
    if (!this.zmx || this.off !== null || this.closing) return;
    const rows = this.store.openZmxCloses();
    if (!rows.length) return;
    let live: Map<string, SessionInfo>;
    try {
      live = new Map((await this.zmx.tree()).map((s) => [s.id, s]));
    } catch (e) {
      this.log(`zmx list: ${msg(e)}`);
      return;
    }
    for (const c of rows) {
      if (this.closing) return; // flowd is stopping: what is left is looked at on the next start
      const info = live.get(c.session);
      if (!info) { this.store.markZmxClose(c.session, "closed", undefined, this.now()); continue; } // gone already
      if (info.labels?.flows_spawn !== c.token) {
        // another session under that name, or one flowd cannot tell is its own: never touched
        this.store.markZmxClose(c.session, "skipped", undefined, this.now());
        this.log(`${c.run}: ${c.session} is not the session flowd made (its token differs): left open`);
        continue;
      }
      // closing too: a kill whose outcome was not recorded is redone only if the session is still the run's
      // and its turn still over; otherwise it goes back to waiting
      if (!this.zmxTurnOver(c)) {
        if (c.state === "closing") this.store.markZmxClose(c.session, "pending", undefined, this.now());
        continue;
      }
      this.store.markZmxClose(c.session, "closing", undefined, this.now());
      try {
        await this.zmx.close!(c.session);
        this.store.markZmxClose(c.session, "closed", undefined, this.now());
        this.log(`${c.run}: done; closed its agent in ${c.session}`);
      } catch (e) {
        const attempts = c.attempts + 1;
        this.store.markZmxClose(c.session, attempts >= 3 ? "failed" : "pending", attempts, this.now());
        this.log(`${c.run}: closing ${c.session} failed${attempts >= 3 ? ", left open" : ""}: ${msg(e)}`);
      }
    }
  }

  /** The done run's last turn in a zmx session is confirmed over (see closeDoneZmx), and quiet since. */
  private zmxTurnOver(c: { session: string; run: string; endEvent: number }): boolean {
    const run = this.store.getRun(c.run);
    if (!run || run.status !== "done") return false; // reopened: its own end decides again
    if (this.store.runBySession(c.session)) return false; // an open run holds it now
    const role = Object.keys(run.roles).find((r) => run.roles[r] === c.session);
    if (!role) return false;
    const bind = this.store.lastBindIn(c.run, c.session);
    if (!bind || bind.by !== "spawn") return false; // bound again in this run by hand
    if (this.store.runsHolding(c.session).some((id) => id !== c.run)) return false; // another run has it now
    if (this.store.unsentLines(c.run, role) > 0) return false;
    const line = this.store.lastSentLine(c.run, role);
    if (!line || line.fromEvent === null) return false; // sent before boundaries were kept: cannot confirm
    // the agent's own Claude, not a claude -p it runs (as the claude.status handler counts)
    const claude = this.store.sessionClaude(c.session);
    const signals = this.store.claudeStatuses(c.session, line.fromEvent).filter((s) => !claude || !s.claude || s.claude === claude);
    const started = signals.find((s) => s.event === "active");
    if (!started) return false;
    const ended = signals.find((s) => s.id > started.id && s.id > c.endEvent && (s.event === "completed" || s.event === "idle"));
    if (!ended) return false;
    const last = signals[signals.length - 1];
    if (last.event === "active" || last.event === "blocked") return false; // a turn after it runs now
    return this.now() - ended.ts >= (this.o.zmxQuietMs ?? 60_000);
  }

  /**
   * Asks the terminals which unannounced sessions are gone, without holding the tick: a hung `zmx list` or
   * `agtermctl tree` delays nothing else, and no second asking starts while one is out. close() does not
   * wait for an asking in flight; its late answer is dropped.
   */
  private startUnannounced(): void {
    if (this.unannounced || this.closing) return;
    this.unannounced = true;
    const asking = this.checkUnannounced().finally(() => { this.unannounced = false; });
    this.background(Promise.race([asking, this.stopping]));
  }

  /** The session `flow sidebar` made for the page, and since when. */
  private sidebarRow(): { session: string; since: number } | null {
    const v = this.store.setting("sidebar");
    return v === null ? null : JSON.parse(v);
  }

  /** What `flow sidebar` needs: its row, and the router's session with the name it goes by. */
  sidebar(): { row: string | null; router: { session: string; name: string } | null } {
    const row = this.sidebarRow()?.session ?? null;
    for (const run of this.store.openRuns()) {
      const p = this.defs.processes[run.process];
      if (!p?.inbox) continue;
      for (const [role, session] of Object.entries(run.roles)) {
        if (session) return { row, router: { session, name: renderTemplate(p.roles[role]?.name ?? "{{run.id}} {{role}}", { ...renderData(run), role }) } };
      }
    }
    return { row, router: null };
  }

  /** `flow sidebar` made a row: from now on its status is flowd's. Only a session in flowd's own agterm is taken. */
  async setSidebar(session: string): Promise<{ error?: string }> {
    if (!(await this.agterm.tree()).some((s) => s.id === session)) return { error: `flowd sees no session ${session} in its agterm` };
    if (this.store.runBySession(session)) return { error: `${session} is an agent's session` };
    if (this.sidebarRow()?.session !== session) this.store.setSetting("sidebar", JSON.stringify({ session, since: this.now() }));
    return {};
  }

  /**
   * The row's dot: a run waits for the person, or else a task ended that they have neither
   * accepted nor come to see since. Written only where the row shows something else, so it comes back after a restart
   * of either side.
   */
  private async lightRow(): Promise<void> {
    const at = this.sidebarRow();
    if (!at || !this.agterm.setStatus || this.lighting || this.closing) return;
    this.lighting = true;
    try {
      const row = (await this.agterm.tree()).find((s) => s.id === at.session);
      if (!row || this.closing) return;
      const fresh = () => {
        // only what the person asked for can be sent back with a remark
        const last = this.store.unaccepted(Object.keys(this.defs.processes).filter((p) => this.defs.processes[p].remark))[0];
        return last !== undefined && this.store.ending(last.id)!.at > Math.max(at.since, row.lastSelected ?? 0);
      };
      const want = this.store.openRuns().some((r) => this.needsYou(r)) ? "blocked" : fresh() ? "completed" : "idle";
      if ((row.status ?? "idle") !== want) await this.agterm.setStatus(at.session, want);
      this.logOnce("sidebar row", null);
    } catch (e) {
      if (!this.closing) this.logOnce("sidebar row", msg(e));
    } finally {
      this.lighting = false;
    }
  }

  async tickNow(): Promise<void> {
    await this.closeDoneZmxOnce();
    this.checkLinked();
    this.startUnannounced();
    this.background(Promise.race([this.lightRow(), this.stopping]));
    this.background(Promise.race([this.answerPrompts(), this.stopping]));
    await this.closeQuestions();
    this.watchReviews();
    this.background(this.callsNow());
    this.hibernate();
    this.background(Promise.race([this.closeLeftWindows(), this.stopping]));
    this.cardsOfLongTurns();
    return this.enqueue(async () => {
      for (const run of this.store.openRuns()) {
        if (run.status !== "running" && !(run.status === "needs-human" && run.reason === missingProcess(run.process))) continue;
        const res = step(run, { kind: "tick" }, this.ctxFor(run));
        if (res.error) continue;
        if (res.actions.length || JSON.stringify(res.run) !== JSON.stringify(run)) {
          this.commit(res);
          this.changed("runs");
        }
      }
    });
  }

  flush(): Promise<void> {
    if (!this.flushRun) this.flushRun = this.doFlush().finally(() => { this.flushRun = undefined; });
    return this.flushRun;
  }

  private async doFlush(): Promise<void> {
    const held = new Set<string>();
    const waiting = new Set<number>();
    try {
      await this.flushRows(held, waiting);
    } finally {
      for (const row of [...this.holds.keys()]) if (!waiting.has(row)) this.holds.delete(row);
      // a draft's clock runs only while a line waits behind it
      for (const s of [...this.drafts.keys()]) if (!held.has(s)) this.drafts.delete(s);
    }
    this.noteStuck();
  }

  /** Why the run stands still now, for run.stuck: a line that has waited LINE_HELD_MS, else an agent that has asked in its terminal for so long. */
  private stuckOf(run: RunState): Stuck | undefined {
    if (run.status !== "running") return undefined;
    const line = [...this.holds.values()].filter((h) => h.run === run.id && h.told)
      .sort((a, b) => Number(b.answer) - Number(a.answer) || a.since - b.since)[0];
    const cur = this.currentEntry(run);
    const session = cur?.kind === "agent" && run.entries[cur.id]?.status === "active" ? run.roles[cur.role!] : null;
    const asked = session && this.store.sessionStatus(session) === "blocked" ? this.store.sessionStatusAt(session) : null;
    const asks = asked !== null && this.now() - asked >= LINE_HELD_MS ? { role: cur!.role!, reason: "asks", since: asked, answer: false } : undefined;
    if (!line) return asks;
    // a line that came to an agent already asking is the same stop, not a new one to call about
    const since = asks && line.reason === "asks" && line.role === asks.role ? Math.min(line.since, asks.since) : line.since;
    return { role: line.role, reason: line.reason, since, answer: line.answer };
  }

  /** Brings every run's `stuck` up to date; it is kept with the run, so a restart neither loses it nor calls again. */
  private noteStuck(): void {
    if (this.closing) return;
    const differs = (run: RunState) => JSON.stringify(run.stuck ?? null) !== JSON.stringify(this.stuckOf(run) ?? null);
    if (!this.store.openRuns().some(differs)) return;
    void this.enqueue(async () => {
      for (const run of this.store.openRuns()) {
        if (!differs(run)) continue;
        await this.apply(run.id, { kind: "stuck", stuck: this.stuckOf(run) });
        this.changed("runs");
      }
    });
  }

  /**
   * A line is held back by input in `session`. An untouched preview of Claude Code's is left first (leavePreview). True
   * once a person's draft that stayed the same for draftClearMs
   * was cleared and the box read back empty or showing its suggestion: the line goes out now. Anything less sure
   * (no attributed reading, a suggestion or an unknown box, the caret not at the draft's end, a box that changed
   * under the keys) leaves the input alone and the line waiting. A sequence of plain Ctrl+U, each followed by a
   * fresh reading, not one atomic step: a key a person types in between is seen at the next reading at best.
   */
  private async handOver(run: RunState, row: OutboxRow, session: string): Promise<boolean> {
    const ms = this.o.draftClearMs ?? 600_000;
    const term = this.termOf(session);
    if (!ms || !term.inputBox) return false;
    const box = await term.inputBox(session).catch(() => null);
    if (!box || (box.state !== "draft" && box.state !== "preview")) { this.drafts.delete(session); return false; }
    const hash = draftHash(box);
    const now = this.now();
    const seen = this.drafts.get(session);
    if (!seen || seen.hash !== hash) {
      this.drafts.set(session, { hash, since: now, given: false }); // new, or touched: the clock starts again
      return false;
    }
    if (seen.given || now - seen.since < ms) return false;
    const waited = Math.round((now - seen.since) / 60_000);
    if (box.state === "preview") return this.leavePreview(run, row, session, seen, Boolean(box.leave), waited);
    if (!box.atEnd) {
      seen.given = true;
      this.log(`${run.id} ${row.role}: a draft untouched for ${waited} min in ${session} has the caret before its end; left alone, the line waits`);
      return false;
    }
    let cur: DraftBox = box;
    const most = Math.min(2 * box.rows.length + 2, 40);
    for (let i = 0; i < most; i++) {
      await term.press(session, "\x15"); // Ctrl+U: from the caret back to its row's start
      await new Promise((r) => setTimeout(r, this.o.draftKeyMs ?? 400));
      const next = await term.inputBox(session).catch(() => null);
      if (next && (next.state === "empty" || next.state === "placeholder")) {
        this.drafts.delete(session);
        this.log(`${run.id} ${row.role}: cleared a draft of ${box.rows.length} row(s) in ${session}, untouched for ${waited} min, with ${i + 1} Ctrl+U, for the waiting line`);
        return true;
      }
      if (!next || next.state !== "draft" || !next.atEnd || !shrankFromEnd(cur.rows, next.rows)) {
        // the person typed, or the box is not what the key leaves: stop; whatever is left stays theirs
        if (next?.state === "draft") this.drafts.set(session, { hash: draftHash(next), since: this.now(), given: true });
        else this.drafts.delete(session);
        this.log(`${run.id} ${row.role}: stopped clearing a draft in ${session} after ${i + 1} Ctrl+U (${next ? next.state === "draft" ? "it changed otherwise" : next.state : "unreadable"}); the line waits`);
        return false;
      }
      cur = next;
    }
    this.drafts.set(session, { hash: draftHash(cur), since: this.now(), given: true });
    this.log(`${run.id} ${row.role}: a draft in ${session} was not empty after ${most} Ctrl+U; the line waits`);
    return false;
  }

  /**
   * Claude Code's preview of a file has had the caret, untouched, for draftClearMs: one Escape puts it back into the
   * input box. True when that is free now. With a comment begun there Escape would throw it away: no key then.
   */
  private async leavePreview(run: RunState, row: OutboxRow, session: string, seen: { given: boolean }, leave: boolean, waited: number): Promise<boolean> {
    seen.given = true;
    const term = this.termOf(session);
    const said = `${run.id} ${row.role}: a file preview untouched for ${waited} min in ${session}`;
    if (!leave) {
      this.log(`${said} has a comment begun in it; left alone, the line waits`);
      return false;
    }
    await term.press(session, "\x1b");
    await new Promise((r) => setTimeout(r, this.o.draftKeyMs ?? 400));
    const next = await term.inputBox!(session).catch(() => null);
    const free = next?.state === "empty" || next?.state === "placeholder";
    this.log(`${said}: pressed Escape, ${free ? "the line goes out" : `the line waits (${next?.state ?? "unreadable"})`}`);
    if (free) this.drafts.delete(session);
    return free;
  }

  /**
   * A line that cannot go out now and why (`asks`: the agent waits for an answer in its terminal); once it has waited
   * LINE_HELD_MS the log says so and the run is stuck (noteStuck). A run already stuck over this role goes on from there:
   * flowd was restarted.
   */
  private noteHold(row: OutboxRow, session: string, reason: Hold | "asks"): void {
    const stuck = this.store.getRun(row.run_id)?.stuck; // read now: a turn may have ended it while the terminal was asked
    const before = stuck?.role === row.role && stuck.answer === row.person ? stuck : undefined;
    const h = this.holds.get(row.id) ?? { run: row.run_id, role: row.role, reason, since: before?.since ?? this.now(), told: Boolean(before), answer: row.person };
    const due = this.now() - h.since >= LINE_HELD_MS;
    if (due && !h.told) this.log(`${row.run_id} ${row.role}: a line has waited ${Math.round((this.now() - h.since) / 60_000)} min for ${session}: ${reason}`);
    this.holds.set(row.id, { ...h, reason, told: due });
  }

  private async flushRows(held: Set<string>, waiting: Set<number>): Promise<void> {
    for (const row of this.store.pendingOutbox()) {
      const run = this.store.getRun(row.run_id);
      // a done run still types its last session action (a final type or clear) into a live session
      const finished = run && TERMINAL.includes(run.status) && (run.status === "stopped" || row.entry_id || !run.roles[row.role]);
      if (!run || finished) { this.store.markSent(row.id, this.now()); continue; }
      // stale: the step moved on before its line went out, or was started again (retry, a new round) and
      // has a newer line of its own
      if (row.entry_id && (run.current !== row.entry_id || run.entries[row.entry_id]?.status !== "active" || (row.pass !== null && row.pass !== passOf(run, row.entry_id)))) {
        this.store.markSent(row.id, this.now());
        continue;
      }
      // a /clear for an agent that is gone: a new one starts clean anyway, and spawned with "/clear" as its
      // prompt it would be restored (agterm replays the command line) as a fresh, cleared agent
      if (!run.roles[row.role] && !row.entry_id && row.text === "/clear") { this.store.markSent(row.id, this.now()); continue; }
      const session = run.roles[row.role];
      // held, never spawned for; what a person wrote still reaches a live agent
      if ((run.status === "paused" || run.status === "needs-human") && !(row.person && session)) continue;
      if (!session) { await this.spawnFor(run, row); continue; }
      const busy = this.store.sessionStatus(session);
      if (busy === "active") continue; // mid-turn
      if (busy === "blocked") { // at a question of its own, a permission prompt
        waiting.add(row.id);
        this.noteHold(row, session, "asks");
        continue;
      }
      if (this.now() - (this.lastTyped.get(session) ?? -Infinity) < (this.o.gapMs ?? 2_000)) continue;
      try {
        const hold = await this.termOf(session).userInput(session);
        // it asked for the list too: one with the session, or none, starts the minute until it is taken for closed again
        if (hold !== "missing") this.missingSince.delete(session);
        if (hold) {
          // the line stays queued, retried on the next flush; a draft nobody touched for draftClearMs is cleared first
          const box = hold === "draft" || hold === "preview" || hold === "unclear";
          if (box) held.add(session); // anything else ends a draft's clock: it was not seen untouched all along
          if (!box || !(await this.handOver(run, row, session))) {
            waiting.add(row.id);
            this.noteHold(row, session, hold);
            continue;
          }
        }
        // agterm calls a session idle on any key in it, flowd's own too: a line typed into a dialog is lost, and its Enter answers it
        if (this.keying.has(session) || atDialog(await this.termOf(session).text(session)) || this.keying.has(session)) {
          waiting.add(row.id);
          this.noteHold(row, session, "asks");
          continue;
        }
        // before the line too: the agent's active may come before type() returns
        if (Object.values(run.entries).some((e) => e.wait && !e.wait.parked)) await this.enqueue(() => this.apply(run.id, { kind: "typing", role: row.role }));
        // set before the line goes out, not when it is marked sent: a turn quick enough to end before the
        // mark still comes after this (closing a done run's zmx agent needs that turn)
        this.store.setOutboxFrom(row.id, this.store.lastEventId());
        await this.termOf(session).type(session, this.lineFor(run, row));
        this.store.markSent(row.id, this.now());
        this.logOnce(`type into ${session}`, null);
        this.lastTyped.set(session, this.now());
        if (row.entry_id) void this.reportDelivered(row.run_id, row.entry_id, session);
      } catch (e) {
        // no proof the session is gone: the line stays queued, and the ticks tell whether the session is
        this.logOnce(`type into ${session}`, msg(e));
        waiting.add(row.id);
        this.noteHold(row, session, "unreachable");
      }
    }
  }

  /** A session in that workspace with that name that no open run has: one a lost spawn opened. */
  private async unboundSession(terminal: Terminal, workspace: string, name: string): Promise<string | undefined> {
    try {
      return (await terminal.tree()).find((s) => s.workspace === workspace && s.name === name && !this.store.runBySession(s.id))?.id;
    } catch {
      return undefined; // the terminal is unreachable: the spawn below fails and is retried
    }
  }

  /**
   * The line is in the session. An agent can report active before that is recorded, or before the session
   * is the role's: the engine passed over that status, and it stays active for the whole turn — hand it on,
   * or the start watch fires.
   */
  private async reportDelivered(run: string, entry: string | null, session: string): Promise<void> {
    if (entry) await this.submit({ type: "entry.delivered", run, entry, data: {}, source: "flowd" });
    if (this.store.sessionStatus(session) === "active") await this.submit({ type: "agterm.status", data: { session, status: "active" }, source: "flowd" });
  }

  private async spawnFor(run: RunState, row: OutboxRow): Promise<void> {
    const key = `${run.id}\u0000${row.role}`;
    if (this.spawning.has(key)) return;
    const p = this.defs.processes[run.process];
    const role = p?.roles[row.role];
    if (!p || !role) {
      this.store.markSent(row.id, this.now());
      await this.submit({ type: "role.failed", run: run.id, data: { role: row.role, reason: `role ${row.role} is not declared in ${run.process}` }, source: "flowd" });
      return;
    }
    this.spawning.add(key);
    let attempts = row.attempts + 1;
    try {
      const cwd = expandHome(renderTemplate(role.cwd ?? p.cwd, renderData(run)));
      const zmx = p.terminal === "zmx";
      const terminal = zmx ? this.termOf("zmx:") : this.agterm;
      // a zmx session's name is its id: one per spawn (the outbox row), so a respawn never types
      // into the old agent and a retry of the same spawn finds its session; zmx has no workspaces,
      // its sessions list as "zmx"
      const name = zmx ? zmxName(`flows-${run.id}-${row.role}-${row.id}`) : renderTemplate(role.name ?? "{{run.id}} {{role}}", { ...renderData(run), role: row.role });
      const workspace = zmx ? "zmx" : p.workspace ?? run.process;
      const window = zmx ? undefined : p.window;
      // who made a zmx session: a token in its labels and in the bind, checked before flowd ever closes it;
      // kept on the row, so a retry that takes over the same session knows it
      const token = zmx ? row.spawnToken ?? randomBytes(12).toString("hex") : undefined;
      if (zmx && !row.spawnToken) this.store.setSpawnToken(row.id, token!);
      const labels = zmx ? { run: run.id.replace("#", "."), role: row.role, flows_spawn: token! } : undefined;
      // an earlier attempt may have opened the session and lost the answer (flowd died, the socket
      // broke): take that session rather than start the agent twice
      const opened = row.attempts > 0 && !role.beside ? await this.unboundSession(terminal, workspace, name) : undefined;
      attempts = this.store.bumpOutbox(row.id); // counted before spawning, so a crash right after is known
      this.store.setOutboxFrom(row.id, this.store.lastEventId()); // the prompt goes out with the spawn
      // a sleeping role (hibernate) wakes into its own conversation, where it left off
      const asleep = run.asleep?.[row.role];
      const spawn = asleep ? resumeSpawn(role.spawn, asleep.agent, asleep.conversation) : agentSpawn(role.spawn);
      const session = opened ?? (role.beside
        ? await this.spawnBeside(run, row.role, role.beside, { cwd, spawn: agentSpawn(role.spawn), prompt: this.lineFor(run, row), workspace, window, name })
        : await terminal.spawn({ cwd: asleep?.cwd || cwd, spawn, prompt: this.lineFor(run, row), workspace, window, name, labels }));
      if (asleep) this.log(`${run.id} ${row.role}: woke ${asleep.agent} conversation ${asleep.conversation} in ${session}`);
      this.store.markSent(row.id, this.now());
      this.lastTyped.set(session, this.now() + (this.o.spawnGraceMs ?? 15_000));
      await this.submit({ type: "role.bind", run: run.id, data: { role: row.role, session, by: "spawn", ...(token ? { token } : {}), ...(opened && !zmx ? { found: true } : {}) }, source: "flowd" });
      await this.reportDelivered(run.id, row.entry_id, session);
      // an agent may stop on a screen before it reads the first line (Claude's and Codex's folder
      // trust, Codex's update notice): answer it, beside delivery so other sessions are not held up
      // — whatever spawned it: a step's line, or a `do: type` (often empty, just to start the agent)
      this.watchStartScreens(run.id, row.entry_id, session, cwd, role.spawn);
    } catch (e) {
      this.log(`spawn ${run.id} ${row.role}: ${msg(e)}`);
      if (attempts >= 3) {
        this.store.markSent(row.id, this.now());
        await this.submit({ type: "role.failed", run: run.id, data: { role: row.role, reason: `spawn failed: ${msg(e)}` }, source: "flowd" });
      }
    } finally {
      this.spawning.delete(key);
    }
  }

  /**
   * A role beside another runs in the split pane of that role's session. When that session is not
   * up yet, its agent is started first with no line: it gets its own step line when its step comes.
   */
  private async spawnBeside(run: RunState, role: string, host: string, o: SpawnOpts): Promise<string> {
    if (!this.agterm.spawnBeside) throw new Error("this terminal has no split panes");
    let session = run.roles[host];
    if (!session) {
      const p = this.defs.processes[run.process]!;
      const h = p.roles[host];
      const cwd = expandHome(renderTemplate(h.cwd ?? p.cwd, renderData(run)));
      const name = renderTemplate(h.name ?? "{{run.id}} {{role}}", { ...renderData(run), role: host });
      session = await this.agterm.spawn({ cwd, spawn: agentSpawn(h.spawn), prompt: "", workspace: o.workspace, window: o.window, name });
      this.lastTyped.set(session, this.now() + (this.o.spawnGraceMs ?? 15_000));
      await this.submit({ type: "role.bind", run: run.id, data: { role: host, session, by: "spawn" }, source: "flowd" });
      this.log(`${run.id}: started ${host} in ${session} for ${role} to run beside`);
      this.watchStartScreens(run.id, null, session, cwd, h.spawn);
    }
    return this.agterm.spawnBeside(o, session);
  }

  /** Every agent flowd spawns, whatever for: a Claude in an untrusted folder, and any Codex. */
  private watchStartScreens(run: string, entry: string | null, session: string, cwd: string, spawn: string): void {
    const agent = agentOf(spawn);
    if (agent === "other") return;
    const trust = agent === "claude" ? !this.claudeTrusts(cwd) : !this.codexTrusts(cwd);
    if (trust || agent === "codex") this.background(this.answerStartScreens(run, entry, session, cwd, agent, trust));
  }

  /**
   * Screens an agent shows before it reads its first line, answered so it starts unattended:
   * - Codex's "Update available": Esc, its skip (the user's choice: flowd never updates Codex);
   * - the folder-trust question, when the folder is not trusted yet: the process spawned an agent
   *   into it, so it trusts it. Claude starts on "No, exit" (Down, then Enter once "Yes, I trust
   *   this folder" is selected), Codex on "Trust and continue" (Enter). Never writes their configs;
   * - Codex's "Hooks need review", new or changed hooks: "Trust all and continue" (the user's choice).
   */
  private async answerStartScreens(run: string, entry: string | null, session: string, cwd: string, agent: "claude" | "codex", trust: boolean): Promise<void> {
    const pause = () => new Promise((r) => setTimeout(r, this.o.trustPollMs ?? 1_000));
    const d: StartQuestion = agent === "claude"
      ? { who: "Claude Code", about: cwd, marker: "Yes,Itrustthisfolder", yes: /❯(\d+\.)?Yes,Itrustthisfolder/, choice: "Yes, I trust this folder", down: true }
      : { who: "Codex", about: cwd, marker: "Trustthisfolder?", yes: /›1\.Trustandcontinue/, choice: "Trust and continue", down: false };
    const hooks: StartQuestion = { who: "Codex", about: "its hooks", marker: "Hooksneedreview", yes: /›2\.Trustallandcontinue/, choice: "Trust all and continue", down: true };
    // matched with whitespace and box lines taken out: in a narrow pane (a split) a screen wraps
    // nearly a word per line, and a soft wrap can split a word
    const read = async () => (await this.termOf(session).text(session)).replace(/[\s\u2500-\u257f]+/g, "");
    const isUpdate = (screen: string) => agent === "codex" && screen.includes("Updateavailable") && screen.includes("escskip");
    // a spawn for a step stops that step; one for a `do: type` stops the run where it stands now
    const stop = async (q: StartQuestion, why: string) => {
      const at = entry ?? this.store.getRun(run)?.current;
      const reason = `${at ?? run}: ${q.who} asks whether to trust ${q.about} and flowd could not ${why} — open the session and choose "${q.choice}"`;
      if (at) await this.submit({ type: "entry.start-blocked", run, entry: at, source: "flowd", data: { reason } });
      else this.log(reason);
    };
    let asking: StartQuestion | null = trust ? d : null; // the question an error below leaves unanswered
    try {
      let skipped = false;
      let unread: unknown; // the last read that failed: a session just made is not realized for a moment
      for (let i = 0; i < 30; i++) {
        if (i) await pause();
        let screen: string;
        try {
          screen = await read();
          unread = undefined;
        } catch (e) {
          unread = e;
          continue;
        }
        if (!skipped && isUpdate(screen)) {
          await this.termOf(session).press(session, "\x1b");
          this.log(`skipped Codex's update screen in ${session}`);
          skipped = true;
          continue;
        }
        if (asking === d && screen.includes(d.marker)) {
          if (!await this.answerTrust(session, d, screen, read, pause, stop) || agent === "claude") return;
          asking = null;
          continue;
        }
        // the last screen Codex can show; until then it may still come, so the looks go on
        if (agent === "codex" && screen.includes(hooks.marker) && screen.includes(hooks.choice.replace(/ /g, ""))) {
          asking = hooks;
          await this.answerTrust(session, hooks, screen, read, pause, stop);
          return;
        }
      }
      if (unread) throw unread;
      // no dialog: the start watchdog covers any other hang
    } catch (e) {
      if (asking) await stop(asking, `answer it (${msg(e)})`);
      else this.log(`${run}: reading ${session}'s first screen: ${msg(e)}`);
    }
  }

  /** Selects the question's "yes" and presses Enter; false when it could not, and the run was stopped. */
  private async answerTrust(session: string, d: StartQuestion, screen: string,
    read: () => Promise<string>, pause: () => Promise<unknown>, stop: (q: StartQuestion, why: string) => Promise<unknown>): Promise<boolean> {
    // a dialog just drawn may not take keys yet (seen live: one Down, the selection stayed): try again
    for (let i = 0; i < 5 && !d.yes.test(screen) && d.down; i++) {
      await this.termOf(session).press(session, "\x1b[B");
      await pause();
      screen = await read();
    }
    if (!d.yes.test(screen)) {
      await stop(d, "select it");
      return false;
    }
    await this.termOf(session).press(session, "\r");
    this.log(`answered ${d.who}'s trust question about ${d.about} in ${session}`);
    return true;
  }

  /**
   * The agent of a task on autopilot that stands at a question of its own in its terminal now. `keyed`: flowd has pressed a
   * key there, and agterm takes any key for the person's answer and calls the session idle.
   */
  private askingAgent(id: string, keyed = false): Asking | undefined {
    const run = this.store.getRun(id);
    if (!run || this.closing || this.off !== null || run.status !== "running" || !this.onAutopilot(run)) return undefined;
    const cur = this.currentEntry(run);
    if (cur?.kind !== "agent" || !cur.role || run.entries[cur.id]?.status !== "active") return undefined;
    const session = run.roles[cur.role];
    if (!session || agentOf(this.defs.processes[run.process]?.roles[cur.role]?.spawn ?? "") !== "claude") return undefined;
    const status = this.store.sessionStatus(session);
    if (status !== "blocked" && !(keyed && status === "idle")) return undefined;
    return { entry: cur.id, pass: passOf(run, cur.id), role: cur.role, session };
  }

  /**
   * On autopilot Claude Code's own question before an MCP tool runs gets its answer here: no hook can give it. Reading is allowed
   * (src/prompts.ts); for anything else a model says whether the person asked for it (src/asked.ts). Looked for on every tick,
   * since a second question right after the first comes with no event. One pass at a time.
   */
  private async answerPrompts(): Promise<void> {
    if (this.answering) return;
    this.answering = true;
    try {
      await Promise.all(this.store.openRuns().map((r) => this.answerPrompt(r.id).catch((e) => this.log(`${r.id}: answering Claude Code's question: ${msg(e)}`))));
    } finally {
      this.answering = false;
    }
  }

  private async answerPrompt(run: string): Promise<void> {
    const at = this.askingAgent(run);
    if (!at) return;
    const { session } = at;
    const read = async () => toolPrompt(await this.termOf(session).text(session));
    const pause = () => new Promise((r) => setTimeout(r, this.o.trustPollMs ?? 1_000));
    const seen = await read();
    const left = this.leftPrompts.get(session);
    if (seen && left?.key === seen.key && (left.said === undefined || left.said === this.saidKey(run))) return;
    this.leftPrompts.delete(session);
    if (!seen) this.checks.delete(session);
    if (!seen?.answer) return;
    const said = this.saidKey(run), checked = seen.answer === "check";
    // asked again before every key: meanwhile the step may have moved on, the person taken over, or taken back what they asked for
    let keyed = false;
    const still = () => JSON.stringify(this.askingAgent(run, keyed)) === JSON.stringify(at) && (!checked || this.saidKey(run) === said);
    const want = seen.answer === "check" ? this.checkedAnswer(run, at, seen, said) : seen.answer;
    if (!want) return;
    const press = async (key: string) => { keyed = true; await this.termOf(session).press(session, key); };
    this.keying.add(session);
    try {
      await this.pressAnswer(run, at, seen, want, { checked, read, pause, press, still });
    } finally {
      // left with the dialog still there after a key of flowd's: it waits for the person, whatever agterm made of that key
      try {
        if (keyed) {
          await pause();
          const there = await this.termOf(session).text(session).then(atDialog, () => false); // also one that is not flowd's to answer
          if (there && !this.closing && this.store.sessionStatus(session) === "idle") await this.submit({ type: "agterm.status", data: { session, status: "blocked" }, source: "flowd" });
        }
      } finally {
        this.keying.delete(session);
      }
    }
  }

  /** Moves to the answer and presses Enter, each key only after the dialog was read again. */
  private async pressAnswer(run: string, at: Asking, first: ToolPrompt, want: "yes" | "no",
    o: { checked: boolean; read: () => Promise<ToolPrompt | null>; pause: () => Promise<unknown>; press: (key: string) => Promise<void>; still: () => boolean }): Promise<void> {
    const { session } = at, { checked, read, pause, press, still } = o;
    let seen: ToolPrompt | null = first, moved = false;
    for (let i = 0; i < 3; i++) {
      await pause();
      const p: ToolPrompt | null = await read();
      // not the same twice: it is being drawn, or somebody is at it; the next tick looks again
      if (p?.key !== seen?.key || !p || !still()) return;
      if (moved ? p.selected !== p.first && p.selected !== want : p.selected !== p.first || p.selected !== seen?.selected) return; // the person moved it
      if (p.selected !== want) {
        await press("\x1b[B"); // from either line to the other one
        moved = true;
        await pause();
        seen = await read();
        if (seen?.key !== p.key || !still()) return;
        if (seen.selected !== want) continue; // the key was lost: Enter would give the other answer
      }
      const once = checked && want === "yes";
      if (once) {
        // all before the key, since the terminal may fail after it was taken: the next check knows of this Yes, and this dialog gets no other
        this.keepPrompt(run, at, p, want);
        this.checks.delete(session);
        this.leftPrompts.set(session, { key: p.key });
      }
      await press("\r");
      await pause();
      seen = await read();
      if (seen?.key === p.key) {
        if (!once) continue; // not taken, or the same question once more: the answer is the same
        // a lost key, or the same call again, which may be a second payment: nobody can tell, so no second Enter
        this.log(`${run} ${at.role}: the same question is in ${session} after a Yes; left to the person`);
        return;
      }
      this.checks.delete(session);
      this.leftPrompts.delete(session);
      if (!once) this.keepPrompt(run, at, p, want);
      if (want === "no") await this.refused(run, at, p, still);
      return;
    }
    if (seen) this.leftPrompts.set(session, { key: seen.key });
    this.log(`${run} ${at.role}: Claude Code's question in ${session} took no answer; left to the person`);
  }

  /** Everything the person wrote for the run's task, as one string to compare. */
  private saidKey(run: string): string { return JSON.stringify(this.saidFor(run)); }

  private saidFor(id: string): { ts: number; text: string }[] {
    const run = this.store.getRun(id);
    if (!run) return [];
    const root = this.rootOf(run).id;
    return this.store.said(root, (r) => { const x = r === root ? run : this.store.getRun(r); return x !== null && this.rootOf(x).id === root; });
  }

  /** What the check of this very dialog said; undefined: not yet. Started here, beside the tick; it looks at the dialogs again when it is done. */
  private checkedAnswer(run: string, at: Asking, p: ToolPrompt, said: string): "yes" | "no" | undefined {
    const of = JSON.stringify([at, p.key, said]);
    const had = this.checks.get(at.session);
    if (had?.of === of) return had.answer;
    const words = this.saidFor(run);
    const leave = (why: string) => {
      this.leftPrompts.set(at.session, { key: p.key, said });
      this.log(`${run} ${at.role}: "${p.tool}" in ${at.session} is left to the person: ${why}`);
    };
    if (!words.length) { leave("flowd has no words of theirs for this task"); return undefined; }
    const check: { of: string; answer?: "yes" | "no" } = { of };
    this.checks.set(at.session, check);
    const time = (ts: number) => new Date(ts).toISOString();
    const input: AskedInput = {
      request: words.map((w) => ({ at: time(w.ts), text: w.text })),
      allowed: this.store.prompts(this.rootOf(this.store.getRun(run)!).id).flatMap((x) => (x.call && x.answer === "yes" ? [{ at: time(x.ts), call: x.call }] : [])),
      call: p.call,
    };
    this.background((async () => {
      let answer: "yes" | "no" | null = null, why = "it is not clear whether they asked for it";
      try { answer = parseVerdict(await this.askedPool.run(this.o.askedCommand ?? ASKED_COMMAND, JSON.stringify(input))); } catch (e) { why = msg(e); }
      if (this.closing || this.checks.get(at.session) !== check) return;
      if (answer) check.answer = answer;
      else { this.checks.delete(at.session); leave(why); }
      if (answer) await Promise.race([this.answerPrompts(), this.stopping]);
    })());
    return undefined;
  }

  /** Kept for the task's report, and for its next check. */
  private keepPrompt(id: string, at: Asking, p: ToolPrompt, answer: "yes" | "no"): void {
    const run = this.store.getRun(id);
    if (!run) return;
    this.store.markProcessed(this.store.addEvent({ type: "run.prompt", run: this.rootOf(run).id, source: "flowd",
      data: { in: id, role: at.role, tool: p.tool, answer, ...(p.answer === "check" ? { call: p.call } : {}) } }, this.now()));
    this.changed("runs");
  }

  /** After a No: the agent is told to go on without it, and a session that does not say its turn is over is watched until it is. */
  private async refused(id: string, at: Asking, p: ToolPrompt, still: () => boolean): Promise<void> {
    const { session } = at, now = this.store.getRun(id);
    // the step moved on, or another agent has it: the line would not be about its work
    if (now && now.current === at.entry && passOf(now, at.entry) === at.pass && now.roles[at.role] === session) {
      this.store.enqueue(id, at.role, `▶ flow: nobody is asked on autopilot, so flowd answered No to "${p.tool}": what the person wrote for this task does not ask for it. `
        + "Do not look for another way to do it. Go on with the step without it, and name it in the task's report.", at.entry, this.now(), false, at.pass);
      void this.flush(); // it waits for the turn's end
    }
    // agterm says itself that the turn is over; a zmx session has no hook for it, so its input box has to be seen back
    for (let n = 0; session.startsWith("zmx:") && n < 10 && still(); n++) {
      const screen = await this.termOf(session).text(session);
      if (toolPrompt(screen)) return;
      if (composerText(screen) !== null && still()) await this.submit({ type: "agterm.status", data: { session, status: "idle" }, source: "flowd" });
      else await new Promise((r) => setTimeout(r, this.o.trustPollMs ?? 1_000));
    }
  }

  /** A shell entry: run the command as written, the run in its environment; report how it ended. */
  private runShell(run: string, entry: string, command: string, cwd: string, env: Record<string, string>, timeoutMs: number): Promise<void> {
    const [bin, ...args] = this.o.shell ?? ["/bin/zsh", "-lc"];
    return new Promise((resolve) => {
      let timedOut = false;
      // its own process group, so a timeout or a restart ends what the command started too, not
      // only the shell: a compound command's children would run on (and hold the output open)
      const child = spawn(bin, [...args, command], { cwd: expandHome(cwd), env: { ...process.env, ...env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
      const stdout: string[] = [], stderr: string[] = [];
      let size = 0;
      const take = (into: string[]) => (b: Buffer) => { if ((size += b.length) < 16 * 1024 * 1024) into.push(String(b)); };
      child.stdout!.on("data", take(stdout));
      child.stderr!.on("data", take(stderr));
      const timer = setTimeout(() => { timedOut = true; killGroup(child); }, timeoutMs);
      let ended = false;
      const end = (code: number | null, error?: Error) => {
        if (ended) return; // a spawn error may be followed by close
        ended = true;
        clearTimeout(timer);
        this.children.delete(child);
        if (this.closing) return resolve(); // cut off by shutdown: the next start fails the entry
        const out = stdout.join("").trim();
        let outcome: "done" | "failed" = "done";
        let note = out.split("\n").pop() || "exit 0";
        if (code !== 0 || error) {
          outcome = "failed";
          note = timedOut ? `timed out after ${formatDuration(timeoutMs)}`
            : `exit ${code ?? 1}: ${(stderr.join("").trim() || out || error?.message || "killed").slice(-500)}`;
        }
        resolve(this.submit({ type: "entry.report", data: { run, entry, outcome, note: note.slice(0, 500), by: "system" }, source: "flowd" }).then(() => undefined));
      };
      child.on("error", (e) => end(null, e));
      child.on("close", (code) => end(code));
      this.children.add(child);
    });
  }

  private claudeDir(): string {
    return this.o.claudeDir ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
  }

  /**
   * A step line as the role's agent gets it: the step's skills named in it (`/name`, `$name` for
   * Codex), so they reach the agent as the person's words, not inside `flow show`'s output.
   */
  private lineFor(run: RunState, row: OutboxRow): string {
    const p = this.defs.processes[run.process];
    const entry = row.entry_id ? p?.entries.find((e) => e.id === row.entry_id) : undefined;
    const role = p?.roles[row.role];
    if (!role || !row.text.startsWith("▶ flow: step ")) return row.text;
    const refs = lineSkills(entry?.step ? this.defs.steps[entry.step]?.skills ?? [] : [], agentOf(role.spawn));
    return refs.length ? `${row.text} · skills for this step: ${refs.join(" ")} (follow them)` : row.text;
  }

  private codexDir(): string {
    return this.o.codexDir ?? process.env.CODEX_HOME ?? join(homedir(), ".codex");
  }

  /** Read-only, like claudeTrusts: Codex keeps `[projects."<path>"]` with `trust_level = "trusted"` in config.toml. */
  private codexTrusts(cwd: string): boolean {
    let toml: string;
    try {
      toml = readFileSync(join(this.codexDir(), "config.toml"), "utf8");
    } catch {
      return true;
    }
    let real = cwd;
    try { real = realpathSync(cwd); } catch { /* not there yet */ }
    const trusted = new Set<string>();
    let table: string | null = null;
    for (const line of toml.split("\n")) {
      const head = /^\s*\[(.*)\]\s*$/.exec(line);
      if (head) { table = /^projects\."(.*)"$/.exec(head[1].trim())?.[1] ?? null; continue; }
      if (table !== null && /^\s*trust_level\s*=\s*"trusted"/.test(line)) trusted.add(table);
    }
    return trusted.has(cwd) || trusted.has(real);
  }

  /** Read-only. No config, or one that cannot be read, is no reason to stop a run. */
  private claudeTrusts(cwd: string): boolean {
    const path = this.o.claudeConfig ?? join(process.env.CLAUDE_CONFIG_DIR ?? homedir(), ".claude.json");
    let projects: Record<string, { hasTrustDialogAccepted?: boolean }>;
    try {
      projects = JSON.parse(readFileSync(path, "utf8")).projects ?? {};
    } catch {
      return true;
    }
    let real = cwd;
    try {
      real = realpathSync(cwd);
    } catch {
      // a folder that does not exist yet: compare the path as written
    }
    return [cwd, real].some((p) => projects[p]?.hasTrustDialogAccepted === true);
  }

  show(q: { session?: string; run?: string; entry?: string }): { text: string } | { error: string } {
    const t = this.resolveTarget(q as Dict);
    if ("error" in t) return t;
    const run = this.store.getRun(t.run);
    const entry = run ? this.defs.processes[run.process]?.entries.find((x) => x.id === t.entry) : undefined;
    if (!run || !entry) return { error: `no step ${t.entry} in ${t.run}` };
    if (entry.kind !== "agent" && entry.kind !== "human") return { error: `${entry.id} is a ${entry.kind} step; it has no prompt` };
    let prompt: string;
    try {
      prompt = renderPrompt(run, entry, this.defs);
    } catch (e) {
      return { error: msg(e) };
    }
    const s = run.entries[entry.id];
    const lines = [`flow · ${run.id} · iteration ${run.iteration} · step ${entry.id} (role ${entry.role}) · ${s?.status ?? "pending"}`];
    if (s?.wait) lines.push(`waiting since ${new Date(s.wait.since).toISOString()}: ${s.wait.note}`);
    if (s?.event) lines.push(`woken by: ${s.event.type}${s.event.outcome ? ` ${s.event.outcome}` : ""} ${JSON.stringify(s.event.data)}`);
    const vars = Object.entries(run.vars);
    if (vars.length) lines.push(`vars: ${vars.map(([k, v]) => `${k}=${v}`).join("  ")}`);
    if (this.onAutopilot(run)) lines.push(`autopilot: on. The person is not asked anything. ${ALONE}`);
    // after the switch is off again too: what was allowed stays allowed, and the report names it
    const prompts = this.store.prompts(this.rootOf(run).id);
    if (prompts.length) lines.push("answered without the person, for the task's report (Claude Code asked before these tools ran):", ...prompts.map((p) => `- ${new Date(p.ts).toISOString()} ${p.tool}: ${p.answer === "yes" ? "allowed" : "refused"}`));
    const skills = entry.step ? this.defs.steps[entry.step]?.skills ?? [] : [];
    if (skills.length) lines.push(`skills: ${skills.join(", ")} (they came with the step's line; load any you do not have yet)`);
    lines.push("", prompt, "", entry.kind === "human"
      ? `Close it in the UI or with \`flow done --human --run ${shq(run.id)} --step ${entry.id}\``
      : "Report: `flow done [--note …] [--evidence URL]` · `flow failed --note …` · `flow set key=value` · ending your turn to wait on purpose: `flow wait --note …`");
    return { text: lines.join("\n") };
  }

  /** A step's prompt in another language, for the person reading the process (the agent still gets the original). */
  /** (Re)starts the wait before steps are translated ahead; a later change restarts it. */
  private scheduleWarm(ms: number): void {
    if (!this.o.pretranslate?.length || this.closing) return;
    clearTimeout(this.warmTimer);
    this.warmTimer = setTimeout(() => void this.warm(), ms);
    this.warmTimer.unref();
  }

  /**
   * Translates every step's summary, then every prompt, not yet cached, one at a time and only while no requested
   * translation runs or waits, then drops the cached ones no prompt uses any more. Stops at the
   * first failure (not logged in, a model gone): the next change or restart tries again.
   */
  private async warm(): Promise<void> {
    if (this.warming) { this.warmAgain = true; return; }
    this.warming = true;
    const idle = Math.max(1, Math.round((this.o.pretranslateDelayMs ?? 60_000) / 12));
    try {
      const steps = Object.values(this.defs.steps);
      const summaries = steps.flatMap((s) => LANGS.map((lang) => ({ body: s.summary, lang })));
      const all = [...summaries, ...steps.flatMap((s) => (this.o.pretranslate ?? []).map((lang) => ({ body: s.body, lang })))];
      for (const t of all) {
        if (writtenIn(t.body, t.lang)) continue;
        while (this.translator.busy && !this.closing) await new Promise((r) => setTimeout(r, idle));
        if (this.closing) return;
        if (this.translator.isCached(t.body, t.lang)) continue;
        try {
          await this.translator.translate(t.body, t.lang);
          if (summaries.includes(t)) this.changed("runs");
        } catch (e) {
          if (!this.closing) this.log(`translating steps ahead stopped: ${msg(e)}`);
          return;
        }
      }
      // a button may have asked for another language: those stay while their prompt is unchanged
      if (!this.warmAgain) this.translator.prune(Object.values(this.defs.steps).flatMap((s) => ["ru", "en", ...(this.o.pretranslate ?? [])].flatMap((lang) => [{ body: s.body, lang }, { body: s.summary, lang }])));
    } finally {
      this.warming = false;
      if (this.warmAgain) { this.warmAgain = false; this.scheduleWarm(this.o.pretranslateDelayMs ?? 60_000); }
    }
  }

  /** A step's summary in the languages it was translated into so far. */
  summariesOf(id: string | null | undefined): Record<string, string> {
    const text = id ? this.defs.steps[id]?.summary : undefined;
    if (!text) return {};
    return Object.fromEntries(LANGS.flatMap((lang) => {
      const tr = this.translator.cached(text, lang)?.trim();
      return tr ? [[lang, tr]] : [];
    }));
  }

  async translateStep(id: string, lang: unknown): Promise<{ text: string } | { error: string; status: number }> {
    if (lang !== "ru" && lang !== "en") return { error: "lang must be ru or en", status: 400 };
    const s = Object.hasOwn(this.defs.steps, id) ? this.defs.steps[id] : undefined;
    if (!s) return { error: `no step ${id}`, status: 404 };
    try {
      return { text: await this.translator.translate(s.body, lang) };
    } catch (e) {
      return { error: `${(e as Error).message}\nThe original text is still there.`, status: 502 };
    }
  }

  preview(body: string, runId?: string): { text: string } | { error: string } {
    const run = runId ? this.store.getRun(runId) : null;
    const data = run ? renderData(run, run.current ? run.entries[run.current]?.event : undefined) : {};
    try {
      return { text: renderTemplate(body, data) };
    } catch (e) {
      return { error: msg(e) };
    }
  }

  private queueOf(run: RunState): { position: number; open: number; max: number } {
    const runs = this.store.openRuns().filter((r) => r.process === run.process);
    const p = this.defs.processes[run.process];
    const cap = p ? this.capacity(p, runs) : { open: runs.filter((r) => r.status !== "queued").length, max: 0 };
    return { position: runs.filter((r) => r.status === "queued").findIndex((r) => r.id === run.id) + 1, open: cap.open, max: cap.max };
  }

  /**
   * Whether a process can start another run: its open runs against max_runs and, with max_working, its
   * working ones against that. `open` and `max` are those of the limit people set (working with max_working).
   */
  private capacity(p: Process, runs: RunState[]): { full: boolean; open: number; max: number } {
    const open = runs.filter((r) => r.status !== "queued");
    if (p.maxWorking === undefined) return { full: open.length >= p.maxRuns, open: open.length, max: p.maxRuns };
    const working = open.filter((r) => !this.parked(r)).length;
    return { full: open.length >= p.maxRuns || working >= p.maxWorking, open: working, max: p.maxWorking };
  }

  /**
   * A run nobody works on now: it waits on an event, a hold, a pause entry, a nested run, the person (a
   * human step, flow wait --human, stopped for them, paused). An agent's plain flow wait still counts:
   * its job runs.
   */
  private parked(run: RunState): boolean {
    if (run.status !== "running") return true;
    const cur = this.currentEntry(run);
    const s = cur ? run.entries[cur.id] : undefined;
    return !cur || cur.kind === "human" || cur.kind === "inner" || s?.status === "waiting" || s?.wait?.human === true;
  }

  /** What a person calls the run: see runName. */
  nameOf(run: RunState): string {
    return runName(run, this.defs.processes[run.process]?.label, this.store.runTimes(run.id)?.created ?? this.now());
  }

  private finishedOf(run: RunState, p: Process | undefined): RunSummary["finished"] {
    const e = p?.remark && !run.parent && run.status === "done" ? this.store.ending(run.id) : null;
    if (!e) return null;
    const last = p!.entries.filter((x) => x.kind === "agent" && run.entries[x.id]?.status === "done")
      .map((x) => run.entries[x.id]).sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0];
    return { ending: e.id, at: e.at, accepted: e.accepted, report: last?.note ?? null };
  }

  runSummary(run: RunState): RunSummary {
    const p = this.defs.processes[run.process];
    const cur = run.current ? p?.entries.find((x) => x.id === run.current) : undefined;
    const s = cur ? run.entries[cur.id] : undefined;
    const times = this.store.runTimes(run.id);
    const stuck = this.stuckNow(run);
    return {
      id: run.id, name: this.nameOf(run), label: p?.label ?? run.process, labels: p?.labels ?? null, process: run.process, asleep: Object.keys(run.asleep ?? {}), iteration: run.iteration, status: run.status, pausedBy: run.pausedBy ?? null, reason: run.reason ?? null,
      current: run.current, currentStatus: s?.status ?? null, currentKind: cur?.kind ?? null, currentAttempt: s?.attempts ?? null,
      waitingOn: s?.status === "waiting" && !s.queued ? cur?.waitFor?.on ?? null : null,
      roles: run.roles, vars: run.vars,
      needsYou: this.needsYou(run),
      agentWait: s?.wait ? { note: s.wait.note, human: s.wait.human, since: s.wait.since } : null,
      waitUntil: cur?.kind === "delay" && s?.status === "waiting" && s.startedAt !== undefined && !s.queued ? s.startedAt + cur.delayMs! : null,
      card: this.cards.card(run.id), said: this.cards.said(run.id),
      review: this.store.openReviews().find((r) => r.run === run.id && r.entry === run.current && r.iteration === run.iteration)?.id ?? null,
      parent: run.parent?.run ?? null, child: s?.child ?? null,
      heldBy: s?.queued ? { hold: s.queued.hold, run: this.holders()[s.queued.hold] ?? null } : null,
      lineHeld: stuck ? { role: stuck.role, reason: stuck.reason, since: stuck.since } : null,
      queue: run.status === "queued" ? this.queueOf(run) : null,
      finished: this.finishedOf(run, p),
      returned: run.returned ?? null,
      inbox: p?.inbox ?? false,
      agents: p ? Object.fromEntries(Object.entries(p.roles).map(([n, r]) => [n, agentOf(r.spawn)])) : {},
      resumable: p && p.terminal !== "zmx" ? Object.keys(p.roles).filter((r) => agentOf(p.roles[r].spawn) !== "other"
        && (!p.restore || (!p.roles[r].beside && !run.parent && Boolean(run.roles[r] || run.asleep?.[r] || this.store.lastSession(run.id, r))))) : [],
      autopilot: this.isTask(run) && !TERMINAL.includes(run.status) ? this.onAutopilot(run) : null,
      restores: Boolean(p?.restore),
      created: times?.created ?? 0, updated: times?.updated ?? 0,
      plan: (p?.entries ?? []).map((e) => {
        const st = run.entries[e.id];
        return {
          id: e.id, kind: e.kind, role: e.role ?? null, detour: e.detour, waitFor: e.waitFor?.on ?? null,
          status: st?.status ?? "pending", step: e.step ?? null,
          summary: e.step ? this.defs.steps[e.step]?.summary ?? null : null, summaries: this.summariesOf(e.step), do: e.do ?? null,
          startedAt: st?.startedAt ?? null, note: st?.note ?? null, onFail: e.onFail, after: e.after ?? null,
          waitMs: e.delayMs ?? null, sh: e.sh ?? null, child: st?.child ?? null,
        };
      }),
    };
  }

  /**
   * Brings back a role's Claude conversation once its session is gone (the run's last step closed
   * it): a new agterm session where it ran, `<spawn> --resume <id>`. The run itself does not change.
   */
  /** The role's Claude or Codex conversation on disk, found by the run's step lines in it. */
  private async conversationOf(run: RunState, role: string, agent: "claude" | "codex"): Promise<{ id: string; cwd: string } | null> {
    const p = this.defs.processes[run.process];
    const entries = (p?.entries ?? []).filter((e) => e.role === role).map((e) => e.id);
    const root = agent === "claude" ? join(this.claudeDir(), "projects") : join(this.codexDir(), "sessions");
    if (agent === "claude") {
      // the one it is known to have run, before every transcript since the run began: seconds, with the queue held
      const session = run.roles[role] ?? this.store.lastSession(run.id, role);
      const claude = session && this.store.transcript(session)?.claude;
      const path = claude && transcriptOf(this.claudeDir(), claude);
      const last = entries.map((id) => ({ id, s: run.entries[id] })).filter((x) => x.s?.deliveredAt !== undefined)
        .sort((a, b) => b.s.deliveredAt! - a.s.deliveredAt!)[0];
      const found = path && last?.s.startedAt !== undefined ? await currentClaudeSession(path, run.id, entries, { entry: last.id, since: last.s.startedAt }) : null;
      if (found) return found;
    }
    const since = (this.store.runTimes(run.id)?.created ?? 0) - 60_000;
    return (agent === "claude" ? findClaudeSession : findCodexSession)(root, run.id, entries, since);
  }

  /**
   * `pause_on` turned off: every running run of the process pauses, marked as the switch's, and an agent
   * mid-turn on one is stopped (Esc ends the turn and what it runs) and told to tidy up and end its turn.
   * Typed now, not through the outbox, which holds a paused run's lines.
   */
  private async pauseProcess(name: string): Promise<void> {
    if (!this.pausedProcesses.has(name)) this.log(`${name}: paused by its switch`);
    this.pausedProcesses.add(name);
    // runs it paused before (a restart, a repeated off) are gone over too: one of their agents may still work
    for (const run of this.store.openRuns().filter((r) => r.process === name && (r.status === "running" || r.pausedBy === "pause_on"))) {
      if (run.status === "running" && (await this.apply(run.id, { kind: "pause", by: "pause_on" })).error) continue;
      for (const session of new Set(Object.values(run.roles).filter((s): s is string => Boolean(s)))) {
        const status = this.store.sessionStatus(session);
        if (status === "active" || status === "blocked") await this.stopAgent(run.id, session, this.switchLine(run.id, name));
      }
    }
  }

  private switchLine(run: string, process: string): string {
    return `▶ flow: ${run} is paused: ${process}'s switch is off. Stop now: put back anything you changed in the person's setup, then end your turn. flowd tells you when to go on.`;
  }

  /** Esc ends the agent's turn and what it runs; then the line telling it to tidy up and end its turn. */
  private async stopAgent(run: string, session: string, line: string): Promise<void> {
    if (this.stoppedSessions.has(session)) return;
    this.stoppedSessions.add(session);
    try {
      const term = this.termOf(session);
      for (let i = 0; i < 3; i++) {
        await term.press(session, "\x1b");
        await new Promise((r) => setTimeout(r, this.o.pauseKeyDelayMs ?? 1_000));
        if (!atDialog(await term.text(session))) break;
        if (i === 2) throw new Error("its dialog stays after Esc, and a line typed into it would answer it");
      }
      await term.type(session, line);
      this.lastTyped.set(session, this.now());
      this.log(`${run}: stopped its agent in ${session} (${this.off !== null ? "flows is off" : "switch off"})`);
    } catch (e) {
      this.log(`${run}: could not stop the agent in ${session}: ${msg(e)}`);
    }
  }

  /**
   * The person ends a run: it and every run nested in it stop, in this one event, then their agents are interrupted
   * and the terminals flowd opened for them close (closeStopped), beside the event chain.
   */
  private async stopRun(runId: string): Promise<Result> {
    const set = new Set([runId]);
    for (const id of set) for (const c of this.store.childrenOf(id)) set.add(c.id); // a set also walks what is added meanwhile
    const held = new Set([...set].flatMap((id) => Object.values(this.store.getRun(id)?.roles ?? {})).filter((s): s is string => Boolean(s)));
    // whose turn it is now: an agent working for a run outside the set is not interrupted
    const working = new Set([...held].filter((s) => set.has(this.store.runBySession(s)?.run.id ?? "")));
    const res = await this.apply(runId, { kind: "stop" });
    if (res.error) return res;
    for (const id of set) if (id !== runId) await this.apply(id, { kind: "stop" });
    this.background(Promise.race([this.closeStopped(runId, set, [...held], working), this.stopping]));
    return res;
  }

  /**
   * The newest bind of a session in these runs, when it was flowd's own spawn for one of them. Not one a retried
   * spawn only recognised by its name (`found`): that may be the person's own window.
   */
  private spawnedFor(session: string, runs: Iterable<string>): { token: string | null } | null {
    const last = [...runs].map((id) => this.store.lastBindIn(id, session)).filter((b) => b !== null).sort((a, b) => b.id - a.id)[0];
    return last?.by === "spawn" && !last.found ? last : null;
  }

  /**
   * Interrupts the stopped runs' agents (`working`, those mid-turn) and closes the terminals flowd opened for
   * them. Everything that is not surely theirs stays open: bound by hand, lent, taken by an open run, a window
   * with another half in it, a zmx session without the spawn's token.
   */
  private async closeStopped(run: string, set: Set<string>, held: string[], working: Set<string>): Promise<void> {
    const list = async (term: Terminal): Promise<SessionInfo[]> => {
      try { return await term.tree(); } catch (e) { this.log(`${run}: stopped; the session list did not come: ${msg(e)}`); return []; }
    };
    const busy = (s: string) => ["active", "blocked"].includes(this.store.sessionStatus(s) ?? "");
    const midTurn = held.filter((s) => working.has(s) && busy(s));
    const holders = (s: string) => this.store.openRuns().filter((r) => Object.values(r.roles).includes(s)).map((r) => r.id);
    const interrupt = async (session: string) => {
      this.lastTyped.set(session, this.now()); // a line of the run that lent it waits its gap
      try {
        await this.termOf(session).press(session, "\x1b");
        this.log(`${run}: stopped; interrupted its agent in ${session}`);
      } catch (e) {
        this.log(`${run}: could not interrupt the agent in ${session}: ${msg(e)}`);
      }
    };
    // agterm's at once, before the run that lent the agent types its next line; zmx's once the session is seen to be that one
    const keys = midTurn.filter((s) => !s.startsWith("zmx:")).map(interrupt);
    const zmxTurns = midTurn.filter((s) => s.startsWith("zmx:"));
    if (zmxTurns.length && this.zmx) {
      // whoever lent it holds it still; nobody else may have taken it, and no newer line may be at work, once the list is here
      const before = new Map(zmxTurns.map((s) => [s, { lenders: holders(s), typed: this.lastTyped.get(s) }]));
      const live = await list(this.zmx);
      if (this.closing) return;
      for (const s of zmxTurns) {
        const was = before.get(s)!;
        if (!busy(s) || this.lastTyped.get(s) !== was.typed || holders(s).some((id) => !was.lenders.includes(id))) continue;
        const info = live.find((x) => x.id === s);
        const spawned = this.spawnedFor(s, new Set([...set, ...this.store.runsHolding(s)]));
        if (info && (!spawned || (spawned.token !== null && info.labels?.flows_spawn === spawned.token))) keys.push(interrupt(s));
      }
    }
    await Promise.all(keys);
    if (keys.length) await new Promise((r) => setTimeout(r, this.o.pauseKeyDelayMs ?? 1_000));
    if (this.closing) return;
    const ours = held.filter((s) => this.spawnedFor(s, set));
    const [zmx, agterm] = [ours.filter((s) => s.startsWith("zmx:")), ours.filter((s) => !s.startsWith("zmx:"))];
    const live = [...(agterm.length ? await list(this.agterm) : []), ...(zmx.length && this.zmx ? await list(this.zmx) : [])];
    if (this.closing) return;
    // the last look and the start of the close are one step of the chain: no bind and no reopen comes between them
    await this.enqueue(async () => {
      if (this.closing) return;
      for (const session of ours) {
        const window = session.replace(/:right$/, "");
        const halves = live.filter((x) => x.id === window || x.id === `${window}:right`);
        if (!halves.some((x) => x.id === session) || halves.some((x) => this.closingSessions.has(x.id))) continue;
        const free = halves.every((x) => {
          const spawned = this.spawnedFor(x.id, set);
          // a role of the stopped runs, not only an id flowd once spawned: a pane's id comes back with the next split
          return spawned && held.includes(x.id) && !this.store.runBySession(x.id) && (!x.id.startsWith("zmx:") || (spawned.token !== null && x.labels?.flows_spawn === spawned.token));
        });
        if (free) this.closeWindow(run, window, halves.map((x) => x.id));
      }
    });
  }

  /** Starts the close and does not wait for it; until it is over `reopen` takes none of these for a live session. */
  private closeWindow(run: string, window: string, sessions: string[], why = "stopped"): void {
    for (const s of sessions) this.closingSessions.add(s);
    const close = async () => {
      try {
        await this.termOf(window).close?.(window);
        this.log(`${run}: ${why}; closed its agent in ${window}`);
        this.logOnce(`closing ${window}`, null);
      } catch (e) {
        this.logOnce(`closing ${window}`, `${run}: ${why}; closing ${window} failed: ${msg(e)}`); // one left without a run is tried again each tick
      } finally {
        for (const s of sessions) this.closingSessions.delete(s);
        this.changed("runs"); // the page reads the terminals again
      }
    };
    this.background(Promise.race([close(), this.stopping]));
  }

  /**
   * `restore:` processes only: a window flowd opened for a run, or the person handed to one, and that no open run holds any
   * more, closes once its agents' turns are over. Whose it is is read from the recorded binds each time, so a restart, a reloaded
   * definition and a close that failed need nothing of their own.
   */
  private async closeLeftWindows(): Promise<void> {
    if (this.off !== null || this.leftWindows || this.closing || !Object.values(this.defs.processes).some((p) => p.restore)) return;
    this.leftWindows = true;
    try {
      const list = await this.agterm.tree();
      await this.enqueue(async () => {
        if (this.closing || this.off !== null) return;
        for (const window of new Set(list.map((s) => s.id.replace(/:right$/, "")))) {
          const halves = list.filter((s) => s.id === window || s.id === `${window}:right`);
          const run = this.store.lastBinder(window);
          if (run && !halves.some((s) => this.closingSessions.has(s.id)) && halves.every((s) => this.leftBehind(s))) this.closeWindow(run, window, halves.map((s) => s.id), "no run holds it");
        }
      });
      this.logOnce("windows without a run", null);
    } catch (e) {
      if (!this.closing) this.logOnce("windows without a run", msg(e));
    } finally {
      this.leftWindows = false;
    }
  }

  private leftBehind(live: SessionInfo): boolean {
    const session = live.id;
    if (this.store.runBySession(session)) return false;
    // agterm's own word too: a status names one pane of a split, and the other's turn may be recorded as over, or not at all yet
    if (live.split?.working || live.split?.blocked || [live.status, this.store.sessionStatus(session)].some((s) => s === "active" || s === "blocked")) return false;
    const id = this.store.lastBinder(session);
    const run = id ? this.store.getRun(id) : null;
    if (!run) return false;
    const p = this.defs.processes[run.process];
    if (!p?.restore) return false;
    if (!this.spawnedFor(session, [run.id])) {
      // bound by hand it was handed to the run, if it stands where the process's windows do and the run kept it in that role;
      // a bind still queued hands over nothing, and the role tells one that was refused before refusals were marked
      const bind = this.store.lastBindIn(run.id, session);
      if (!bind || bind.by === "spawn" || !bind.processed || run.roles[bind.role] !== session || live.workspace !== (p.workspace ?? run.process)) return false;
    }
    // a pane's id comes back with the next split, which may be the person's: it must still be a role's
    return !session.endsWith(":right") || Object.values(run.roles).includes(session);
  }

  /** `pause_on` back on: the runs the switch paused go on; one stopped mid-step is told to carry on. */
  private async resumeProcess(name: string): Promise<void> {
    if (this.pausedProcesses.delete(name)) this.log(`${name}: resumed by its switch`);
    for (const run of this.store.openRuns().filter((r) => r.process === name && r.status === "paused" && r.pausedBy === "pause_on")) {
      for (const s of Object.values(run.roles)) if (s) this.stoppedSessions.delete(s);
      if ((await this.apply(run.id, { kind: "resume" })).error) continue;
      const after = this.store.getRun(run.id);
      const cur = after ? this.currentEntry(after) : undefined;
      if (after && cur?.kind === "agent" && cur.role && after.entries[cur.id]?.status === "active") {
        this.store.enqueue(run.id, cur.role, `▶ flow: ${run.id} goes on: the switch is on again. Carry on with step ${cur.id} from where you stopped (\`flow show\` has the instructions).`, null, this.now());
      }
    }
    await this.startQueued();
    void this.flush();
  }

  /** When the run's current entry began to wait: what hibernate measures. */
  private parkedSince(run: RunState): number {
    const cur = this.currentEntry(run);
    const s = cur ? run.entries[cur.id] : undefined;
    return s?.queued?.since ?? (s?.wait?.human ? s.wait.since : undefined) ?? s?.startedAt ?? this.store.runTimes(run.id)?.updated ?? this.now();
  }

  /**
   * `hibernate:` processes only. A run parked longer than its process allows has each idle Claude or
   * Codex agent put to sleep: its conversation recorded in the run, the role unbound, the session
   * closed. The next line to the role resumes it (spawnFor). Never a nested run, one with a run inside,
   * a zmx process or one with split-pane roles.
   */
  private hibernate(): void {
    if (this.off !== null) return; // an emergency stop leaves every window where it is
    const now = this.now();
    for (const [session, run] of this.endedSessions) {
      const status = this.store.sessionStatus(session);
      if (status === "active" || status === "blocked") continue; // its last turn (a final close, say) still runs
      this.endedSessions.delete(session);
      if (status === "closed" || status === undefined) continue;
      this.background(Promise.resolve(this.agterm.close?.(session)).then(
        () => this.log(`${run}: ended; closed its idle agent in ${session}`),
        (e) => this.log(`${run}: ended; closing ${session} failed: ${msg(e)}`)));
    }
    for (const run of this.store.openRuns()) {
      const p = this.defs.processes[run.process];
      // the entry it is parked on decides, else the process; neither: never (opt-in)
      // a run its process's switch paused sleeps its idle agents at once, whatever hibernate says
      const ms = run.status === "paused" && run.pausedBy === "pause_on" ? 0 : this.currentEntry(run)?.hibernateMs ?? p?.hibernateMs;
      if (!p || ms === undefined || p.terminal === "zmx" || run.parent || run.status === "queued") continue;
      if (Object.values(p.roles).some((r) => r.beside) || this.childOf(run) || !this.parked(run)) continue;
      if (this.parkedSince(run) + ms > now) continue;
      for (const [role, session] of Object.entries(run.roles)) {
        const agent = session && p.roles[role] ? agentOf(p.roles[role].spawn) : "other";
        if (!session || agent === "other" || !["completed", "idle"].includes(this.store.sessionStatus(session) ?? "")) continue;
        // an agent woken while the run stays parked (Wake, the person's message) gets the full time after its own turn
        if ((this.store.sessionStatusAt(session) ?? 0) + ms > now) continue;
        if (this.waitsForPerson(run, role)) continue;
        const key = `${run.id}\u0000${role}\u0000${session}`;
        if (this.sleeping.has(key)) continue; // under way, or no conversation was found for this session
        this.sleeping.add(key);
        this.background(this.sleepRole(run, role, session, agent, key));
      }
    }
  }

  /**
   * The run waits for the person through this role: its step is in `flow wait --human`, or the run needs
   * the person. That terminal is the conversation the person is in, so it is never put to sleep.
   */
  private waitsForPerson(run: RunState, role: string): boolean {
    if (run.status === "needs-human") return true;
    const cur = this.currentEntry(run);
    return cur?.role === role && run.entries[cur.id]?.wait?.human === true;
  }

  private async sleepRole(run: RunState, role: string, session: string, agent: "claude" | "codex", key: string): Promise<void> {
    const found = await this.conversationOf(run, role, agent);
    if (!found) { this.log(`${run.id} ${role}: no ${agent} conversation found to resume later; it stays awake`); return; }
    const r = await this.submit({ type: "role.sleep", run: run.id, data: { role, session, agent, conversation: found.id, cwd: found.cwd }, source: "flowd" });
    this.sleeping.delete(key);
    if (r.error) return;
    try {
      await this.agterm.close?.(session);
      this.log(`${run.id} ${role}: asleep (conversation ${found.id}), closed ${session}`);
    } catch (e) {
      this.log(`${run.id} ${role}: asleep, but closing ${session} failed: ${msg(e)}`);
    }
  }

  /**
   * An ended run back to work at an entry. Its agents come back as hibernate brings them back: a session
   * still open stays bound; otherwise the role sleeps with its conversation and the next line the run
   * sends it wakes it with --resume. Nothing is spawned or focused here.
   */
  private async reopen(runId: string, entry: string, note?: string, remark?: Remark): Promise<Result> {
    const run = this.store.getRun(runId);
    if (!run) return { error: `no run ${runId}` };
    if (!TERMINAL.includes(run.status)) return { error: `run ${runId} is ${run.status}, not ended: move it with goto` };
    const p = this.defs.processes[run.process];
    if (!p) return { error: `run ${runId} cannot be reopened: process ${run.process} is invalid or missing` };
    if (!run.parent && !p.entries.some((e) => e.id === entry)) return { error: `no entry ${entry} in ${p.name}` };
    const going = new Set(this.closingSessions); // as of before the list: what closes meanwhile may still be on it
    const live = new Set((await this.sessions().catch(() => [])).map((x) => x.id).filter((s) => !going.has(s)));
    const keep: string[] = [];
    const asleep: Record<string, Asleep> = {};
    if (!run.parent) {
      for (const [role, session] of Object.entries(run.roles)) {
        const agent = p.roles[role] && p.terminal !== "zmx" ? agentOf(p.roles[role].spawn) : "other";
        if (session && live.has(session) && !this.store.runBySession(session)) { keep.push(role); continue; }
        if (agent === "other" || run.asleep?.[role]) continue;
        const found = await this.conversationOf(run, role, agent);
        if (found) asleep[role] = { agent, conversation: found.id, cwd: found.cwd, since: this.now() };
        else this.log(`${runId} ${role}: reopened with no ${agent} conversation found; its next line starts a fresh agent`);
      }
    }
    const r = await this.apply(runId, { kind: "reopen", entry, note, keep, asleep, ...(remark ? { remark } : {}) });
    if (r.error) return r;
    for (const role of keep) this.endedSessions.delete(run.roles[role]!);
    this.log(`${runId}: reopened at ${entry}${keep.length ? `; kept ${keep.join(", ")}` : ""}${Object.keys(asleep).length ? `; asleep ${Object.keys(asleep).join(", ")}` : ""}`);
    const a = this.plugins.chat();
    const had = this.store.chatOf(runId);
    if (a && !("error" in a) && a.chat.reopen && had?.adapter === a.name) {
      this.background(Promise.resolve(a.chat.reopen(had.address, a.ctx)).catch((e) => this.plugins.fault(a.name, e)));
    }
    if (this.pausedProcesses.has(run.process)) await this.pauseProcess(run.process);
    return r;
  }

  /**
   * Restoring in a process with `restore:`: the conversation never comes back without its run. An ended run goes back to
   * that human step first, so a window is opened only for a run that holds it. Runs inside the event chain: a second press
   * finds the window of the first.
   */
  private async restoreRun(runId: string, role: string): Promise<{ session: string } | { error: string }> {
    const run = this.store.getRun(runId)!;
    const p = this.defs.processes[run.process];
    const r = p?.roles[role];
    if (!p?.restore || !r) return { error: `${run.process} has changed: look at the run again` };
    if (r.beside) return { error: `${role} works in ${r.beside}'s split pane: it comes back there with its next step. Restore ${r.beside} instead` };
    if (run.parent) return { error: `${runId} ran inside ${run.parent.run}: restore the session from there` };
    const agent = agentOf(r.spawn);
    if (agent === "other") return { error: `${role} is not a Claude or Codex agent: its conversation cannot be reopened from here` };
    const ended = TERMINAL.includes(run.status);
    if (ended && this.off !== null) return { error: "flows is off: turn it on, then restore the session" };
    let list: SessionList;
    try {
      list = await this.agterm.tree();
    } catch (e) {
      return { error: `agterm did not say which sessions are open (${msg(e)}): nothing was opened, try again` };
    }
    if (list.partial) return { error: "agterm listed the sessions of one window only, so this one may be open already: nothing was opened, try again" };
    const key = `${runId}\u0000${role}`;
    if (this.spawning.has(key)) return { error: `${role} is starting already: look again in a moment` };
    const held = run.roles[role];
    const open = held && !this.closingSessions.has(held) && list.some((s) => s.id === held) ? held : undefined;
    const asleep = run.asleep?.[role];
    const found = open ? null : asleep ? { id: asleep.conversation, cwd: asleep.cwd } : await this.conversationOf(run, role, agent);
    if (!open && !found) return { error: `no conversation of ${runId} ${role}: ${agent === "claude" ? "Claude" : "Codex"} keeps none, or it was deleted` };
    if (ended) {
      const back = await this.reopen(runId, p.restore, "its session was restored");
      if (back.error) return { error: back.error };
      this.changed("runs");
    }
    const now = this.store.getRun(runId)!.roles[role];
    if (open && now === open) {
      await this.agterm.focus(open);
      return { session: open };
    }
    if (!found) return { error: `${role}'s window has just closed: restore it again` };
    this.spawning.add(key);
    try {
      const name = renderTemplate(r.name ?? "{{run.id}} {{role}}", { ...renderData(run), role });
      const session = await this.agterm.spawn({ cwd: found.cwd, spawn: resumeSpawn(r.spawn, agent, found.id), prompt: "", workspace: p.workspace ?? run.process, window: p.window, name });
      // recorded and handled here: submitted, it would wait for the chain this runs in
      const bound = await this.process(this.store.addEvent({ type: "role.bind", run: runId, data: { role, session, by: "spawn" }, source: "flowd" }, this.now()));
      if (bound.error) {
        await this.agterm.close?.(session);
        return { error: bound.error };
      }
      this.log(`${runId} ${role}: restored ${agent} conversation ${found.id} in ${session}`);
      await this.agterm.focus(session).catch((e) => this.log(`${runId} ${role}: showing ${session}: ${msg(e)}`));
      return { session };
    } catch (e) {
      return { error: `${role}'s session did not open: ${msg(e)}. ${runId} is open all the same: open the session from its page` };
    } finally {
      this.spawning.delete(key);
    }
  }

  async restoreSession(runId: string, role: string): Promise<{ session: string } | { error: string }> {
    const run = this.store.getRun(runId);
    if (!run) return { error: `no run ${runId}` };
    const p = this.defs.processes[run.process];
    const r = p?.roles[role];
    if (!p || !r) return { error: `no role ${role} in ${run.process}` };
    if (p.restore) return this.enqueue(() => this.restoreRun(runId, role));
    const agent = agentOf(r.spawn);
    if (p.terminal === "zmx" || agent === "other") return { error: `${role} is not a Claude or Codex agent in agterm: its conversation cannot be reopened from here` };
    const open = run.roles[role];
    if (open && (await this.agterm.tree()).some((x) => x.id === open)) {
      await this.agterm.focus(open);
      return { session: open };
    }
    const asleep = run.asleep?.[role];
    const found = asleep ? { id: asleep.conversation, cwd: asleep.cwd } : await this.conversationOf(run, role, agent);
    if (!found) return { error: `no conversation of ${run.id} ${role}: ${agent === "claude" ? "Claude" : "Codex"} keeps none, or it was deleted` };
    const name = `${renderTemplate(r.name ?? "{{run.id}} {{role}}", { ...renderData(run), role })}${asleep ? "" : " (restored)"}`;
    const session = await this.agterm.spawn({ cwd: found.cwd, spawn: resumeSpawn(r.spawn, agent, found.id), prompt: "", workspace: p.workspace ?? run.process, window: p.window, name });
    // a sleeping role of an open run is awake again in it
    if (asleep && !TERMINAL.includes(run.status)) await this.submit({ type: "role.bind", run: run.id, data: { role, session, by: "spawn" }, source: "flowd" });
    await this.agterm.focus(session);
    this.log(`${run.id} ${role}: reopened ${agent} session ${found.id} in ${session}`);
    return { session };
  }

  /**
   * Without statuses: the open runs, or with `all` the store's list (one limit of 200, open runs first) and
   * after it every finished run the person still has to accept that the limit cut off.
   * With statuses, `all` is not looked at: a finished status needs the store's list, open ones alone the
   * complete open runs; then only those statuses are kept.
   */
  runSummaries(all = false, statuses: RunStatus[] = []): RunSummary[] {
    const listed = statuses.length ? statuses.some((s) => TERMINAL.includes(s)) : all;
    const runs = listed ? this.store.listRuns() : this.store.openRuns();
    if (all && !statuses.length) {
      const have = new Set(runs.map((r) => r.id));
      const names = Object.values(this.defs.processes).filter((p) => p.remark).map((p) => p.name);
      runs.push(...this.store.unaccepted(names).filter((r) => !have.has(r.id)));
    }
    return (statuses.length ? runs.filter((r) => statuses.includes(r.status)) : runs).map((r) => this.runSummary(r));
  }

  /** Every finished task, accepted or not, however old: what the person looks back at. The newest ending first. */
  doneTasks(): DoneTask[] {
    const names = Object.values(this.defs.processes).filter((p) => p.remark).map((p) => p.name);
    return this.store.finished(names).flatMap((run) => {
      const p = this.defs.processes[run.process];
      const finished = this.finishedOf(run, p);
      if (!finished) return [];
      const vars = Object.fromEntries(["title", "project", "pr"].filter((k) => run.vars[k]).map((k) => [k, run.vars[k]]));
      return [{
        id: run.id, process: run.process, label: p?.label ?? run.process, labels: p?.labels ?? null, vars,
        created: this.store.runTimes(run.id)?.created ?? finished.at, first: this.store.firstEnding(run.id) ?? finished.at,
        remarks: Number(run.vars.remarks) || 0, finished,
      }];
    });
  }

  runDetail(id: string) {
    const run = this.store.getRun(id);
    if (!run) return null;
    const sessions: Record<string, string | null> = {};
    for (const s of Object.values(run.roles)) if (s) sessions[s] = this.store.sessionStatus(s);
    return { ...this.runSummary(run), entries: run.entries, events: this.store.runEvents(id), sessions };
  }
}

/** What a draft's clock compares: the box's text and caret, hashed so the text itself is kept nowhere. */
function draftHash(box: DraftBox): string {
  return createHash("sha256").update(JSON.stringify([box.rows, box.caret])).digest("hex");
}
