export type Dict = Record<string, unknown>;
export type Outcome = "done" | "failed";

export interface WaitFor { on: string; where: Dict; with: Dict }
export type OnFail = "retry" | "human" | "end" | { goto: string };
/** inner: another process runs here in the role's agent (a nested run) */
export type EntryKind = "agent" | "human" | "action" | "wait" | "delay" | "inner";

/** What a run says in its conversation about an entry: `notify:` in a step file or a process entry */
export interface Notify { waits?: boolean; waitsText?: string; done?: boolean; doneText?: string }
/** What a run says about its own end: `notify:` of a process; `notify: false` (off) silences all of flowd's notices */
export interface ProcessNotify { off?: boolean; end?: boolean; doneText?: string; stoppedText?: string }

export interface Entry {
  id: string;
  kind: EntryKind;
  step?: string;
  role?: string;
  do?: string;
  text?: string;
  with: Dict;
  waitFor?: WaitFor;
  onFail: OnFail;
  retries: number;
  after?: { goto: string };
  detour: boolean;
  timeoutMs?: number;
  /** a pause entry (`wait: 24h`): how long it waits before it is done */
  delayMs?: number;
  /** a shell entry: the command flowd runs, as written (never templated) */
  sh?: string;
  /** a shell entry's working directory (a template); else the process cwd */
  cwd?: string;
  /** a name only one open run at a time may stand on (`hold: desk-1`); the others queue */
  hold?: string;
  /** overrides the step file's notify, key by key */
  notify?: Notify;
  /** `hibernate:` on the entry: how long a run parked here keeps its idle agents (over the process's) */
  hibernateMs?: number;
}

/** name: the agterm session name, a template over run and role (default "{{run.id}} {{role}}") */
export interface Role {
  spawn: string; cwd?: string; name?: string;
  /** runs in the split pane (right) of this role's agterm session */
  beside?: string;
}
export interface Trigger { cron?: string; on?: string; where: Dict; with: Dict }

export interface Process {
  name: string;
  /** what a person calls it, in their language (`label:`); the UI and run names use it over `name` */
  label?: string;
  /** the same in each language it was written in; `label` is the first of them */
  labels?: Record<string, string>;
  description: string;
  /** the same in each language it was written in; `description` is the first of them */
  descriptions?: Record<string, string>;
  cwd: string;
  repeat: boolean;
  /** open runs at once; Infinity when only max_working limits */
  maxRuns: number;
  /** working runs at once: a run parked (waiting on an event, a hold, a delay, the person) does not count */
  maxWorking?: number;
  /** `hibernate:` — a run parked this long has its idle agents closed, their conversations resumed on the next line */
  hibernateMs?: number;
  /** `respawn_lost: true` — an agent lost early in its step, before it reported, is started again once */
  respawnLost?: boolean;
  /** `pause_on:` — an event of this type that matches `where` pauses the process's runs; one that does not, resumes them */
  pauseOn?: { on: string; with: Dict; where: Dict };
  /** the agterm workspace its roles spawn into (default: the process name) */
  workspace?: string;
  /** the agterm window (by name) its roles spawn into; made, minimized, when there is none (default: the frontmost) */
  window?: string;
  /** where its roles' agents run: agterm, or headless zmx sessions */
  terminal: "agterm" | "zmx";
  /** `inbox: true` — its one run takes what the person writes without choosing a run, and routes it */
  inbox?: boolean;
  /** `talk:` — the role that gets what the person writes to a running run, whoever's step it is */
  talk?: string;
  /** `remark:` — the entry where an ended run takes the person's remark and goes on */
  remark?: string;
  /** `restore:` — the human step an ended run goes back to when its agent's session is restored; its windows close with the run */
  restore?: string;
  triggers: Trigger[];
  roles: Record<string, Role>;
  entries: Entry[];
  notify?: ProcessNotify;
  source: string;
}

export interface StepDef {
  id: string; summary: string; body: string;
  /** skills the agent should have loaded for this step: named in the line typed to it */
  skills: string[];
  notify?: Notify;
  source: string;
}

