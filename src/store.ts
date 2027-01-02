import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { TERMINAL } from "./types.ts";
import type { Answer, FlowEvent, InboxMessage, Question, Review, RunState } from "./types.ts";
import type { Card, Seen } from "./cards.ts";

/** A run's card in each language it was written in, the agent's last words, and when the card was made. */
export interface StoredCard { texts: Record<string, Card>; said: string | null; made: number | null }

export interface StoredEvent extends FlowEvent { id: number; ts: number; processed: boolean }
/** `person`: a line a person wrote (a chat message, an answer), typed even while the run is held */
/** `pass`: for a step's line, the round and attempt of the step it was written for (engine `passOf`) */
/** `spawnToken`: the token a zmx session flowd spawns for this row carries in its labels (who made it) */
export interface OutboxRow { id: number; run_id: string; role: string; text: string; entry_id: string | null; created: number; attempts: number; person: boolean; pass: string | null; spawnToken: string | null }
/** `key`: which wait of the run it is about; `note`: the banner's words; `tried`: the last send that failed */
export interface Call { run: string; key: string; text: string; note: string; file: string | null; created: number; bannered: number | null; repeated: number | null; tried: number | null; sent: number | null }
/** A zmx session flowd made for a run that ended done, to close once its last turn is confirmed over. */
export interface ZmxClose { session: string; run: string; token: string; endEvent: number; state: "pending" | "closing" | "closed" | "skipped" | "failed"; attempts: number }

const toCall = (r: Row): Call => ({ run: r.run_id, key: r.key, text: r.text, note: r.note, file: r.file, created: r.created, bannered: r.bannered, repeated: r.repeated, tried: r.tried, sent: r.sent });

export function statePath(): string {
  return process.env.FLOWS_STATE || join(homedir(), ".local", "state", "flows", "flows.db");
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, process TEXT NOT NULL, n INTEGER NOT NULL, status TEXT NOT NULL,
  state TEXT NOT NULL, created REAL NOT NULL, updated REAL NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, type TEXT NOT NULL, run_id TEXT,
  entry_id TEXT, outcome TEXT, data TEXT NOT NULL, source TEXT NOT NULL,
  processed INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS events_run ON events(run_id);
CREATE INDEX IF NOT EXISTS events_unprocessed ON events(processed);
-- runEvents' other half: without it the OR turns the query into a scan of every event ever stored
CREATE INDEX IF NOT EXISTS events_data_run ON events(json_extract(data, '$.run'));
CREATE INDEX IF NOT EXISTS events_bind ON events(json_extract(data, '$.session')) WHERE type = 'role.bind';
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL,
  entry_id TEXT, created REAL NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, sent REAL);
CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY, status TEXT NOT NULL, status_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS logins (
  token_hash TEXT PRIMARY KEY, user TEXT NOT NULL, name TEXT NOT NULL, expires REAL NOT NULL);
CREATE TABLE IF NOT EXISTS chats (
  run_id TEXT PRIMARY KEY, adapter TEXT NOT NULL, address TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS questions (
  token TEXT PRIMARY KEY, run_id TEXT NOT NULL, entry_id TEXT NOT NULL, iteration INTEGER NOT NULL,
  role TEXT NOT NULL, url TEXT NOT NULL, created REAL NOT NULL, answer TEXT, answered REAL, draft TEXT);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL, entry_id TEXT NOT NULL, iteration INTEGER NOT NULL, role TEXT NOT NULL,
  note TEXT NOT NULL, created REAL NOT NULL, ended REAL);
-- what a waiting run still has to tell the person, or told (sent): one per run, for as long as it waits (src/calls.ts)
CREATE TABLE IF NOT EXISTS calls (
  run_id TEXT PRIMARY KEY, key TEXT NOT NULL, text TEXT NOT NULL, note TEXT NOT NULL, file TEXT, created REAL NOT NULL,
  bannered REAL, repeated REAL, tried REAL, sent REAL);
-- where reading each terminal session's Claude transcript stopped (src/cards.ts)
CREATE TABLE IF NOT EXISTS transcripts (
  session TEXT PRIMARY KEY, claude TEXT NOT NULL, ino INTEGER, offset INTEGER);
