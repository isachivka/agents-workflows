import { existsSync, readdirSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { CORE_EVENTS, parseDuration } from "./defs.ts";
import type { Dict, FlowEvent, Outcome } from "./types.ts";

export interface PluginEvent { type: string; data?: Dict; outcome?: Outcome; run?: string; entry?: string }
/** A wait (run and entry set) or a trigger subscription (no run; shared by `processes`). */
export interface Watch {
  type: string;
  with: Dict;
  cwd: string;
  run?: string;
  entry?: string;
  vars: Record<string, string>;
  processes?: string[];
  /** A wait re-armed in the same iteration: the event that last woke its entry. */
  previous?: { type: string; data: Dict };
}
/** What a chat adapter hands flowd: a message the person wrote in a run's conversation. */
export interface ChatMessage { address: string; text: string; from: string }
/** A messenger: one conversation per run (a topic, a channel, a thread). */
export interface ChatAdapter {
  /** opens the run's conversation, called `run.name`; returns its address, kept by flowd */
  open(run: { id: string; process: string; title?: string; name: string }, ctx: PluginCtx): Promise<string> | string;
  /** the run's name changed (its title came or changed) while its conversation is open */
  rename?(address: string, name: string, ctx: PluginCtx): Promise<unknown> | unknown;
  post(address: string, msg: { text: string; file?: string }, ctx: PluginCtx): Promise<unknown> | unknown;
  close(address: string, end: { outcome: "done" | "stopped" }, ctx: PluginCtx): Promise<unknown> | unknown;
  /** the run's ended conversation is in use again: its run was reopened */
  reopen?(address: string, ctx: PluginCtx): Promise<unknown> | unknown;
}
/** `awayMs`: how long without input at the computer before a run's call goes to the messenger; 0: at once, no banners */
export interface ActiveChat { name: string; chat: ChatAdapter; ctx: PluginCtx; awayMs: number }
/** A way to log in to the UI from outside: a page with the provider's button, and its callback's check. */
export interface LoginProvider {
  /** the login page's body: the provider's button, which comes back to `callback` (/auth/<plugin name>) */
  page(o: { callback: string }, ctx: PluginCtx): string;
  /** the callback's query → who logged in, or why not; `callback` is the redirect URI the page used */
  verify(query: Record<string, string>, o: { callback: string }, ctx: PluginCtx):
    Promise<{ user: string; name: string } | { error: string }> | { user: string; name: string } | { error: string };
}
export interface ActiveLogin { name: string; login: LoginProvider; ctx: PluginCtx }
/**
 * Pages served somewhere else than flowd's own listener (docs/reports.md). The adapter hands the person's
 * answers back through `ctx.answer`, each once; drafts are its own business.
 */
export interface PagesAdapter {
  /**
   * the question page: `fragment` is the agent's file as written, or `link` a page the agent made itself, whose
   * answers the adapter must be able to read (refuse it otherwise); `id` is flowd's own (32 hex)
   */
  ask(q: { id: string; run: string; process: string; entry: string; title: string; fragment?: string; link?: string }, ctx: PluginCtx): Promise<{ url: string }> | { url: string };
  /** the question takes no more answers: the run left the entry that asked, or ended */
  close(id: string, ctx: PluginCtx): Promise<unknown> | unknown;
  /** throws when `flow say --link` should not post the link (a page that does not exist) */
  check?(url: string, ctx: PluginCtx): Promise<unknown> | unknown;
}
export interface ActivePages { name: string; pages: PagesAdapter; ctx: PluginCtx }
export interface PageAnswer { id: string; answer: unknown }
export interface PluginCtx {
  emit(e: PluginEvent): void;
  /** a chat adapter: a message in a run's conversation, from someone the adapter lets write */
  message(m: ChatMessage): void;
  /** a pages adapter: the person answered the question flowd asked under `id` */
  answer(a: PageAnswer): void;
  log(msg: string): void;
  error(err: unknown, w?: Watch): void;
  config: Dict;
}
export interface Plugin {
  name: string;
  events?: string[];
  start?(ctx: PluginCtx): unknown;
  /** returns (or resolves to) what stops the watch; a throw or a rejection fails only this watch, which is retried */
  watch?(w: Watch, ctx: PluginCtx): WatchStop | void | Promise<WatchStop | void>;
  actions?: Record<string, (args: Dict, ctx: PluginCtx) => unknown>;
  /** What a run is about, in words (a PR's title), from its vars; flowd keeps it in vars.title. */
  title?(run: { vars: Record<string, string>; cwd: string }, ctx: PluginCtx): Promise<string | undefined> | string | undefined;
  /** when flowd stops: end what `start` began (a poll, a socket) */
  stop?(ctx: PluginCtx): Promise<unknown> | unknown;
  /** a messenger for runs' conversations; it is the active one when plugins.yaml has its section */
  chat?: ChatAdapter;
  /** a login for the UI from outside (FLOWD_PUBLIC_URL); active like chat */
  login?: LoginProvider;
  /** question pages (and the links agents post) served elsewhere; active like chat */
  pages?: PagesAdapter;
}
export interface PluginStatus {
  name: string;
  source: string;
  events: string[];
  actions: string[];
  /** the newest error still standing: one goes when what failed works again, or nobody waits on it */
  lastError: string | null;
  /** when it happened, ms */
  lastErrorAt: number | null;
  watches: { run: string | null; entry: string | null; type: string; processes: string[] | null; error: string | null }[];
}

export type WatchStop = () => unknown;
interface Loaded { plugin: Plugin; ctx: PluginCtx; source: string; /** by what failed: a watch's key, or one of the names below */ errors: Map<string, { text: string; at: number }> }
interface Active { key: string; w: Watch; stop?: WatchStop; error?: string; attempt: number; retry?: ReturnType<typeof setTimeout> }

export const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const key = (run: string, entry: string) => `${run}\u0000${entry}`;
const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
export const subscriptionKey = (w: Pick<Watch, "type" | "cwd" | "with">) => `trigger\u0000${w.type}\u0000${w.cwd}\u0000${stable(w.with)}`;
const keyOf = (w: Watch) => (w.run ? key(w.run, w.entry ?? "") : subscriptionKey(w));
const RESERVED = new Set(["flow", "signal"]);
// what failed when it is no watch and no action (an action's error is kept under its name)
const PLUGIN = "plugin", ADAPTER = "adapter", TITLE = "title";
/** `away_after` of the messenger's section, in ms; absent or 0: off */
function awayAfter(v: unknown): number {
  if (v === undefined || v === null || v === 0 || v === "0") return 0;
  try {
    const ms = parseDuration(v);
    if (ms >= 60_000) return ms;
  } catch { /* told below */ }
  throw new Error(`away_after: ${JSON.stringify(v)} is not a duration of 1m or more (5m, 1h; 0 turns it off): the messenger gets everything at once`);
}
const isThenable = (v: unknown): v is PromiseLike<unknown> => !!v && (typeof v === "object" || typeof v === "function") && typeof (v as { then?: unknown }).then === "function";
const kindOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "an array" : typeof v === "object" ? "an object" : `a ${typeof v}`);