export interface Defs {
  processes: Record<string, Process>;
  steps: Record<string, StepDef>;
  /** "process:<name>" | "step:<id>" → validation errors */
  invalid: Record<string, string[]>;
}

export interface FlowEvent {
  id?: number;
  type: string;
  outcome?: Outcome;
  data: Dict;
  run?: string;
  entry?: string;
  source: string;
  /** Set when a trigger subscription emitted it: only that subscription's processes may start. */
  subscription?: string;
}

export type EntryStatus = "pending" | "waiting" | "active" | "done" | "failed" | "skipped";

export interface EntryState {
  status: EntryStatus;
  attempts: number;
  failures: number;
  note?: string;
  evidence?: string;
  by?: string;
  event?: FlowEvent;
  startedAt?: number;
  deliveredAt?: number;
  sawActive: boolean;
  remindAt?: number;
  /** set when a line is delivered: the agent must go active by then */
  startBy?: number;
  /** entered while another run had its hold: waits for the daemon's hold-free */
  queued?: { hold: string; since: number };
  reminded: number;
  /** The event that last woke this entry in this iteration (kept through retry and goto). */
  woke?: { type: string; data: Dict };
  /** The agent ended (or will end) its turn on purpose: `flow wait`. */
  wait?: AgentWait;
  /** an inner entry: the nested run working in its role's agent */
  child?: string;
  /** respawn_lost already started this step's agent again once */
  respawned?: boolean;
}

/** Declared mid-turn it parks on that turn's end; the agent's next turn uses it up. */
export interface AgentWait { note: string; human: boolean; since: number; parked: boolean; say?: WaitContent }
/** What goes to the person with a wait: `text` in the messenger instead of the note, links under it, a file. */
/** `about`: the question page or the review the wait is for: only its answer settles the call */
export interface WaitContent { text: string; links?: string[]; file?: string; about?: string }

/** queued: started over max_runs; open (it binds sessions), waits for a free slot */
export type RunStatus = "queued" | "running" | "paused" | "needs-human" | "done" | "stopped";
export const TERMINAL: RunStatus[] = ["done", "stopped"];
export const RUN_STATUSES: RunStatus[] = ["queued", "running", "paused", "needs-human", "done", "stopped"];

export interface RunState {
  id: string;
  process: string;
  iteration: number;
  status: RunStatus;
  reason?: string;
  vars: Record<string, string>;
  roles: Record<string, string | null>;
  entries: Record<string, EntryState>;
  current: string | null;
  /** when the run started (ms), for {{run.date}} */
  startedAt?: number;
  /** sent back to work with these words, and no agent has begun on them yet */
  returned?: { text: string };
  /** it has stood still for 10 minutes and only the person can help: see Stuck */
  stuck?: Stuck;
  /** a queued run: the event that triggered it, handed to its start */
  queuedEvent?: FlowEvent;
  /** a queued run: the place in line its sessions were last told */
  queuePos?: number;
  /** the entry whose agent has not started; its first active resumes the run */
  startBlocked?: string;
  /** what `flow start --inner` asked for: the process for this run's inner entry, then theirs */
  inner?: string[];
  /** a nested run: the run and inner entry it works for, and the vars it was started with */
  parent?: { run: string; entry: string; vars: Record<string, string> };
  /** when the run was paused, and by what: "pause_on" when its process's switch did it (only that resumes it) */
  pausedAt?: number;
  pausedBy?: string;
  /** roles put to sleep (`hibernate`): the conversation the next line to the role resumes */
  asleep?: Record<string, Asleep>;
}

/**
 * Why a run stands still: flowd cannot type a line to `role` (what holds it), or `asks`: that agent waits for an answer in
 * its own terminal. `answer`: the line held back is the person's own, so their answer did not arrive.
 */
export interface Stuck { role: string; reason: string; since: number; answer: boolean }

