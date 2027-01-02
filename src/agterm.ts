import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { sameLine, type DraftBox, type Input } from "./input.ts";
import { bannerShown } from "./presence.ts";

export interface SessionInfo {
  id: string; name: string; cwd: string; workspace: string; status?: string; title?: string; overlay?: boolean; surface?: string;
  /** a split pane whose shell is at its prompt: a command typed now runs */
  atShell?: boolean;
  /**
   * A session with a split: whether this pane's agent works, and whether the session's one status row is blocked.
   * agterm announces only changes of that row, so one pane's turn can start or end unannounced.
   */
  split?: { working: boolean; blocked: boolean };
  /** when the person last came to this row or left it (ms); agterm only */
  lastSelected?: number;
  /** the pane's token when a zmx daemon backs it: its screen can be read with attributes (src/zmx.ts) */
  paneID?: string;
  /** a zmx session's labels (flows_spawn: the token of the spawn that made it) */
  labels?: Record<string, string>;
  /** a zmx session: the command that attaches a terminal to it, for a host without agterm */
  attach?: string;
}

export interface SpawnOpts {
  cwd: string;
  /** the role's spawn command (`claude …`), run in a login zsh with the prompt as its last argument */
  spawn: string;
  /** the agent's first prompt; empty: none (a resumed conversation) */
  prompt: string;
  workspace: string; name: string;
  /** the agterm window, by name, to spawn into instead of the frontmost one */
  window?: string;
  /** labels on the session (zmx) */
  labels?: Record<string, string>;
}

/**
 * Why nothing may be typed into a session. `covered`: a window is open over it. `draft`: its input holds text,
 * or maybe does. `preview`: the caret is in Claude Code's preview of a file. `unclear`: the input box reads as neither
 * empty nor a draft. `unreachable`: the terminal did not answer. `missing`: it did, and has no such session.
 */
export type Hold = "covered" | "draft" | "preview" | "unclear" | "unreachable" | "missing";

/** What an input box read with its attributes holds a line back for. */
export const holdOf = (box: Input): Hold | null => (box.state === "draft" || box.state === "preview" ? box.state : box.state === "unknown" ? "unclear" : null);

/** `partial`: the other windows could not be asked, so a session missing from it may be open all the same. */
export type SessionList = SessionInfo[] & { partial?: boolean };

/** Where agents run: agterm, or zmx (src/zmx.ts). */
export interface Terminal {
  spawn(o: SpawnOpts): Promise<string>;
  type(session: string, text: string): Promise<void>;
  focus(session: string): Promise<void>;
  tree(): Promise<SessionList>;
  /** the session's screen as plain text */
  text(session: string): Promise<string>;
  /** raw keystrokes, no Enter added (e.g. `\x1b[B` for Down, `\r` for Enter) */
  press(session: string, keys: string): Promise<void>;
  /** What keeps a line from being typed into the session now; null: its input is free. */
  userInput(session: string): Promise<Hold | null>;
  /**
   * The input box read with attributes, the caret and whether it is at the draft's end, for clearing a stale
   * draft; null when it cannot be read that way (no attributes, an overlay, a turn under way).
   */
  inputBox?(session: string): Promise<DraftBox | null>;
  /** starts the agent in the split pane of `beside` (a session id) and returns `<beside>:right`; agterm only */
  spawnBeside?(o: SpawnOpts, beside: string): Promise<string>;
  /** closes the session and what runs in it (hibernate; zmx: `zmx kill`) */
  close?(session: string): Promise<void>;
  /** shows a document or a diff over the session for the person to annotate, and returns the review's id; agterm only */
  openReview?(session: string, o: ReviewOpts): Promise<string>;
  /** waits until the review ends, however long; rejects when that cannot be told (ask again) or on `signal` */
  reviewResult?(id: string, signal: AbortSignal): Promise<ReviewResult>;
  /** closes an open review, its notes included */
  cancelReview?(id: string): Promise<void>;
  /**
   * A desktop banner whose click opens the session; false: none was posted (switched off, the session snoozed). Throws
   * when macOS muted it or nobody can tell that it was shown; agterm only.
   */
  notify?(session: string, o: Banner): Promise<boolean>;
  /** the dot on the session's sidebar row; `completed` goes out once the person opens it; agterm only */
  setStatus?(session: string, status: RowStatus): Promise<void>;
}

