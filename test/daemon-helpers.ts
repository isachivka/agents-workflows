import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Flowd, type FlowdOptions } from "../src/daemon.ts";
import { EMPTY_INPUT_COLUMN, agentLine, type Hold, type ReviewOpts, type ReviewResult, type RowStatus, type SessionInfo, type SpawnOpts, type Terminal } from "../src/agterm.ts";
import type { DraftBox } from "../src/input.ts";

/** A Claude Code draft as the attributed reading gives it, the caret at its end unless said otherwise. */
export const draftBox = (rows: string[], atEnd = true): DraftBox =>
  ({ state: "draft", rows, caret: [2 + rows[rows.length - 1].length, rows.length - 1], atEnd });

export class FakeAgterm implements Terminal {
  calls: string[] = [];
  sessions: SessionInfo[] = [];
  n = 0;
  failSpawn = 0;
  /** spawns that open the session and then fail, as when flowd dies right after agterm answered */
  lostSpawn = 0;
  failType = 0;
  /** how spawned ids start: `S` (agterm), `zmx:Z` for a fake zmx */
  prefix = "S";
  trees = 0;

  async spawn(o: SpawnOpts): Promise<string> {
    if (this.failSpawn > 0) { this.failSpawn--; throw new Error("no agterm"); }
    const id = `${this.prefix}${++this.n}`;
    const labels = o.labels ? ` | ${Object.entries(o.labels).map(([k, v]) => `${k}=${v}`).join(" ")}` : "";
    this.calls.push(`spawn ${id} ${o.workspace} | ${o.name} | ${o.cwd} | ${agentLine(o.spawn, o.prompt)}${labels}`);
    this.sessions.push({ id, name: o.name, cwd: o.cwd, workspace: o.workspace, ...(o.labels ? { labels: { ...o.labels } } : {}) });
    if (this.lostSpawn > 0) { this.lostSpawn--; throw new Error("lost the answer"); }
    return id;
  }
  async spawnBeside(o: SpawnOpts, beside: string): Promise<string> {
    const id = `${beside}:right`;
    this.calls.push(`beside ${id} | ${o.cwd} | ${agentLine(o.spawn, o.prompt)}`);
    this.sessions.push({ id, name: `${o.name}`, cwd: o.cwd, workspace: o.workspace });
    return id;
  }
  async type(session: string, text: string): Promise<void> {
    if (this.down) throw new Error("no agterm");
    if (this.failType > 0) { this.failType--; throw new Error("session gone"); }
    this.calls.push(`type ${session} ${text}`);
  }
  async focus(session: string): Promise<void> { this.calls.push(`focus ${session}`); }
  async close(session: string): Promise<void> { this.calls.push(`close ${session}`); this.sessions = this.sessions.filter((s) => s.id !== session); }
  async tree(): Promise<SessionInfo[]> { this.trees++; if (this.down) throw new Error("no agterm"); return this.sessions; }
  /** caret column per surface; a missing surface reads as an empty input box */
  columns = new Map<string, number>();
  async cursorColumn(surface: string): Promise<number> {
    const c = this.columns.get(surface);
    if (c === -1) throw new Error("hidden surface");
    return c ?? 2;
  }
  /** a session's input box as the attributed reading gives it; absent: it cannot be read that way */
  boxes = new Map<string, DraftBox>();
  async inputBox(session: string): Promise<DraftBox | null> {
    const b = this.boxes.get(session);
    return b ? { ...b, rows: [...b.rows], caret: [...b.caret] } : null;
  }
  /** Ctrl+U as Claude Code does it with the caret at the end: the last row's text, then the line break */
  private ctrlU(session: string): void {
    const b = this.boxes.get(session);
    if (!b || b.state !== "draft" || !b.atEnd) return;
    const rows = b.rows[b.rows.length - 1] !== "" ? [...b.rows.slice(0, -1), ""] : b.rows.slice(0, -1);
    if (rows.length === 0 || (rows.length === 1 && rows[0] === "")) this.boxes.set(session, { state: "placeholder", rows: ["Try something"], caret: [2, 0], atEnd: false });
    else this.boxes.set(session, draftBox(rows));
  }
  /** agterm stopped: neither its list nor an input box can be read, nothing can be typed */
  down = false;
  async userInput(session: string): Promise<Hold | null> {
    if (this.down) return "unreachable";
    const info = this.sessions.find((s) => s.id === session);
    if (!info) return "missing";
    if (info.overlay) return "covered";
    const box = this.boxes.get(session);
    if (box) return box.state === "draft" || box.state === "preview" ? box.state : box.state === "unknown" ? "unclear" : null;
    if (!info.surface) return null;
    try {
      return (await this.cursorColumn(info.surface)) > EMPTY_INPUT_COLUMN ? "draft" : null;
    } catch {
      return "unreachable";
    }
  }
  /** open reviews by id: what ends each one's wait, one per waiter */
  reviews = new Map<string, { end: (r: ReviewResult) => void; fail: (e: Error) => void }>();
  failReview: string | undefined;
  /** how many times a review's end was waited for */
  reviewWaits = 0;
  async openReview(session: string, o: ReviewOpts): Promise<string> {
    if (this.failReview) throw new Error(this.failReview);
    const id = `R${this.calls.filter((c) => c.startsWith("review ")).length + 1}`;
    this.calls.push(`review ${session} ${JSON.stringify(o)}`);
    return id;
  }
  reviewResult(id: string, signal: AbortSignal): Promise<ReviewResult> {
    this.reviewWaits++;
    return new Promise((end, fail) => {
      this.reviews.set(id, { end, fail });
      signal.addEventListener("abort", () => fail(new Error("aborted")));
    });
  }
  /** what a banner's call answers; throws when it is an Error */
  banner: boolean | Error = true;
  async notify(session: string, o: { title: string; body: string; sound: boolean }): Promise<boolean> {
    if (this.banner instanceof Error) throw this.banner;
    this.calls.push(`banner ${session} | ${o.title} | ${o.body}${o.sound ? " | sound" : ""}`);
    return this.banner;
  }
  async setStatus(session: string, status: RowStatus): Promise<void> {
    this.calls.push(`status ${session} ${status}`);
    this.sessions.find((s) => s.id === session)!.status = status === "idle" ? undefined : status;
  }
  async cancelReview(id: string): Promise<void> { this.calls.push(`cancel ${id}`); }
  async reloadHooks(): Promise<void> { this.calls.push("hooks reload"); }
  screens = new Map<string, string>();
  onPress: ((session: string, keys: string) => void) | undefined;
  /** how many reads of a screen fail first, as agterm's for a session not drawn yet */
  unrealized = 0;
  async text(session: string): Promise<string> {
    if (this.unrealized > 0) { this.unrealized--; throw new Error("session not realized"); }
    return this.screens.get(session) ?? "";
  }
  async press(session: string, keys: string): Promise<void> {
    this.calls.push(`press ${session} ${JSON.stringify(keys)}`);
    if (keys === "\x15") this.ctrlU(session);
    this.onPress?.(session, keys);
  }
  typed(): string[] { return this.calls.filter((c) => c.startsWith("type ")); }
  addSession(...ids: string[]): this {
    for (const id of ids) this.sessions.push({ id, name: id, cwd: "/", workspace: "W", surface: `surface:${id}:left` });
    return this;
  }
}