export class PluginHost {
  loaded = new Map<string, Loaded>();
  loadErrors: Record<string, string> = {};
  active = new Map<string, Active>();
  dirs: string[];
  config: Record<string, Dict>;
  sink: (e: FlowEvent) => void;
  onMessage: (adapter: string, m: ChatMessage) => void;
  onAnswer: (adapter: string, a: PageAnswer) => void;
  log: (m: string) => void;
  retryBaseMs: number;
  /** A failed wait's retry asks for its Watch as it is now (the run's vars may have changed); null: the run no longer waits there. */
  refresh?: (w: Watch) => Watch | null;

  constructor(o: { dirs: string[]; config: Record<string, Dict>; sink: (e: FlowEvent) => void; log?: (m: string) => void; retryBaseMs?: number; refresh?: (w: Watch) => Watch | null;
    onMessage?: (adapter: string, m: ChatMessage) => void; onAnswer?: (adapter: string, a: PageAnswer) => void }) {
    this.dirs = o.dirs;
    this.config = o.config;
    this.sink = o.sink;
    this.onMessage = o.onMessage ?? (() => {});
    this.onAnswer = o.onAnswer ?? (() => {});
    this.log = o.log ?? ((m) => console.error(m));
    this.retryBaseMs = o.retryBaseMs ?? 5_000;
    this.refresh = o.refresh;
  }