export type RowStatus = "idle" | "blocked" | "completed";

export interface Banner { title: string; body: string; sound: boolean }

/** What a review shows: a file, or a diff taken in `cwd` (revisions and paths as `git diff` takes them). */
export interface ReviewOpts { title: string; file?: string; diff?: { cwd: string; revs: string[]; paths: string[] }; cards?: string }

/** How a review ended. `lost`: agterm does not know it (it keeps the newest 32 answers). */
export type ReviewResult =
  | { outcome: "submitted"; by: string; notes: unknown[]; replies: unknown[] }
  | { outcome: "cancelled" }
  | { outcome: "lost" };

export interface Agterm extends Terminal {
  spawnBeside(o: SpawnOpts, beside: string): Promise<string>;
  reloadHooks(): Promise<void>;
  /** zero-based caret column of a surface (`agtermctl surface cursor`) */
  cursorColumn(surface: string): Promise<number>;
}

/** The caret column at an empty input box: right after `❯ ` (Claude Code) or `› ` (Codex). */
export const EMPTY_INPUT_COLUMN = 2;

/** `<session>:right` is that agterm session's split pane; a bare id is its main pane. */
export const paneOf = (session: string): { id: string; pane: string[] } =>
  session.endsWith(":right") ? { id: session.slice(0, -":right".length), pane: ["--pane", "right"] } : { id: session, pane: [] };

/**
 * Claude Code's composer as a screen shows it: a prompt line (`❯` or `>`, box sides dropped) with a rule
 * of box-drawing characters right above it, the lines an entry wraps or breaks onto (empty ones too),
 * and a rule closing it.
 * The last such block on the screen; history above it does not count. null for anything else: a shell
 * prompt, another agent's input, a block the screen cuts off. Read as text it cannot be told from a
 * greyed suggestion, which is why a match also needs the caret past the prompt.
 */
export function composerText(screen: string): string | null {
  const lines = screen.replace(/\s+$/, "").split("\n").map((l) => l.replace(/[│┃]/g, "").trimEnd());
  const rule = (l: string | undefined) => l !== undefined && l.trim() !== "" && /^[\s\u2500-\u257f]+$/.test(l);
  for (let at = lines.length - 1; at > 0; at--) {
    if (!/^\s*[❯>](\s|$)/.test(lines[at]) || !rule(lines[at - 1])) continue;
    const out = [lines[at].replace(/^\s*[❯>]\s?/, "")];
    for (let i = at + 1; i < lines.length; i++) {
      if (rule(lines[i])) return out.join("\n");
      out.push(lines[i]); // an empty line of a draft (Shift+Enter) is part of it
    }
    return null;
  }
  return null;
}

/**
 * The composer holds exactly this line, wrapping aside: flowd's own line that did not go out. A person's
 * draft or a greyed suggestion is other text; an empty composer, or a footer the format runs into, is no match.
 */
/**
 * From plain text alone: an input box of more than one row. A long draft and a suggestion wrapped in a
 * narrow pane both look like that, and without the screen's attributes they cannot be told apart, so the
 * caller takes it as maybe a draft: no line typed into it, no Enter pressed again.
 */
export const boxOfRows = (screen: string): boolean => {
  const c = composerText(screen);
  return c !== null && c.includes("\n");
};

/**
 * From plain text alone: the input box is one row and holds exactly this line (spaces count). A wrapped
 * box is never taken for it: see boxOfRows. Only a caret past the prompt tells it from a suggestion.
 */
export const holdsLine = (screen: string, line: string): boolean => {
  const c = composerText(screen);
  return c !== null && !c.includes("\n") && sameLine([c], line);
};