export const TEST_PLUGIN = `const g = globalThis as any;
export default {
  name: "test",
  events: ["ping"],
  watch(w: any, ctx: any) {
    if (!w.run) {
      if (w.with.fail) throw new Error("test cannot " + w.with.fail);
      (g.__flowsSubs ??= []).push(w);
      g.__flowsCtx = ctx;
      (g.__flowsCtxOf ??= new Map()).set(w, ctx);
      return () => { g.__flowsSubs = g.__flowsSubs.filter((x: any) => x !== w); };
    }
    (g.__flowsWatches ??= []).push(w.run + "/" + w.entry);
    (g.__flowsPrevious ??= []).push(w.previous ?? null);
    return () => {};
  },
  actions: { post(args: any) { if (args.fail) throw new Error("post failed"); } },
};
`;
/** A messenger that records what flowd asks of it; `chatFail()` makes post throw. */
export const CHAT_PLUGIN = `const g = globalThis as any;
let n = 0;
export default {
  name: "fakechat",
  chat: {
    async open(run: any) { await new Promise((r) => setTimeout(r, 5)); (g.__flowsChat ??= []).push("open " + run.id + " " + (run.title ?? "")); (g.__flowsChatNames ??= []).push(run.name); return "T" + ++n; },
    async rename(address: string, name: string) { (g.__flowsChat ??= []).push("rename " + address + " " + name); },
    async post(address: string, m: any) { if (g.__flowsChatFail) throw new Error("no rights"); (g.__flowsChat ??= []).push("post " + address + " " + m.text + (m.file ? " +" + m.file : "")); },
    async close(address: string, end: any) { (g.__flowsChat ??= []).push("close " + address + " " + end.outcome); },
    async reopen(address: string) { (g.__flowsChat ??= []).push("reopen " + address); },
  },
  start(ctx: any) { g.__flowsChatCtx = ctx; },
};
`;
export const CHAT_ON = { "plugins/fakechat.ts": CHAT_PLUGIN, "plugins.yaml": "fakechat: {}\n" };
export const chatLog = (): string[] => ((globalThis as any).__flowsChat ??= []);
export const chatCtx = (): any => (globalThis as any).__flowsChatCtx;
/** the names flowd opened conversations with */
export const chatNames = (): string[] => ((globalThis as any).__flowsChatNames ??= []);
export const resetChat = (fail = false) => { (globalThis as any).__flowsChat = []; (globalThis as any).__flowsChatNames = []; (globalThis as any).__flowsChatFail = fail; };
/** A login provider: `?ok=1&id=<user>` passes, anything else is refused. */
export const LOGIN_PLUGIN = `export default {
  name: "fakelogin",
  login: {
    page(o: any) { return '<a href="/auth/fakelogin?ok=1&id=5">log in</a> back to ' + o.callback; },
    verify(q: any) { return q.ok === "1" ? { user: q.id, name: "Ann" } : { error: "bad signature" }; },
  },
};
`;
export const LOGIN_ON = { "plugins/fakelogin.ts": LOGIN_PLUGIN, "plugins.yaml": "fakelogin: {}\n" };
export const subs = (): any[] => ((globalThis as any).__flowsSubs ??= []);
export const pluginCtx = (): any => (globalThis as any).__flowsCtx;
/** The ctx the host gave one subscription: emitting through it is emitting as that subscription. */
export const ctxOf = (w: any): any => (globalThis as any).__flowsCtxOf?.get(w);
export const resetSubs = () => { (globalThis as any).__flowsSubs = []; };

