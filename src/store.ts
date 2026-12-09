import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { TERMINAL } from "./types.ts";
import type { Answer, FlowEvent, Question, RunState } from "./types.ts";

export interface StoredEvent extends FlowEvent { id: number; ts: number; processed: boolean }
/** `person`: a line a person wrote (a chat message, an answer), typed even while the run is held */
/** `pass`: for a step's line, the round and attempt of the step it was written for (engine `passOf`) */
export interface OutboxRow { id: number; run_id: string; role: string; text: string; entry_id: string | null; created: number; attempts: number; person: boolean; pass: string | null }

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
`;

/** A run's events, newest first: by run_id or by data.run, each half served by its own index. */
export const RUN_EVENTS = "SELECT * FROM events WHERE run_id = ? OR json_extract(data, '$.run') = ? ORDER BY id DESC LIMIT ?";

// node:sqlite rows are untyped records
type Row = Record<string, any>;
const OPEN = `status NOT IN (${TERMINAL.map((s) => `'${s}'`).join(", ")})`;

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
    const rows = this.db.prepare("SELECT id, run_id, role, text, entry_id, created, attempts, person, pass FROM outbox WHERE sent IS NULL ORDER BY id").all() as Row[];
    return rows.map((r) => ({
      id: Number(r.id), run_id: r.run_id, role: r.role, text: r.text, entry_id: r.entry_id ?? null,
      created: Number(r.created), attempts: Number(r.attempts), person: Number(r.person) === 1, pass: r.pass ?? null,
    }));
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

  setSessionStatus(session: string, status: string, at = Date.now()): void {
    this.db
      .prepare("INSERT INTO sessions (session_id, status, status_at) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET status = excluded.status, status_at = excluded.status_at")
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

  sessionStatus(session: string): string | null {
    const row = this.db.prepare("SELECT status FROM sessions WHERE session_id = ?").get(session) as Row | undefined;
    return row ? row.status : null;
  }
}