CREATE TABLE IF NOT EXISTS cards (
  run_id TEXT PRIMARY KEY, texts TEXT NOT NULL, said TEXT, made REAL);
-- what the person wrote without choosing a run, and where the router sent it
CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, created REAL NOT NULL, state TEXT NOT NULL DEFAULT 'new',
  run_id TEXT, note TEXT, answer TEXT, autopilot INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS zmx_close (
  session TEXT PRIMARY KEY, run TEXT NOT NULL, token TEXT NOT NULL, end_event INTEGER NOT NULL,
  state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, at REAL NOT NULL);
`;

/** A run's events, newest first: by run_id or by data.run, each half served by its own index. */
export const RUN_EVENTS = "SELECT * FROM events WHERE run_id = ? OR json_extract(data, '$.run') = ? ORDER BY id DESC LIMIT ?";

/** flowd's own event of a run's end, by run: served by events_data_run. */
const ENDING = "type = 'flow.run.done' AND source = 'flow' AND json_extract(data, '$.run')";

// node:sqlite rows are untyped records
type Row = Record<string, any>;
const OPEN = `status NOT IN (${TERMINAL.map((s) => `'${s}'`).join(", ")})`;

const toMessage = (r: Row): InboxMessage => ({ id: Number(r.id), text: r.text, created: Number(r.created), state: r.state, run: r.run_id, note: r.note, answer: r.answer, autopilot: Boolean(r.autopilot) });

function toEvent(row: Row): StoredEvent {
  return {
    id: Number(row.id), ts: Number(row.ts), type: row.type,
    run: row.run_id ?? undefined, entry: row.entry_id ?? undefined, outcome: row.outcome ?? undefined,
    data: JSON.parse(row.data), source: row.source, processed: Boolean(row.processed),
    ...(row.subscription ? { subscription: row.subscription } : {}),
  };
}

function toQuestion(r: Row): Question {
  return { token: r.token, run: r.run_id, entry: r.entry_id, iteration: Number(r.iteration), role: r.role, url: r.url, created: Number(r.created),
    ...(r.answer ? { answer: JSON.parse(r.answer), answered: Number(r.answered) } : {}), ...(r.draft ? { draft: JSON.parse(r.draft) } : {}),
    ...(r.adapter ? { adapter: r.adapter } : {}), ...(r.closed ? { closed: Number(r.closed) } : {}) };
}

/** a role.bind that was not refused (`markRefused`) */
const TOOK = "json_extract(data, '$.refused') IS NULL";

export class Store {
  db: DatabaseSync;
  private depth = 0;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA);
    // added after the first release: older databases lack it
    const cols = this.db.prepare("PRAGMA table_info(events)").all() as Row[];
    if (!cols.some((c) => c.name === "subscription")) this.db.exec("ALTER TABLE events ADD COLUMN subscription TEXT");
    const sessionCols = this.db.prepare("PRAGMA table_info(sessions)").all() as Row[];
    if (!sessionCols.some((c) => c.name === "claude")) this.db.exec("ALTER TABLE sessions ADD COLUMN claude TEXT");
    const questionCols = this.db.prepare("PRAGMA table_info(questions)").all() as Row[];
    if (!questionCols.some((c) => c.name === "adapter")) this.db.exec("ALTER TABLE questions ADD COLUMN adapter TEXT");
    if (!questionCols.some((c) => c.name === "closed")) this.db.exec("ALTER TABLE questions ADD COLUMN closed REAL");
    const outboxCols = this.db.prepare("PRAGMA table_info(outbox)").all() as Row[];
    if (!outboxCols.some((c) => c.name === "person")) this.db.exec("ALTER TABLE outbox ADD COLUMN person INTEGER NOT NULL DEFAULT 0");
    if (!outboxCols.some((c) => c.name === "pass")) this.db.exec("ALTER TABLE outbox ADD COLUMN pass TEXT");
    // where the events stood just before a line began to go out, and a zmx spawn's token: closing a done run's zmx agent
    if (!outboxCols.some((c) => c.name === "from_event")) this.db.exec("ALTER TABLE outbox ADD COLUMN from_event INTEGER");
    if (!outboxCols.some((c) => c.name === "spawn_token")) this.db.exec("ALTER TABLE outbox ADD COLUMN spawn_token TEXT");
    const inboxCols = this.db.prepare("PRAGMA table_info(inbox)").all() as Row[];
    if (!inboxCols.some((c) => c.name === "autopilot")) this.db.exec("ALTER TABLE inbox ADD COLUMN autopilot INTEGER NOT NULL DEFAULT 0");
    const runCols = this.db.prepare("PRAGMA table_info(runs)").all() as Row[];
    // the flow.run.done event the person accepted: a later ending is another event, so it waits again by itself
    if (!runCols.some((c) => c.name === "accepted")) this.db.exec("ALTER TABLE runs ADD COLUMN accepted INTEGER");
  }

  close(): void { this.db.close(); }

  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.depth = 1;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    } finally {
      this.depth = 0;
    }
  }

  addEvent(e: FlowEvent, ts = Date.now()): number {
    const r = this.db
      .prepare("INSERT INTO events (ts, type, run_id, entry_id, outcome, data, source, subscription) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(ts, e.type, e.run ?? null, e.entry ?? null, e.outcome ?? null, JSON.stringify(e.data ?? {}), e.source, e.subscription ?? null);
    return Number(r.lastInsertRowid);
  }

  event(id: number): StoredEvent | null {
    const row = this.db.prepare("SELECT * FROM events WHERE id = ?").get(id) as Row | undefined;
    return row ? toEvent(row) : null;
  }

  unprocessed(): StoredEvent[] {
    return (this.db.prepare("SELECT * FROM events WHERE processed = 0 ORDER BY id").all() as Row[]).map(toEvent);
  }

  markProcessed(id: number): void {
    this.db.prepare("UPDATE events SET processed = 1 WHERE id = ?").run(id);
  }

  /** A bind that was answered with an error: it stays on record and says nothing about whose the session is. */
  markRefused(id: number): void {
    this.db.prepare("UPDATE events SET data = json_set(data, '$.refused', json('true')) WHERE id = ?").run(id);
  }

  runEvents(runId: string, limit = 300): StoredEvent[] {
    const rows = this.db
      .prepare(RUN_EVENTS)
      .all(runId, runId, limit) as Row[];
    return rows.map(toEvent);
  }

  nextRunNumber(process: string): number {
    const row = this.db.prepare("SELECT COALESCE(MAX(n), 0) + 1 AS n FROM runs WHERE process = ?").get(process) as Row;
    return Number(row.n);
  }

  createRun(state: RunState, n: number, now = Date.now()): void {
    this.db
      .prepare("INSERT INTO runs (id, process, n, status, state, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(state.id, state.process, n, state.status, JSON.stringify(state), now, now);
  }

  saveRun(state: RunState, now = Date.now()): void {
    const r = this.db.prepare("UPDATE runs SET status = ?, state = ?, updated = ? WHERE id = ?")
      .run(state.status, JSON.stringify(state), now, state.id);
    if (Number(r.changes) === 0) throw new Error(`no run ${state.id}`);
  }

  getRun(id: string): RunState | null {
    const row = this.db.prepare("SELECT state FROM runs WHERE id = ?").get(id) as Row | undefined;
    return row ? JSON.parse(row.state) : null;
  }

  /** When the run was created and last saved (ms); the state JSON does not carry them. */
  runTimes(id: string): { created: number; updated: number } | null {
    const row = this.db.prepare("SELECT created, updated FROM runs WHERE id = ?").get(id) as Row | undefined;
    return row ? { created: Number(row.created), updated: Number(row.updated) } : null;
  }

  openRuns(): RunState[] {
    return (this.db.prepare(`SELECT state FROM runs WHERE ${OPEN} ORDER BY created`).all() as Row[]).map((r) => JSON.parse(r.state));
  }

  listRuns(limit = 200): RunState[] {
    const rows = this.db.prepare(`SELECT state FROM runs ORDER BY (${OPEN}) DESC, updated DESC LIMIT ?`).all(limit) as Row[];
    return rows.map((r) => JSON.parse(r.state));
  }

  /** The run's last ending: its event, when, and whether the person accepted that very one. */
  ending(run: string): { id: number; at: number; accepted: boolean } | null {
    const e = this.db.prepare(`SELECT id, ts, id IS (SELECT accepted FROM runs WHERE id = ?) AS accepted FROM events WHERE ${ENDING} = ? ORDER BY id DESC LIMIT 1`).get(run, run) as Row | undefined;
    return e ? { id: Number(e.id), at: Number(e.ts), accepted: Boolean(e.accepted) } : null;
  }

  setAccepted(run: string, ending: number | null): void {
    this.db.prepare("UPDATE runs SET accepted = ? WHERE id = ?").run(ending, run);
  }

  /** Finished runs of these processes the person has not accepted, the newest ending first; nested ones are their parent's. */
  unaccepted(processes: string[]): RunState[] {
    return this.finished(processes, true);
  }

  /** Every finished run of these processes, in the same order; `waiting`: only what the person has not accepted. */
  finished(processes: string[], waiting = false): RunState[] {
    const rows = this.db.prepare(`SELECT state FROM (SELECT state, accepted, (SELECT MAX(id) FROM events WHERE ${ENDING} = runs.id) AS ending FROM runs
      WHERE status = 'done' AND process IN (${processes.map(() => "?").join(", ")}) AND json_extract(state, '$.parent') IS NULL)
      WHERE ending IS NOT NULL ${waiting ? "AND ending IS NOT accepted " : ""}ORDER BY ending DESC`).all(...processes) as Row[];
    return rows.map((r) => JSON.parse(r.state));
  }

  /** When the run ended for the first time (ms): a remark can bring it back and end it again. */
  firstEnding(run: string): number | null {
    const e = this.db.prepare(`SELECT ts FROM events WHERE ${ENDING} = ? ORDER BY id LIMIT 1`).get(run) as Row | undefined;
    return e ? Number(e.ts) : null;
  }

  /**
   * The run a session's events and commands are for: of the open runs bound to it, the top one — a
   * nested run sits on the run whose agent it borrowed, so that run is under it until it ends.
   */
  runBySession(session: string): { run: RunState; role: string } | null {
    const bound = this.openRuns().filter((r) => Object.values(r.roles).includes(session));
    const run = bound.find((r) => !bound.some((x) => x.parent?.run === r.id));
    if (!run) return null;
    return { run, role: Object.keys(run.roles).find((k) => run.roles[k] === session)! };
  }

  /** Open nested runs working for this run. */
  childrenOf(runId: string): RunState[] {
    return this.openRuns().filter((r) => r.parent?.run === runId);
  }

  /** The Claude session a terminal session runs; another one than before starts its reading anew. */
  setTranscript(session: string, claude: string): void {
    this.db.prepare("INSERT INTO transcripts (session, claude) VALUES (?, ?) ON CONFLICT(session) DO UPDATE SET claude = excluded.claude, ino = NULL, offset = NULL WHERE claude <> excluded.claude")
      .run(session, claude);
  }

  transcript(session: string): { claude: string; seen: Seen | null } | null {
    const r = this.db.prepare("SELECT * FROM transcripts WHERE session = ?").get(session) as Row | undefined;
    return r ? { claude: r.claude, seen: r.offset === null ? null : { ino: Number(r.ino), offset: Number(r.offset) } } : null;
  }

  /** Only while the session still runs that Claude session: a reading that ends after a /clear is not the new one's. */
  setSeen(session: string, claude: string, seen: Seen): void {
    this.db.prepare("UPDATE transcripts SET ino = ?, offset = ? WHERE session = ? AND claude = ?").run(seen.ino, seen.offset, session, claude);
  }

  card(run: string): StoredCard | null {
    const r = this.db.prepare("SELECT * FROM cards WHERE run_id = ?").get(run) as Row | undefined;
    return r ? { texts: JSON.parse(r.texts), said: r.said ?? null, made: r.made === null ? null : Number(r.made) } : null;
  }

  setCard(run: string, c: StoredCard): void {
    this.db.prepare("INSERT INTO cards (run_id, texts, said, made) VALUES (?, ?, ?, ?) ON CONFLICT(run_id) DO UPDATE SET texts = excluded.texts, said = excluded.said, made = excluded.made")
      .run(run, JSON.stringify(c.texts), c.said, c.made);
  }

  /** flowd's own state that outlives a restart (`off`: when flows was switched off) */
  setting(key: string): string | null {
    const r = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as Row | undefined;
    return r ? String(r.value) : null;
  }

  setSetting(key: string, value: string | null): void {
    if (value === null) this.db.prepare("DELETE FROM settings WHERE key = ?").run(key);
    else this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  enqueue(runId: string, role: string, text: string, entry: string | null = null, now = Date.now(), person = false, pass: string | null = null): number {
    const r = this.db.prepare("INSERT INTO outbox (run_id, role, text, entry_id, created, person, pass) VALUES (?, ?, ?, ?, ?, ?, ?)").run(runId, role, text, entry, now, person ? 1 : 0, pass);
    return Number(r.lastInsertRowid);
  }

  pendingOutbox(): OutboxRow[] {
    const rows = this.db.prepare("SELECT id, run_id, role, text, entry_id, created, attempts, person, pass, spawn_token FROM outbox WHERE sent IS NULL ORDER BY id").all() as Row[];
    return rows.map((r) => ({
      id: Number(r.id), run_id: r.run_id, role: r.role, text: r.text, entry_id: r.entry_id ?? null,
      created: Number(r.created), attempts: Number(r.attempts), person: Number(r.person) === 1, pass: r.pass ?? null,
      spawnToken: r.spawn_token ?? null,
    }));
  }

  /** The newest event's id: a line's boundary, recorded just before it begins to go out. */
  lastEventId(): number {
    return Number((this.db.prepare("SELECT max(id) AS m FROM events").get() as Row).m ?? 0);
  }

  setOutboxFrom(id: number, fromEvent: number): void {
    this.db.prepare("UPDATE outbox SET from_event = ? WHERE id = ?").run(fromEvent, id);
  }

  setSpawnToken(id: number, token: string): void {
    this.db.prepare("UPDATE outbox SET spawn_token = ? WHERE id = ?").run(token, id);
  }

  /** The newest line sent to a run's role, with its boundary (null for lines sent before boundaries were kept). */
  lastSentLine(runId: string, role: string): { id: number; fromEvent: number | null } | null {
    const r = this.db.prepare("SELECT id, from_event FROM outbox WHERE run_id = ? AND role = ? AND sent IS NOT NULL ORDER BY id DESC LIMIT 1").get(runId, role) as Row | undefined;
    return r ? { id: Number(r.id), fromEvent: r.from_event === null || r.from_event === undefined ? null : Number(r.from_event) } : null;
  }

  unsentLines(runId: string, role: string): number {
    return Number((this.db.prepare("SELECT count(*) AS n FROM outbox WHERE run_id = ? AND role = ? AND sent IS NULL").get(runId, role) as Row).n);
  }

  /** What the person wrote that reached a task, oldest first: through the router (`inside`: whether that run is the task's), and straight to it. */
  said(root: string, inside: (run: string) => boolean): { ts: number; text: string }[] {
    const routed = (this.db.prepare("SELECT created AS ts, run_id, text FROM inbox WHERE state IN ('started', 'passed') AND run_id IS NOT NULL").all() as Row[]).filter((r) => inside(String(r.run_id)));
    const direct = this.db.prepare("SELECT ts, json_extract(data, '$.text') AS text FROM events WHERE run_id = ? AND type = 'person.said' ORDER BY id").all(root) as Row[];
    return [...routed, ...direct].map((r) => ({ ts: Number(r.ts), text: String(r.text) })).sort((a, b) => a.ts - b.ts);
  }

  /** What flowd answered Claude Code's own questions in a task on autopilot, nested runs included, oldest first; `call`: what was checked. */
  prompts(root: string): { ts: number; tool: string; answer: string; call?: string }[] {
    return (this.db.prepare("SELECT ts, data FROM events WHERE type = 'run.prompt' AND run_id = ? ORDER BY id").all(root) as Row[])
      .map((r) => { const d = JSON.parse(r.data); return { ts: Number(r.ts), tool: String(d.tool), answer: String(d.answer), ...(d.call ? { call: String(d.call) } : {}) }; });
  }

  /** The session a run's role was bound to last, also once the run has let it go. */
  lastSession(runId: string, role: string): string | null {
    const r = this.db.prepare("SELECT json_extract(data, '$.session') AS session FROM events WHERE type = 'role.bind' AND run_id = ? AND json_extract(data, '$.role') = ? ORDER BY id DESC LIMIT 1").get(runId, role) as Row | undefined;
    return r?.session ?? null;
  }

  /** A run's newest role.bind of a session (a refused bind in another run does not count: it is that run's). */
  lastBindIn(runId: string, session: string): { id: number; by: string; role: string; token: string | null; found: boolean; processed: boolean } | null {
    const r = this.db.prepare(`SELECT id, data, processed FROM events WHERE type = 'role.bind' AND run_id = ? AND json_extract(data, '$.session') = ? AND ${TOOK} ORDER BY id DESC LIMIT 1`).get(runId, session) as Row | undefined;
    if (!r) return null;
    const d = JSON.parse(r.data);
    return { id: Number(r.id), by: String(d.by ?? "human"), role: String(d.role ?? ""), token: typeof d.token === "string" ? d.token : null, found: d.found === true, processed: Boolean(r.processed) };
  }

  /** The run whose handled role.bind of a session is the newest of all. */
  lastBinder(session: string): string | null {
    const r = this.db.prepare(`SELECT run_id FROM events WHERE type = 'role.bind' AND processed = 1 AND json_extract(data, '$.session') = ? AND ${TOOK} ORDER BY id DESC LIMIT 1`).get(session) as Row | undefined;
    return r?.run_id ?? null;
  }

  /** Every run, open or ended, whose roles hold a session now. */
  runsHolding(session: string): string[] {
    return (this.db.prepare("SELECT state FROM runs WHERE state LIKE ?").all(`%${JSON.stringify(session).slice(1, -1)}%`) as Row[])
      .map((r) => JSON.parse(r.state) as RunState).filter((r) => Object.values(r.roles).includes(session)).map((r) => r.id);
  }

  /** Claude's turn signals for a session after an event id, oldest first. */
  claudeStatuses(session: string, afterId: number): { id: number; ts: number; event: string; claude: string | null }[] {
    return (this.db.prepare("SELECT id, ts, data FROM events WHERE type = 'claude.status' AND id > ? AND json_extract(data, '$.session') = ? ORDER BY id").all(afterId, session) as Row[])
      .map((r) => { const d = JSON.parse(r.data); return { id: Number(r.id), ts: Number(r.ts), event: String(d.event ?? ""), claude: typeof d.claude === "string" ? d.claude : null }; });
  }

  addZmxClose(session: string, run: string, token: string, endEvent: number, now = Date.now()): void {
    this.db.prepare("INSERT OR IGNORE INTO zmx_close (session, run, token, end_event, state, attempts, at) VALUES (?, ?, ?, ?, 'pending', 0, ?)").run(session, run, token, endEvent, now);
  }

  /** The ones still to act on: pending, or closing (a kill whose outcome was not recorded). */
  openZmxCloses(): ZmxClose[] {
    return (this.db.prepare("SELECT * FROM zmx_close WHERE state IN ('pending', 'closing') ORDER BY at").all() as Row[])
      .map((r) => ({ session: r.session, run: r.run, token: r.token, endEvent: Number(r.end_event), state: r.state, attempts: Number(r.attempts) }));
  }

  zmxClose(session: string): ZmxClose | null {
    const r = this.db.prepare("SELECT * FROM zmx_close WHERE session = ?").get(session) as Row | undefined;
    return r ? { session: r.session, run: r.run, token: r.token, endEvent: Number(r.end_event), state: r.state, attempts: Number(r.attempts) } : null;
  }

  markZmxClose(session: string, state: ZmxClose["state"], attempts?: number, now = Date.now()): void {
    if (attempts === undefined) this.db.prepare("UPDATE zmx_close SET state = ?, at = ? WHERE session = ?").run(state, now, session);
    else this.db.prepare("UPDATE zmx_close SET state = ?, attempts = ?, at = ? WHERE session = ?").run(state, attempts, now, session);
  }

  /** A session bound again (a reopen, a person): not this run's to close any more, unless it ends done again. */
  dropZmxClose(session: string): void {
    this.db.prepare("DELETE FROM zmx_close WHERE session = ? AND state IN ('pending', 'closing')").run(session);
  }

  markSent(id: number, now = Date.now()): void {
    this.db.prepare("UPDATE outbox SET sent = ? WHERE id = ?").run(now, id);
  }

  bumpOutbox(id: number): number {
    this.db.prepare("UPDATE outbox SET attempts = attempts + 1 WHERE id = ?").run(id);
    return Number((this.db.prepare("SELECT attempts FROM outbox WHERE id = ?").get(id) as Row).attempts);
  }

  dropOutbox(runId: string): void {
    this.db.prepare("DELETE FROM outbox WHERE run_id = ? AND sent IS NULL").run(runId);
  }

  /** A UI session from outside: kept by the SHA-256 of its cookie, so the database holds no usable cookie. */
  addLogin(tokenHash: string, user: string, name: string, expires: number): void {
    this.db.prepare("INSERT INTO logins (token_hash, user, name, expires) VALUES (?, ?, ?, ?)").run(tokenHash, user, name, expires);
  }

  login(tokenHash: string, now = Date.now()): { user: string; name: string } | null {
    this.db.prepare("DELETE FROM logins WHERE expires <= ?").run(now);
    const row = this.db.prepare("SELECT user, name FROM logins WHERE token_hash = ?").get(tokenHash) as Row | undefined;
    return row ? { user: row.user, name: row.name } : null;
  }

  dropLogin(tokenHash: string): void {
    this.db.prepare("DELETE FROM logins WHERE token_hash = ?").run(tokenHash);
  }

  /** Where a run's conversation is, as the chat adapter that opened it returned it. */
  addQuestion(q: Question): void {
    this.db.prepare("INSERT INTO questions (token, run_id, entry_id, iteration, role, url, created, adapter) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(q.token, q.run, q.entry, q.iteration, q.role, q.url, q.created, q.adapter ?? null);
  }

  question(token: string): Question | null {
    const r = this.db.prepare("SELECT * FROM questions WHERE token = ?").get(token) as Row | undefined;
    return r ? toQuestion(r) : null;
  }

  /** Questions a plugin's pages took and flowd has not told it to close yet. */
  openAdapterQuestions(): Question[] {
    return (this.db.prepare("SELECT * FROM questions WHERE adapter IS NOT NULL AND closed IS NULL").all() as Row[]).map(toQuestion);
  }

  closeQuestion(token: string, now: number): void {
    this.db.prepare("UPDATE questions SET closed = ? WHERE token = ?").run(now, token);
  }

  /** The person sent the page (the draft goes: what was sent is the state now), or saved a draft. */
  setAnswer(token: string, answer: Answer, now: number): void {
    this.db.prepare("UPDATE questions SET answer = ?, answered = ?, draft = NULL WHERE token = ?").run(JSON.stringify(answer), now, token);
  }

  setDraft(token: string, draft: Answer): void {
    this.db.prepare("UPDATE questions SET draft = ? WHERE token = ?").run(JSON.stringify(draft), token);
  }

  addMessage(text: string, now: number, autopilot = false): number {
    return Number(this.db.prepare("INSERT INTO inbox (text, created, autopilot) VALUES (?, ?, ?)").run(text, now, autopilot ? 1 : 0).lastInsertRowid);
  }

  /** The person's messages, newest first. */
  messages(limit = 50): InboxMessage[] {
    return (this.db.prepare("SELECT * FROM inbox ORDER BY id DESC LIMIT ?").all(limit) as Row[]).map(toMessage);
  }

  inboxMessage(id: number): InboxMessage | null {
    const row = this.db.prepare("SELECT * FROM inbox WHERE id = ?").get(id) as Row | undefined;
    return row ? toMessage(row) : null;
  }

  routeMessage(id: number, to: Pick<InboxMessage, "state" | "run" | "note" | "answer">): void {
    this.db.prepare("UPDATE inbox SET state = ?, run_id = ?, note = ?, answer = ? WHERE id = ?").run(to.state, to.run, to.note, to.answer, id);
  }

  addReview(r: Review): void {
    this.db.prepare("INSERT INTO reviews (id, run_id, entry_id, iteration, role, note, created) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(r.id, r.run, r.entry, r.iteration, r.role, r.note, r.created);
  }

  putCall(c: { run: string; key: string; text: string; note: string; file?: string }, now: number): void {
    this.db.prepare("INSERT OR REPLACE INTO calls (run_id, key, text, note, file, created) VALUES (?, ?, ?, ?, ?, ?)")
      .run(c.run, c.key, c.text, c.note, c.file ?? null, now);
  }

  call(run: string): Call | null {
    const r = this.db.prepare("SELECT * FROM calls WHERE run_id = ?").get(run) as Row | undefined;
    return r ? toCall(r) : null;
  }

  /** Calls the messenger has not got, oldest first. */
  openCalls(): Call[] {
    return (this.db.prepare("SELECT * FROM calls WHERE sent IS NULL ORDER BY created, rowid").all() as Row[]).map(toCall);
  }

  /** Notes what happened to a call, unless the run has another one by now. */
  markCall(run: string, key: string, what: "bannered" | "repeated" | "tried" | "sent", now: number): void {
    this.db.prepare(`UPDATE calls SET ${what} = ? WHERE run_id = ? AND key = ?`).run(now, run, key);
  }

  /** New words for a call that stays what it is: when it was made and told does not change. */
  rewordCall(run: string, text: string, note: string): void {
    this.db.prepare("UPDATE calls SET text = ?, note = ? WHERE run_id = ?").run(text, note, run);
  }

  dropCall(run: string): void { this.db.prepare("DELETE FROM calls WHERE run_id = ?").run(run); }

  /** Reviews whose end flowd has not seen yet, oldest first. */
  openReviews(): Review[] {
    return (this.db.prepare("SELECT * FROM reviews WHERE ended IS NULL ORDER BY created, rowid").all() as Row[]).map((r) => ({
      id: r.id, run: r.run_id, entry: r.entry_id, iteration: Number(r.iteration), role: r.role, note: r.note, created: Number(r.created),
    }));
  }

  /** False when it was ended already: its end is told once. */
  endReview(id: string, now: number): boolean {
    return Number(this.db.prepare("UPDATE reviews SET ended = ? WHERE id = ? AND ended IS NULL").run(now, id).changes) > 0;
  }

  chatOf(runId: string): { adapter: string; address: string } | null {
    const row = this.db.prepare("SELECT adapter, address FROM chats WHERE run_id = ?").get(runId) as Row | undefined;
    return row ? { adapter: row.adapter, address: row.address } : null;
  }

  setChat(runId: string, adapter: string, address: string): void {
    this.db
      .prepare("INSERT INTO chats (run_id, adapter, address) VALUES (?, ?, ?) ON CONFLICT(run_id) DO UPDATE SET adapter = excluded.adapter, address = excluded.address")
      .run(runId, adapter, address);
  }

  runByChat(adapter: string, address: string): RunState | null {
    const row = this.db.prepare("SELECT run_id FROM chats WHERE adapter = ? AND address = ?").get(adapter, address) as Row | undefined;
    return row ? this.getRun(row.run_id) : null;
  }

  /** status_at is when the session entered its status: the same status reported again keeps it (hibernate measures idleness from it) */
  setSessionStatus(session: string, status: string, at = Date.now()): void {
    this.db
      .prepare("INSERT INTO sessions (session_id, status, status_at) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET status = excluded.status, status_at = CASE WHEN sessions.status = excluded.status THEN sessions.status_at ELSE excluded.status_at END")
      .run(session, status, at);
  }

  /** The Claude Code session id a zmx session's own agent reports from. */
  sessionClaude(session: string): string | null {
    const row = this.db.prepare("SELECT claude FROM sessions WHERE session_id = ?").get(session) as Row | undefined;
    return row?.claude ?? null;
  }

  setSessionClaude(session: string, claude: string, at = Date.now()): void {
    this.db
      .prepare("INSERT INTO sessions (session_id, status, status_at, claude) VALUES (?, 'idle', ?, ?) ON CONFLICT(session_id) DO UPDATE SET claude = excluded.claude")
      .run(session, at, claude);
  }

  /** Since when the session has had its current status. */
  sessionStatusAt(session: string): number | null {
    const row = this.db.prepare("SELECT status_at FROM sessions WHERE session_id = ?").get(session) as Row | undefined;
    return row ? Number(row.status_at) : null;
  }

  sessionStatus(session: string): string | null {
    const row = this.db.prepare("SELECT status FROM sessions WHERE session_id = ?").get(session) as Row | undefined;
    return row ? row.status : null;
  }
}