export const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The agent's command line: `<spawn> '<prompt>'`, the prompt one verbatim argument. */
export const agentLine = (spawn: string, prompt: string) => (prompt ? `${spawn} ${shq(prompt)}` : spawn);

export function expandHome(path: string, home = homedir()): string {
  if (path === "~") return home;
  return path.startsWith("~/") ? join(home, path.slice(2)) : path;
}

function jsonError(out: string): string {
  try {
    const e = JSON.parse(out)?.error;
    return typeof e === "string" ? e : "";
  } catch {
    return "";
  }
}

export function run(bin: string, args: string[], stdin?: string, o: { env?: NodeJS.ProcessEnv; cwd?: string; timeout?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { timeout: 15_000, ...o }, (err, stdout, stderr) => {
      // asked for --json, agtermctl says what is wrong in its answer, not on stderr
      if (err) reject(new Error(`${basename(bin)} ${args.slice(0, 2).join(" ")}: ${String(stderr).trim() || jsonError(String(stdout)) || err.message}`));
      else resolve(String(stdout));
    });
    // the CLI may exit before it reads its stdin: the pipe's EPIPE is then no news (the exit status
    // above says how it went), and unhandled it would kill flowd
    child.stdin?.on("error", () => {});
    child.stdin?.end(stdin ?? "");
  });
}

/**
 * `submitDelayMs`: pause between the text and its Enter, so the TUI has taken the text in.
 * `opener`: what brings agterm forward in macOS after a session is selected (`open -a agterm`).
 */