  async load(): Promise<void> {
    for (const dir of this.dirs) {
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts")).sort()) {
        const file = join(dir, f);
        try {
          const mod = await import(pathToFileURL(file).href);
          const plugin = mod.default as Plugin;
          if (!plugin || typeof plugin !== "object" || typeof plugin.name !== "string" || !/^[a-z][a-z0-9-]*$/.test(plugin.name)) {
            throw new Error("the default export must be a plugin object with a lowercase name");
          }
          if (RESERVED.has(plugin.name)) throw new Error(`plugin name ${plugin.name} is reserved`);
          this.add(plugin, file);
          delete this.loadErrors[plugin.name];
        } catch (e) {
          this.loadErrors[basename(f, ".ts")] = msg(e);
          this.log(`plugin ${file}: ${msg(e)}`);
        }
      }
    }
    for (const kind of ["chat", "login", "pages"] as const) {
      const a = this.activeOf(kind);
      if (a && "error" in a) this.loadErrors[kind] = a.error;
      else delete this.loadErrors[kind];
    }
    const c = this.activeOf("chat");
    if (c && "plugin" in c) {
      try { awayAfter(c.ctx.config.away_after); } catch (e) { this.failed(c.plugin.name, "away_after", e); this.log(`[${c.plugin.name}] ${msg(e)}`); }
    }
  }

  /** The plugin providing `kind` whose name has a section in plugins.yaml; two are an error. */
  private activeOf(kind: "chat" | "login" | "pages"): Loaded | { error: string } | null {
    const on = [...this.loaded.values()].filter((l) => l.plugin[kind] && l.plugin.name in this.config);
    const what = { chat: "chat adapters", login: "logins", pages: "pages adapters" }[kind];
    if (on.length > 1) return { error: `two ${what} are set up (${on.map((l) => l.plugin.name).join(", ")}): keep one section in plugins.yaml` };
    return on[0] ?? null;
  }

  /** The active chat adapter: a plugin with `chat` whose name has a section in plugins.yaml. */
  chat(): ActiveChat | { error: string } | null {
    const a = this.activeOf("chat");
    if (!a || !("plugin" in a)) return a;
    let awayMs = 0;
    try { awayMs = awayAfter(a.ctx.config.away_after); } catch { /* said at load */ }
    return { name: a.plugin.name, chat: a.plugin.chat!, ctx: a.ctx, awayMs };
  }

  /** The active pages adapter: a plugin with `pages` whose name has a section in plugins.yaml. */
  pagesAdapter(): ActivePages | { error: string } | null {
    const a = this.activeOf("pages");
    return a && "plugin" in a ? { name: a.plugin.name, pages: a.plugin.pages!, ctx: a.ctx } : a;
  }

  /** The active login for the UI from outside. */
  login(): ActiveLogin | { error: string } | null {
    const a = this.activeOf("login");
    return a && "plugin" in a ? { name: a.plugin.name, login: a.plugin.login!, ctx: a.ctx } : a;
  }

  /** Shown in Settings → Plugins; a chat adapter's failure does not fail the run that caused it. */
  fault(name: string, e: unknown): void {
    this.failed(name, ADAPTER, e);
    this.log(`[${name}] ${msg(e)}`);
  }

  /** The adapter did what it was asked: the error of an earlier try goes. */
  works(name: string): void {
    this.loaded.get(name)?.errors.delete(ADAPTER);
  }

  private failed(name: string, source: string, e: unknown): void {
    const errors = this.loaded.get(name)?.errors;
    errors?.delete(source); // set again at the end: the newest is last
    errors?.set(source, { text: msg(e), at: Date.now() });
  }

  add(plugin: Plugin, source = "inline"): void {
    const name = plugin.name;
    const ctx: PluginCtx = {
      config: this.config[name] ?? {},
      log: (m) => this.log(`[${name}] ${m}`),
      error: (err, w) => {
        const a = w ? this.active.get(keyOf(w)) : undefined;
        const source = a?.key ?? PLUGIN;
        if (err === null || err === undefined) { // the plugin works again
          if (w && !a) return; // a watch dropped meanwhile took its error with it
          this.loaded.get(name)?.errors.delete(source);
          if (a) a.error = undefined;
          return;
        }
        this.failed(name, source, err);
        if (a) a.error = msg(err);
        this.log(`[${name}] ${msg(err)}`);
      },
      emit: (e) => this.emitFrom(name, e),
      message: (m) => this.onMessage(name, m),
      answer: (a) => this.onAnswer(name, a),
    };
    this.loaded.set(name, { plugin, ctx, source, errors: new Map() });
  }

  private emitFrom(name: string, e: PluginEvent, subscription?: string): void {
    const type = e.type.startsWith(`${name}.`) ? e.type : `${name}.${e.type}`;
    const ev: FlowEvent = { type, data: e.data ?? {}, outcome: e.outcome, run: e.run, entry: e.entry, source: name };
    if (subscription && !e.run) ev.subscription = subscription; // starts only the processes that asked for it
    try {
      this.sink(ev);
    } catch (err) {
      // the plugin called emit from its own timer or socket: a throw back into it would end flowd, so the
      // failure stays with the plugin (and the watch that sent it), where its status shows it
      const why = `${type}: flowd could not take the event: ${msg(err)}`;
      const a = this.active.get(subscription && !e.run ? subscription : key(e.run ?? "", e.entry ?? ""));
      if (a) a.error = why;
      this.failed(name, a?.key ?? PLUGIN, why);
      this.log(`[${name}] ${why}`);
    }
  }

  eventTypes(): Set<string> {
    const types = new Set(CORE_EVENTS);
    for (const { plugin } of this.loaded.values()) for (const e of plugin.events ?? []) types.add(`${plugin.name}.${e}`);
    return types;
  }

  actionNames(): Set<string> {
    const names = new Set<string>();
    for (const { plugin } of this.loaded.values()) for (const a of Object.keys(plugin.actions ?? {})) names.add(`${plugin.name}.${a}`);
    return names;
  }

  startAll(): void {
    for (const l of this.loaded.values()) {
      if (!l.plugin.start) continue;
      try {
        Promise.resolve(l.plugin.start(l.ctx)).catch((e) => l.ctx.error(e));
      } catch (e) {
        l.ctx.error(e);
      }
    }
  }

  /** A wait is keyed by its run and entry, a trigger subscription by type, cwd and with. */
  watch(w: Watch): void {
    const k = keyOf(w);
    this.drop(k);
    const a: Active = { key: k, w, attempt: 0 };
    this.active.set(k, a);
    this.arm(a);
  }

  private arm(a: Active): void {
    const l = this.loaded.get(a.w.type.split(".")[0]);
    if (!l?.plugin.watch) return; // flow.* and signal.* arrive without a watcher
    const live = () => this.active.get(a.key) === a;
    // the watch's own failure, not flowd's: shown on this watch and retried; other watches go on
    const failed = (e: unknown) => {
      if (!live()) { // dropped meanwhile: the key may belong to a newer watch now, which must not wear this error
        this.log(`[${l.plugin.name}] ${a.w.type}: ${msg(e)} (the watch had already been dropped)`);
        return;
      }
      l.ctx.error(e, a.w);
      const delay = Math.min(this.retryBaseMs * 2 ** a.attempt++, 300_000);
      a.retry = setTimeout(() => {
        if (!live()) return;
        // a wait that failed on a snapshot (no vars.pr yet) must see what the run has now, or it never recovers
        if (a.w.run && this.refresh) {
          let fresh: Watch | null;
          try {
            fresh = this.refresh(a.w);
          } catch (e) {
            failed(e);
            return;
          }
          if (!fresh) {
            this.log(`[${l.plugin.name}] ${a.w.type}: ${a.w.run} no longer waits at ${a.w.entry}, not retried`);
            this.drop(a.key);
            return;
          }
          a.w = { ...fresh, run: a.w.run, entry: a.w.entry }; // same key: still this wait
        }
        this.arm(a);
      }, delay);
    };
    const armed = (stop: unknown) => {
      if (stop !== undefined && stop !== null && stop !== false && typeof stop !== "function") {
        failed(new Error(`${a.w.type}: watch returned ${kindOf(stop)}, not a stop function: return () => {…} that ends the watch, or nothing`));
        return;
      }
      const fn = (stop || undefined) as WatchStop | undefined;
      if (!live()) { // dropped while an async watch was starting: stop what it started
        if (fn) this.stopQuietly(a.w, fn);
        return;
      }
      a.stop = fn;
      a.error = undefined;
      l.errors.delete(a.key);
      a.attempt = 0;
    };
    let result: unknown;
    try {
      // a trigger subscription gets its own emit, which stamps its key on what it sends
      const ctx = a.w.run ? l.ctx : { ...l.ctx, emit: (e: PluginEvent) => this.emitFrom(l.plugin.name, e, a.key) };
      result = l.plugin.watch(a.w, ctx);
    } catch (e) {
      failed(e);
      return;
    }
    if (isThenable(result)) Promise.resolve(result).then(armed, failed);
    else armed(result);
  }

  /** A failing stop is the plugin's problem: log it, never let it reach the daemon. */
  private stopQuietly(w: Watch, stop: WatchStop): void {
    const log = (e: unknown) => this.log(`unwatch ${w.type}: ${msg(e)}`);
    try {
      const r = stop();
      if (isThenable(r)) Promise.resolve(r).catch(log);
    } catch (e) {
      log(e);
    }
  }

  unwatch(run: string, entry: string): void {
    this.drop(key(run, entry));
  }

  unsubscribe(k: string): void {
    this.drop(k);
  }

  subscription(k: string): Watch | undefined {
    return this.active.get(k)?.w;
  }

  subscriptionKeys(): string[] {
    return [...this.active.values()].filter((a) => !a.w.run).map((a) => a.key);
  }

  private drop(k: string): void {
    const a = this.active.get(k);
    if (!a) return;
    clearTimeout(a.retry);
    this.active.delete(k);
    for (const l of this.loaded.values()) l.errors.delete(k);
    if (a.stop) this.stopQuietly(a.w, a.stop);
  }

  /** The first title a plugin gives for these vars; a failing plugin is skipped (its error shows in its status). */
  async titleOf(vars: Record<string, string>, cwd: string): Promise<string | undefined> {
    for (const l of this.loaded.values()) {
      if (!l.plugin.title) continue;
      try {
        const t = await l.plugin.title({ vars, cwd }, l.ctx);
        l.errors.delete(TITLE);
        if (typeof t === "string" && t.trim()) return t.trim();
      } catch (e) {
        this.failed(l.plugin.name, TITLE, e);
      }
    }
    return undefined;
  }

  async runAction(name: string, args: Dict): Promise<unknown> {
    const [plugin, ...rest] = name.split(".");
    const l = this.loaded.get(plugin);
    const fn = l?.plugin.actions?.[rest.join(".")];
    if (!l || !fn) throw new Error(`no action ${name}`);
    try {
      const r = await fn(args, l.ctx);
      l.errors.delete(name);
      return r;
    } catch (e) {
      this.failed(plugin, name, e);
      throw e;
    }
  }

  status(): PluginStatus[] {
    const watches = [...this.active.values()];
    const last = (l: Loaded) => [...l.errors.values()].at(-1);
    const loaded = [...this.loaded.values()].map((l) => ({
      name: l.plugin.name,
      source: l.source,
      events: l.plugin.events ?? [],
      actions: Object.keys(l.plugin.actions ?? {}),
      lastError: last(l)?.text ?? null,
      lastErrorAt: last(l)?.at ?? null,
      watches: watches
        .filter((a) => a.w.type.startsWith(`${l.plugin.name}.`))
        .map((a) => ({ run: a.w.run ?? null, entry: a.w.entry ?? null, type: a.w.type, processes: a.w.processes ?? null, error: a.error ?? null })),
    }));
    const failed = Object.entries(this.loadErrors).map(([name, err]) => ({ name, source: "", events: [], actions: [], lastError: err, lastErrorAt: null, watches: [] }));
    return [...loaded, ...failed];
  }

  async stopAll(): Promise<void> {
    for (const a of [...this.active.values()]) this.drop(a.key);
    await Promise.all([...this.loaded.values()].map(async (l) => {
      try {
        await l.plugin.stop?.(l.ctx);
      } catch (e) {
        this.log(`[${l.plugin.name}] stop: ${msg(e)}`);
      }
    }));
  }
}

/** `$FLOWS_HOME/plugins.yaml`: one section per plugin name. */
export function readPluginConfig(home: string, log: (m: string) => void): Record<string, Dict> {
  const path = join(home, "plugins.yaml");
  if (!existsSync(path)) return {};
  try {
    const parsed = parse(readFileSync(path, "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, Dict>) : {};
  } catch (e) {
    log(`plugins.yaml: ${msg(e)}`);
    return {};
  }
}