/** A question page's answer, as the agterm question overlay returns it: `choice` a list, other names a string or a list. */
export type Answer = { choice: string[] } & Record<string, string | string[]>;
/** `flow ask`: a page the person answers, asked by a role at an entry of one iteration. */
/** `token` is the listener's link key, or flowd's id for a plugin's page; `adapter` names that plugin. */
export interface Question { token: string; run: string; entry: string; iteration: number; role: string; url: string; created: number; answer?: Answer; answered?: number; draft?: Answer; adapter?: string; closed?: number }

/** A review an agent opened for the person in agterm (`flow review`). */
export interface Review { id: string; run: string; entry: string; iteration: number; role: string; note: string; created: number }

/** What the person wrote without choosing a run, and what the router did with it. */
export interface InboxMessage {
  id: number; text: string; created: number;
  /** new: the router has it; offered: the person is to send it to `run` */
  state: "new" | "started" | "passed" | "offered" | "answered";
  run: string | null; note: string | null; answer: string | null;
  /** sent with autopilot on: the task it starts or reaches gets it */
  autopilot: boolean;
}

export interface Asleep { agent: "claude" | "codex"; conversation: string; cwd: string; since: number }

export type SessionStatus = "active" | "completed" | "idle" | "blocked" | "closed";

/** The person's words about an ended run, and the router's (empty: none). */
export interface Remark { text: string; note: string }

export type Input =
  | { kind: "start"; event?: FlowEvent; vars?: Record<string, string> }
  /** `iteration` and `attempt` pin a report to the round and attempt it was meant for (the UI sends them), so a repeated click cannot close the next one */
  | { kind: "report"; entry: string; outcome: Outcome; note?: string; evidence?: string; by: "agent" | "human" | "system"; iteration?: number; attempt?: number }
  | { kind: "skip"; entry: string; note: string }
  | { kind: "goto"; entry: string }
  /** an ended run back to work at entry: roles not in `keep` are unbound, those in `asleep` sleep with their conversation; `remark`: what the person wrote about it */
  | { kind: "reopen"; entry: string; note?: string; keep: string[]; asleep: Record<string, Asleep>; remark?: Remark }
  | { kind: "retry"; entry: string }
  | { kind: "event"; event: FlowEvent }
  | { kind: "session"; session: string; status: SessionStatus }
  | { kind: "compacted"; session: string }
  | { kind: "tick" }
  | { kind: "hold-free" }
  | { kind: "queued"; position: number; open: number; max: number }
  | { kind: "ping" }
  | { kind: "child"; entry: string; child: string }
  | { kind: "set"; vars: Record<string, string> }
  | { kind: "pause"; by?: string }
  | { kind: "resume" }
  | { kind: "stop" }
  | { kind: "bind"; role: string; session: string | null; by: "spawn" | "human" }
  | { kind: "respawn"; role: string }
  | { kind: "sleep"; role: string; session: string; asleep: Asleep }
  | { kind: "halt"; reason: string }
  /** the daemon's finding, or that it is over */
  | { kind: "stuck"; stuck?: Stuck }
  | { kind: "start-blocked"; entry: string; reason: string }
  | { kind: "delivered"; entry: string }
  /** a line is about to be typed to the role: flowd types only between turns */
  | { kind: "typing"; role: string }
  | { kind: "wait"; entry: string; note: string; human: boolean; sessionActive: boolean; say?: WaitContent };

export type Action =
  /** `pass`: the round and attempt of `entry` the line was written for (`passOf`); a line from an earlier one is not typed */
  | { kind: "deliver"; role: string; text: string; entry?: string; pass?: string }
  | { kind: "watch"; entry: string; waitFor: WaitFor; previous?: { type: string; data: Dict } }
  | { kind: "unwatch"; entry: string }
  | { kind: "plugin-action"; entry: string; name: string; with: Dict }
  | { kind: "start-child"; entry: string; role: string; process: string; chain: string[] }
  | { kind: "shell"; entry: string; command: string; cwd: string; env: Record<string, string>; timeoutMs: number }
  | { kind: "emit"; event: FlowEvent };

export interface StepResult { run: RunState; actions: Action[]; error?: string }