export function realAgterm(
  bin = process.env.FLOWS_AGTERMCTL || "agtermctl",
  submitDelayMs = 500,
  opener = process.env.FLOWS_OPEN || "open",
  pollMs = 200,
  player = "afplay",
  shown: (session: string, since: number) => Promise<boolean | null> = bannerShown,
): Agterm {
  const windows = async (): Promise<{ id: string; name: string; open: boolean }[]> =>
    JSON.parse(await run(bin, ["window", "list", "--json"]))?.result?.windows ?? [];
  // one window per name, even when several spawns ask for it at once
  const making = new Map<string, Promise<string>>();
  const windowFor = (name: string): Promise<string> => {
    let p = making.get(name);
    if (!p) {
      p = (async () => {
        const all = await windows();
        const open = all.find((w) => w.name === name && w.open);
        if (open) return open.id;
        // a closed window's sessions went with it: a fresh one, minimized, never raised over the person's
        for (const w of all.filter((x) => x.name === name)) await run(bin, ["window", "delete", w.id]);
        const id = JSON.parse(await run(bin, ["window", "new", name, "--minimized", "--json"]))?.result?.id;
        if (typeof id !== "string") throw new Error(`agtermctl window new: no id for window ${name}`);
        return id;
      })().finally(() => making.delete(name));
      making.set(name, p);
    }
    return p;
  };
  /**
   * Without a window: the open window that already holds the workspace, so a spawn never lands in
   * whatever window is in front at that moment (a throwaway one a recorder opened and will delete).
   */
  const windowWithWorkspace = async (workspace: string): Promise<string[]> => {
    try {
      const open = (await windows()).filter((w) => w.open);
      if (open.length < 2) return [];
      for (const w of open) {
        const tree = JSON.parse(await run(bin, ["tree", "--json", "--window", w.id]));
        if ((tree?.result?.tree?.workspaces ?? []).some((ws: { name?: string }) => ws.name === workspace)) return ["--window", w.id];
      }
    } catch {
      // cannot tell: the frontmost window, as before
    }
    return [];
  };
  /**
   * The input box of a pane its zmx daemon backs, read with attributes and the caret's row (src/zmx.ts);
   * null when it cannot be read that way. Loaded when needed: zmx.ts itself builds on this file.
   */
  const paneInput = async (info: SessionInfo): Promise<Input | null> => {
    if (!info.paneID) return null;
    try {
      return await (await import("./zmx.ts")).agtermPaneInput(info.paneID);
    } catch {
      return null;
    }
  };
  /**
   * Its own line still unsent in the session's input box. With the pane's attributes: a draft (no dim
   * text) that is exactly this line. From plain text only: the caret past the prompt and a one-row box
   * holding exactly the line; a box of several rows is ambiguous. Any doubt is false.
   */
  const ownLineWaits = async (session: string, line: string): Promise<boolean> => {
    try {
      const info = (await a.tree()).find((s) => s.id === session);
      if (!info || info.overlay || info.status === "active" || !info.surface) return false;
      const vt = await paneInput(info);
      if (vt) return vt.state === "draft" && sameLine(vt.rows, line);
      if ((await a.cursorColumn(info.surface)) <= EMPTY_INPUT_COLUMN) return false;
      return holdsLine(await a.text(session), line);
    } catch {
      return false;
    }
  };
  const a: Agterm = {
    async spawn(o) {
      const win = o.window ? ["--window", await windowFor(o.window)] : await windowWithWorkspace(o.workspace);
      // a login shell, so claude is on PATH
      const out = await run(bin, ["session", "new", ...win, "--cwd", o.cwd, "--command", `/bin/zsh -lc ${shq(agentLine(o.spawn, o.prompt))}`, "--workspace-name", o.workspace,
        "--create-workspace", "--no-select", "--name", o.name, "--json"]);
      const id = JSON.parse(out)?.result?.id;
      if (typeof id !== "string") throw new Error(`agtermctl session new: no id in ${out.slice(0, 200)}`);
      return id;
    },
    async spawnBeside(o, beside) {
      const pane = `${beside}:right`;
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      await run(bin, ["session", "split", "on", "--target", beside]);
      // the split's shell must be at its prompt, or the command lands in whatever runs there
      for (let i = 0; !(await a.tree()).find((s) => s.id === pane)?.atShell; i++) {
        if (i >= 50) throw new Error(`the split pane of ${beside} has no shell at its prompt (something else runs there)`);
        await sleep(pollMs);
      }
      // agterm counts a shell that is still starting as "at its shell": wait until its prompt is drawn
      // and still (typed earlier, the line landed ahead of the prompt; zsh read it, but a shell
      // that flushes typeahead would not)
      let last = "";
      for (let i = 0; ; i++) {
        const shown = (await a.text(pane)).trimEnd();
        if (shown && shown === last) break;
        if (i >= 50) throw new Error(`the shell in the split pane of ${beside} shows no settled prompt`);
        last = shown;
        await sleep(pollMs * 2);
      }
      // the split's shell is interactive, so the user's aliases apply there (a `codex` alias that adds
      // a flag the spawn has too stopped a live run): run it as a main-pane spawn does, in `zsh -lc`
      await a.type(pane, `cd ${shq(o.cwd)} && /bin/zsh -lc ${shq(agentLine(o.spawn, o.prompt))}`);
      // the agent is up once the pane no longer runs its shell
      for (let i = 0; (await a.tree()).find((s) => s.id === pane)?.atShell; i++) {
        if (i >= 50) throw new Error(`the agent did not start in the split pane of ${beside}: its shell is still at the prompt`);
        await sleep(pollMs);
      }
      return pane;
    },
    async type(session, text) {
      // Claude's composer takes a newline typed with the text, or passed as an argument, as text, not Enter.
      // So: the text, a pause, then Enter alone on stdin.
      const { id, pane } = paneOf(session);
      const typeArgs = ["session", "type", "--stdin", "--target", id, ...pane];
      const body = text.replace(/\n$/, "");
      await run(bin, typeArgs, body);
      await new Promise((r) => setTimeout(r, submitDelayMs));
      await run(bin, typeArgs, "\n");
      // one line: an Enter a busy terminal dropped leaves it sitting there, and the start watch stops the
      // run 2 minutes later. Enter again (never the text) only while what the composer holds is seen to be
      // this very line; a turn under way, a person's draft, anything that cannot be read: no key
      if (!body.includes("\n")) {
        for (let i = 0; i < 2; i++) {
          await new Promise((r) => setTimeout(r, submitDelayMs));
          if (!(await ownLineWaits(session, body))) return;
          await run(bin, typeArgs, "\n");
        }
        return;
      }
      // several lines arrive as a paste, and Claude swallows the first Enter after a paste: while the
      // composer is seen to hold text, Enter again (an empty composer, a turn under way, one it cannot read: none)
      for (let i = 0; i < 3; i++) {
        await new Promise((r) => setTimeout(r, submitDelayMs));
        const hold = await a.userInput(session);
        if (hold !== "draft") return;
        await run(bin, typeArgs, "\n");
      }
    },
    async reloadHooks() {
      await run(bin, ["hooks", "reload"]);
    },
    async close(session) {
      await run(bin, ["session", "close", "--target", paneOf(session).id]);
    },
    async focus(session) {
      const { id, pane } = paneOf(session);
      await run(bin, ["session", "select", "--target", id]);
      if (pane.length) await run(bin, ["session", "focus", "split", "--target", id]);
      // selecting inside agterm leaves agterm behind the browser, often in another Space
      try {
        await run(opener, ["-a", process.env.FLOWS_AGTERM_APP || "agterm"]);
      } catch {
        // the session is selected; failing to raise the app is no reason to report an error
      }
    },
    async openReview(session, o) {
      const { id, pane } = paneOf(session);
      // the agent's own pane: in a split the other one belongs to another agent
      const split = pane.length ? pane : (await a.tree()).some((s) => s.id === `${id}:right`) ? ["--pane", "left"] : [];
      const what = o.diff ? ["--diff", ...o.diff.revs, ...(o.diff.paths.length ? ["--", ...o.diff.paths] : [])] : [o.file!];
      let out: string;
      try {
        out = await run(bin, ["review", "open", "--target", id, ...split, `--title=${o.title}`, ...(o.cards ? ["--cards", o.cards] : []), ...what], undefined, o.diff ? { cwd: o.diff.cwd } : {});
      } catch (e) {
        if (/unexpected argument|unknown subcommand/i.test((e as Error).message)) throw new Error("this agterm has no reviews: update agterm, or ask on a page with `flow ask`");
        throw e;
      }
      const review = out.trim();
      if (!/^[\w-]+$/.test(review)) throw new Error(`agtermctl review open: no id in ${review.slice(0, 200)}`);
      return review;
    },
    reviewResult(id, signal) {
      return new Promise((resolve, reject) => {
        const child = execFile(bin, ["review", "result", id, "--wait", "--json"], { signal, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
          const code = err ? (err as { code?: unknown }).code : 0;
          if (code !== 0 && code !== 2) {
            const why = `${stdout}${stderr}`.trim() || err!.message;
            return /no such review/i.test(why) ? resolve({ outcome: "lost" }) : reject(new Error(`agtermctl review result: ${why}`));
          }
          let r: { outcome?: unknown; by?: unknown; notes?: unknown; replies?: unknown };
          try { r = JSON.parse(String(stdout)); } catch { return reject(new Error("agtermctl review result: its answer is not JSON")); }
          // both the exit code and the word: a cancelled review must never pass for an answer
          if (code === 2 || r?.outcome === "cancelled") return resolve({ outcome: "cancelled" });
          if (r?.outcome !== "submitted") return reject(new Error(`agtermctl review result: unknown outcome ${String(r?.outcome)}`));
          resolve({ outcome: "submitted", by: typeof r.by === "string" ? r.by : "", notes: Array.isArray(r.notes) ? r.notes : [], replies: Array.isArray(r.replies) ? r.replies : [] });
        });
        child.stdin?.on("error", () => {});
        child.stdin?.end();
      });
    },
    async cancelReview(id) {
      await run(bin, ["review", "cancel", id]);
    },
    async notify(session, o) {
      const since = Date.now();
      const answer = JSON.parse(await run(bin, ["notify", "--json", "--target", paneOf(session).id, `--title=${o.title}`, "--", o.body]));
      // agterm explains a banner it did not post
      if (/banners" is off|snoozed/i.test(String(answer?.result?.text ?? ""))) return false;
      const seen = await shown(paneOf(session).id, since);
      if (seen === false) throw new Error("macOS muted it: Do Not Disturb or another Focus mode is on");
      if (seen === null) throw new Error("macOS's log did not say that it was shown");
      // `agtermctl notify` has no sound of its own
      if (o.sound) await run(player, ["/System/Library/Sounds/Glass.aiff"]).catch(() => {});
      return true;
    },
    async setStatus(session, status) {
      await run(bin, ["session", "status", status, ...(status === "completed" ? ["--auto-reset"] : []), "--target", session]);
    },
    async text(session) {
      const { id, pane } = paneOf(session);
      // without --pane agterm reads the focused pane, which in a split may be the other agent's
      return run(bin, ["session", "text", "--target", id, ...(pane.length ? pane : ["--pane", "left"])]);
    },
    async inputBox(session) {
      try {
        const info = (await a.tree()).find((s) => s.id === session);
        if (!info?.paneID || info.overlay || info.status === "active") return null;
        return await (await import("./zmx.ts")).agtermPaneDraft(info.paneID);
      } catch {
        return null;
      }
    },
    async press(session, keys) {
      const { id, pane } = paneOf(session);
      await run(bin, ["session", "type", "--stdin", "--target", id, ...pane], keys);
    },
    async cursorColumn(surface) {
      const column = Number(JSON.parse(await run(bin, ["surface", "cursor", "--target", surface, "--json"]))?.result?.cursor?.column);
      if (!Number.isInteger(column)) throw new Error(`agtermctl surface cursor: no column for ${surface}`);
      return column;
    },
    async tree() {
      // `tree` shows one window: with several open, each one's (sessions by id work across windows)
      let open: string[] = [];
      let partial = false;
      try {
        open = (await windows()).filter((w) => w.open).map((w) => w.id);
      } catch {
        // an agterm without window list: the frontmost window's tree
        partial = true;
      }
      const outs = open.length > 1
        ? await Promise.all(open.map(async (id) => JSON.parse(await run(bin, ["tree", "--json", "--window", id]))))
        : [JSON.parse(await run(bin, ["tree", "--json"]))];
      const sessions: SessionInfo[] = [];
      for (const ws of outs.flatMap((out) => out?.result?.tree?.workspaces ?? [])) {
        for (const s of ws.sessions ?? []) {
          const surface = (kind: string) => (s.surfaces ?? []).find((x: { kind?: string }) => x.kind === kind)?.id;
          const pane = (kind: string) => {
            const x = (s.surfaces ?? []).find((y: { kind?: string; backedByZmx?: boolean; paneID?: string }) => y.kind === kind && y.backedByZmx && y.paneID);
            return x ? { paneID: String(x.paneID) } : {};
          };
          // the status belongs to the pane that set it (agterm's statusPane)
          const right = s.statusPane === "right";
          const split = (kind: string) => (s.hasSplit && Array.isArray(s.activePanes) ? { split: { working: s.activePanes.includes(kind), blocked: s.status === "blocked" } } : {});
          sessions.push({ id: s.id, name: s.name ?? "", cwd: s.cwd ?? "", workspace: ws.name ?? "", status: right ? undefined : s.status, title: s.title, overlay: s.overlay === true,
            ...(typeof s.lastSelectedAt === "number" ? { lastSelected: s.lastSelectedAt * 1000 } : {}), surface: surface("left"), ...pane("left"), ...split("left") });
          if (s.hasSplit) {
            sessions.push({ id: `${s.id}:right`, name: `${s.name ?? ""} (right)`, cwd: s.splitCwd ?? s.cwd ?? "", workspace: ws.name ?? "", status: right ? s.status : undefined,
              title: undefined, overlay: s.overlay === true || (s.paneOverlays ?? []).includes("right"), surface: surface("right"), atShell: Boolean(s.splitForegroundShell), ...pane("right"), ...split("right") });
          }
        }
      }
      return partial ? Object.assign(sessions, { partial }) : sessions;
    },
    // The caret, not the screen: Claude Code draws a greyed suggestion in an empty input box that
    // the screen text cannot tell from typed text.
    async userInput(session) {
      try {
        const info = (await a.tree()).find((s) => s.id === session);
        if (!info) return "missing";
        if (info.overlay) return "covered";
        // with the pane's attributes: a draft, or anything not surely empty or a suggestion, holds the line
        const vt = await paneInput(info);
        if (vt && vt.state !== "none") return holdOf(vt);
        // agterm has no caret to give: the pane's zmx daemon has one; without that a draft left there from before
        // could not be seen
        const noCaret = () => (vt?.col === undefined ? "unclear" : vt.col > EMPTY_INPUT_COLUMN ? "draft" : null);
        if (!info.surface) return noCaret();
        let column: number;
        try {
          column = await a.cursorColumn(info.surface);
        } catch (e) {
          if (!/surface not available/.test((e as Error).message)) throw e;
          return noCaret(); // not drawn since agterm started (a hidden split pane), until somebody shows it
        }
        if (column > EMPTY_INPUT_COLUMN) return "draft";
        if (vt) return null; // not a Claude input box (Codex, a shell): the caret was the rule
        // plain text only: the caret at a wrapped row's start says nothing, and a box of several rows
        // may be a long draft as well as a wrapped suggestion: held, as maybe a draft
        return boxOfRows(await a.text(session)) ? "draft" : null;
      } catch {
        return "unreachable";
      }
    },
  };
  return a;
}

/** The name of the row `pinPage` keeps. */
const ROW = "flows";
/** What its session runs: nothing, until the row is closed. Seen only when the page over it is. */
const IDLE = `/bin/sh -c ${shq("trap '' INT; echo 'The flows page lies here. To bring it back: flow sidebar'; exec tail -f /dev/null")}`;
/** 2100-01-01, in seconds: agterm's snooze needs an end */
const NEVER = 4_102_444_800;

export interface PinOpts {
  /** the row an earlier call made */
  row: string | null;
  /** tells flowd of a row just made; a rejection closes it again */
  adopt: (session: string) => Promise<void>;
  /** runs agtermctl; the real one unless given */
  ctl?: (args: string[]) => Promise<string>;
  /** the agterm to act on; agtermctl reads no variable for it and would take the default one */
  socket?: string;
  pollMs?: number; waitMs?: number;
}

/**
 * Keeps a row named `flows` first in agterm's sidebar, a session of its own in which nothing works, with `url` over
 * it, and hides the router's session, which is never closed, restarted or typed into. Safe to repeat.
 * "asking": the router waits for an answer in its terminal, so it was left in the sidebar.
 */
export async function pinPage(router: { session: string; name: string }, url: string, o: PinOpts): Promise<"hidden" | "asking"> {
  const exec = o.ctl ?? ((args) => run(process.env.FLOWS_AGTERMCTL || "agtermctl", args));
  const ctl = (...args: string[]) => exec([...args, ...(o.socket ? ["--socket", o.socket] : [])]);
  const href = new URL(url).href;
  const look = async (session: string) => {
    const windows: { id: string; open: boolean }[] = JSON.parse(await ctl("window", "list", "--json"))?.result?.windows ?? [];
    for (const w of windows.filter((x) => x.open)) {
      const spaces: { name?: string; sessions?: any[] }[] = JSON.parse(await ctl("tree", "--json", "--window", w.id))?.result?.tree?.workspaces ?? [];
      const row = spaces.flatMap((s) => s.sessions ?? []).find((s) => s.id === session);
      // the top-level sessions are the one container without a name
      if (row) return { window: w.id, row, first: spaces.find((s) => !s.name)?.sessions?.[0]?.id as string | undefined };
    }
    return null;
  };
  const pageOf = (row: any) => (row.htmlOverlays ?? []).find((p: any) => p.pane === "left" && p.url && new URL(p.url).href === href);
  const routerNow = async () => {
    const at = await look(router.session);
    if (!at) throw new Error(`the router's session ${router.session} is not open in agterm`);
    return at;
  };

  // first of all: a row belongs in the agterm where the router is, which is flowd's
  const { window: home } = await routerNow();
  let at = o.row ? await look(o.row) : null;
  if (!at) {
    const made = JSON.parse(await ctl("session", "new", "--window", home, "--workspace", "root", "--no-select", "--name", ROW, "--command", IDLE, "--json"))?.result?.id;
    if (typeof made !== "string") throw new Error(`agtermctl session new: no id for the ${ROW} row`);
    try {
      await o.adopt(made);
      at = await look(made);
      if (!at) throw new Error(`the ${ROW} row was closed as it was made`);
    } catch (e) {
      await ctl("session", "close", "--target", made).catch(() => {});
      throw e;
    }
  }
  const { window, row, first } = at;
  const session: string = row.id;
  const act = (...args: string[]) => ctl(...args, "--target", session, "--window", window);
  const page = pageOf(row);
  if (!page && (row.overlay || (row.paneOverlays ?? []).includes("left"))) throw new Error(`something else is open over the ${ROW} row: close it, then run flow sidebar`);
  if (first !== session) await act("session", "move", ...(first ? ["--before", first] : ["root"]));
  if (row.name !== ROW) await act("session", "rename", ROW);
  // agterm keeps dropped files from a page unless asked, and lets only a page of this machine ask, without the strip over it
  const drops = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(href).hostname) ? ["--chromeless", "--file-drops"] : [];
  if (!page) await act("session", "overlay", "open", "--url", href, "--pane", "left", "--js", "--persistent", ...drops);
  else if ((row.hiddenOverlays ?? []).includes("left")) await act("session", "overlay", "show", "--pane", "left");

  // an open that succeeded says only that agterm took the page
  let reloaded = false;
  for (let until = Date.now() + (o.waitMs ?? 30_000); ;) {
    const now = pageOf((await look(session))?.row ?? {});
    if (now?.state === "loaded") break;
    if (now?.state === "failed" && !reloaded) {
      reloaded = true;
      await act("session", "overlay", "reload", "--pane", "left");
      until = Date.now() + (o.waitMs ?? 30_000);
    } else if (now?.state === "failed" || Date.now() > until) {
      throw new Error(`the ${ROW} page did not load: ${now?.error ?? (now ? "still loading" : "it was closed")}`);
    }
    await new Promise((r) => setTimeout(r, o.pollMs ?? 200));
  }

  // the router last: a failure above leaves it where it can be seen
  const was = await routerNow();
  const onRouter = (...args: string[]) => ctl(...args, "--target", router.session, "--window", was.window);
  // an older flows put the page over the router itself; whoever looks at it there goes on looking at the page, and
  // whoever put it aside is in the router's terminal, perhaps answering it
  if (pageOf(was.row)) {
    if (was.row.active && !(was.row.hiddenOverlays ?? []).includes("left")) await act("session", "select");
    await onRouter("session", "overlay", "close", "--pane", "left");
  }
  if (was.row.name === ROW) await onRouter("session", "rename", router.name);
  // hidden already: a new snooze would also hide a question the router shows now
  if (was.row.snoozeEffectiveUntil === NEVER && was.row.snoozeWake === "while-blocked") return "hidden";
  const { row: last } = await routerNow();
  if (last.status === "blocked") return "asking"; // agterm shows a hidden session only as it becomes blocked
  if (last.active) await act("session", "select"); // hiding it takes the person off it, to whatever row is next
  const done = JSON.parse(await ctl("call", "session.snooze", "--target", router.session, "--args", JSON.stringify({ until: NEVER, wake: "while-blocked" })));
  if (done?.ok === false) throw new Error(`agtermctl session.snooze: ${done.error ?? "refused"}`);
  const { row: after } = await routerNow();
  if (after.status !== "blocked" || after.snoozeShowing) return "hidden";
  await onRouter("session", "unsnooze"); // it asked in between
  if (last.active) await onRouter("session", "select");
  return "asking";
}