export const STEP_FILES: Record<string, string> = {
  "steps/b.md": "---\nsummary: b\n---\nDo B for {{run.id}}\n",
  "steps/c.md": "---\nsummary: c\n---\nDo C\n",
};

export const proc = (steps: string, extra = "", name = "p"): Record<string, string> => ({
  [`processes/${name}.yaml`]: `description: d\ncwd: /tmp\n${extra}roles: {pm: {spawn: claude}}\nsteps:\n${steps}`,
});

export function makeHome(files: Record<string, string>): string {
  const home = mkdtempSync(join(tmpdir(), "flows-home-"));
  for (const [rel, text] of Object.entries({ "plugins/test.ts": TEST_PLUGIN, ...files })) {
    mkdirSync(dirname(join(home, rel)), { recursive: true });
    writeFileSync(join(home, rel), text);
  }
  return home;
}

/** A translator that never reaches codex: "[translated] " and the text it got. */
export const FAKE_TRANSLATE = [process.execPath, "-e",
  'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => process.stdout.write("[translated] " + s));'];

export async function startFlowd(home: string, opts: Partial<FlowdOptions> = {}) {
  const clock = { t: 1_000_000 };
  const agterm = (opts.agterm as FakeAgterm | undefined) ?? new FakeAgterm();
  const f = new Flowd({
    home, statePath: join(home, "state.db"), agterm, pluginDirs: [join(home, "plugins")], now: () => clock.t,
    tickMs: 0, flushMs: 0, titleMs: 0, gapMs: 2_000, spawnGraceMs: 15_000, watchDefs: false, retryBaseMs: 10, log: () => {},
    // the folder-trust screen is polled in real time, 30 times: a second apart, a test spawning into an
    // untrusted folder would wait 30 s for it at close
    trustPollMs: 1,
    pauseKeyDelayMs: 1, // between an agent's Esc and what follows it
    draftKeyMs: 1, // between a stale draft's Ctrl+U and the next reading
    claudeConfig: join(home, "no-claude.json"), // never the real ~/.claude.json
    claudeDir: join(home, "claude"), // nor ~/.claude
    codexDir: join(home, "codex"), // nor ~/.codex
    translate: FAKE_TRANSLATE, // never the real codex
    cardCommand: [process.execPath, "-e", "process.exit(1)"], // nor the real claude
    askedCommand: [process.execPath, "-e", "process.exit(1)"],
    presence: async () => null, // nor this Mac's keyboard and lock screen
    ...opts,
  });
  // an event loop that feeds itself never lets idle() return and writes to the database until the
  // disk fills: fail the test instead
  const addEvent = f.store.addEvent.bind(f.store);
  let events = 0;
  f.store.addEvent = (...args: Parameters<typeof addEvent>) => {
    if (++events > 5_000) throw new Error("over 5000 events in one test: an event loop feeds itself");
    return addEvent(...args);
  };
  await f.init();
  return { f, clock, agterm };
}

/** Lets queued events and deliveries run to a fixed point. */
export async function settle(f: Flowd): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await f.idle();
    await f.flush();
  }
  await f.idle();
}

export const watches = (): string[] => ((globalThis as any).__flowsWatches ??= []);
export const resetWatches = () => { (globalThis as any).__flowsWatches = []; (globalThis as any).__flowsPrevious = []; };
/** What each wait's watch was given as `previous`, in arming order. */
export const previouses = (): unknown[] => ((globalThis as any).__flowsPrevious ??= []);
