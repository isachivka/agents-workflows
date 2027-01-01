import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { EMPTY_INPUT_COLUMN, boxOfRows, holdOf, holdsLine, run, shq, type Hold, type SessionInfo, type Terminal } from "./agterm.ts";
import { readDraftBox, readInput, sameLine, type DraftBox, type Input } from "./input.ts";

/**
 * An input box read through a zmx daemon: `screen` for the caret (header: <revision> <cols> <rows>
 * <caret column> <caret row> <caret visible>) and `history --vt --screen` for the same rows with their
 * attributes. null when the two do not line up or the header is not that.
 */
async function screenVia(bin: string, dir: string, name: string): Promise<{ vt: string[]; col: number; row: number; visible: boolean } | null> {
  const env = { ...process.env, ZMX_DIR: dir };
  const screen = (await run(bin, ["screen", name], undefined, { env })).split("\n");
  const vt = (await run(bin, ["history", name, "--vt", "--screen"], undefined, { env })).split("\n");
  const h = screen[0].trim().split(/\s+/);
  const [rows, col, row] = [Number(h[2]), Number(h[3]), Number(h[4])];
  if (h.length < 6 || ![rows, col, row].every(Number.isInteger) || vt.length < rows) return null;
  return { vt: vt.slice(0, rows), col, row, visible: h[5] === "1" };
}
async function inputVia(bin: string, dir: string, name: string): Promise<Input | null> {
  const s = await screenVia(bin, dir, name);
  return s && { ...readInput(s.vt, s.col, s.row, s.visible), col: s.col };
}
async function draftBoxVia(bin: string, dir: string, name: string): Promise<DraftBox | null> {
  const s = await screenVia(bin, dir, name);
  return s && readDraftBox(s.vt, s.col, s.row, s.visible);
}

/**
 * The input box of an agterm pane, read through the zmx daemon agterm runs it in (`agterm-<paneID>`, in
 * one of its `agterm-zmx-*` socket directories). null when there is none to read.
 */
export async function agtermPaneInput(paneID: string): Promise<Input | null> {
  const p = paneSocket(paneID);
  return p ? inputVia(p.bin, p.dir, p.name) : null;
}

/** The same pane's input box as a stale draft's clearing reads it (src/input.ts readDraftBox). */
export async function agtermPaneDraft(paneID: string): Promise<DraftBox | null> {
  const p = paneSocket(paneID);
  return p ? draftBoxVia(p.bin, p.dir, p.name) : null;
}

function paneSocket(paneID: string): { bin: string; dir: string; name: string } | null {
  const bin = process.env.FLOWS_AGTERM_ZMX || "/Applications/agterm.app/Contents/MacOS/zmx";
  const root = process.env.FLOWS_AGTERM_ZMX_ROOT || "/tmp";
  const name = `agterm-${paneID.replace(/-/g, "").toLowerCase()}`;
  const dir = readdirSync(root).filter((d) => d.startsWith("agterm-zmx-")).map((d) => join(root, d)).find((d) => existsSync(join(d, name)));
  return dir && existsSync(bin) ? { bin, dir, name } : null;
}

/** zmx takes only these characters in session names and label values. */
export const zmxName = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, "-");

/**
 * agterm's zmx (patched with `type` and `screen`) as a terminal: sessions run headless in their own
 * socket directory, never agterm's, whose `zmx prune` would kill them. Ids are `zmx:<name>`.
 */
export function zmxTerminal(o: { bin: string; dir: string; agtermctl?: string; opener?: string; submitDelayMs?: number }): Terminal {
  const zmx = (args: string[], stdin?: string, cwd?: string, env: Record<string, string> = {}) =>
    run(o.bin, args, stdin, { env: { ...process.env, ...env, ZMX_DIR: o.dir }, cwd });
  const nameOf = (session: string) => session.replace(/^zmx:/, "");
  const screen = async (session: string) => {
    const out = await zmx(["screen", nameOf(session)]);
    const nl = out.indexOf("\n");
    return { header: (nl < 0 ? out : out.slice(0, nl)).trim().split(/\s+/), text: nl < 0 ? "" : out.slice(nl + 1) };
  };
  const input = async (session: string): Promise<Input | null> => {
    try {
      return await inputVia(o.bin, o.dir, nameOf(session));
    } catch {
      return null;
    }
  };
  /**
   * Its own line still unsent: with attributes, a draft that is exactly this line; from plain text only,
   * the caret past the prompt and a one-row box holding exactly it. Any doubt is false.
   */
  const ownLineWaits = async (session: string, line: string): Promise<boolean> => {
    try {
      const vt = await input(session);
      if (vt) return vt.state === "draft" && sameLine(vt.rows, line);
      const s = await screen(session);
      const column = Number(s.header[3]);
      return Number.isInteger(column) && column > EMPTY_INPUT_COLUMN && holdsLine(s.text, line);
    } catch {
      return false;
    }
  };
  const t: Terminal = {
    async spawn(s) {
      const name = zmxName(s.name);
      mkdirSync(o.dir, { recursive: true });
      // zmx types the command into the session's shell, so only a fixed line goes that way: the
      // prompt (any text, newlines and tabs too) travels in the environment, which a new session
      // takes from the zmx that creates it. `exec` makes the agent the session's process, so the
      // session ends with it. FLOW_SESSION is how `flow` and the Claude hooks inside name the
      // session (ZMX_SESSION is set by agterm's own zmx panes too).
      await zmx(["run", name, "-d", "exec", "/bin/zsh", "-lc", `p=$FLOW_PROMPT; unset FLOW_PROMPT; exec ${s.spawn} "$p"`],
        undefined, s.cwd, { FLOW_SESSION: `zmx:${name}`, FLOW_PROMPT: s.prompt });
      const labels = Object.entries(s.labels ?? {}).map(([k, v]) => `${k}=${zmxName(v)}`);
      if (labels.length) await zmx(["set", name, ...labels]);
      return `zmx:${name}`;
    },
    async type(session, text) {
      // as with agterm: the text, a pause, then Return alone, or Claude takes the Return as pasted text
      const body = text.replace(/\n$/, "");
      await zmx(["type", nameOf(session)], body);
      await new Promise((r) => setTimeout(r, o.submitDelayMs ?? 500));
      await zmx(["type", nameOf(session)], "\r");
      // one line: Return again (never the text) only while the composer is seen to hold this very line,
      // as with agterm. zmx's screen gives the caret's column with the text in one read; any doubt: no key
      if (!body.includes("\n")) {
        for (let i = 0; i < 2; i++) {
          await new Promise((r) => setTimeout(r, o.submitDelayMs ?? 500));
          if (!(await ownLineWaits(session, body))) return;
          await zmx(["type", nameOf(session)], "\r");
        }
        return;
      }
      // several lines arrive as a paste, whose first Return Claude swallows: Return again while it is still there
      for (let i = 0; i < 3; i++) {
        await new Promise((r) => setTimeout(r, o.submitDelayMs ?? 500));
        const hold = await t.userInput(session);
        if (hold !== "draft") return;
        await zmx(["type", nameOf(session)], "\r");
      }
    },
    async press(session, keys) {
      await zmx(["send", nameOf(session), keys]);
    },
    async text(session) {
      return (await screen(session)).text;
    },
    async userInput(session) {
      try {
        // with attributes: a draft, or anything not surely empty or a suggestion, holds the line
        const vt = await input(session);
        if (vt && vt.state !== "none") return holdOf(vt);
        // header: <revision> <cols> <rows> <cursorCol> <cursorRow> <cursorVisible>
        const s = await screen(session);
        const column = Number(s.header[3]);
        if (!Number.isInteger(column)) return "unclear";
        if (column > EMPTY_INPUT_COLUMN) return "draft";
        // not a Claude input box: the caret was the rule; plain text only: a box of several rows is held
        return !vt && boxOfRows(s.text) ? "draft" : null;
      } catch {
        const list = await t.tree().catch(() => null);
        return list && !list.some((s) => s.id === session) ? "missing" : "unreachable";
      }
    },
    async inputBox(session) {
      try {
        return await draftBoxVia(o.bin, o.dir, nameOf(session));
      } catch {
        return null;
      }
    },
    async tree() {
      const sessions: SessionInfo[] = [];
      for (const line of (await zmx(["list"])).split("\n")) {
        const f = Object.fromEntries(line.trim().split("\t").map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)]));
        if (!f.name) continue; // "no sessions found in …"
        const cwd = f.cwd?.startsWith("file://") ? decodeURIComponent(new URL(f.cwd).pathname) : (f.cwd ?? "");
        // past zmx's own fields come the session's labels (zmx set)
        const labels = Object.fromEntries(Object.entries(f).filter(([k]) => !["name", "pid", "clients", "created", "cwd", "cmd"].includes(k)));
        const attach = `env -u ZMX_SESSION ZMX_DIR=${shq(o.dir)} ${shq(o.bin)} attach ${shq(f.name)}`;
        sessions.push({ id: `zmx:${f.name}`, name: f.name, cwd, workspace: "zmx", labels, attach });
      }
      return sessions;
    },
    async close(session) {
      await zmx(["kill", nameOf(session)]);
    },
    async focus(session) {
      const name = nameOf(session);
      // agterm runs the command inside its own zmx pane, whose ZMX_SESSION zmx attach would follow
      // instead of the name (checked live: "session agterm-… does not exist")
      const attach = `env -u ZMX_SESSION ZMX_DIR=${shq(o.dir)} ${shq(o.bin)} attach ${shq(name)}`;
      try {
        await run(o.agtermctl ?? "agtermctl", ["session", "new", "--command", attach, "--name", name]);
      } catch (e) {
        throw new Error(`agterm could not open ${name} (${e instanceof Error ? e.message : e}); attach in a terminal: ${attach}`);
      }
      try {
        await run(o.opener ?? "open", ["-a", process.env.FLOWS_AGTERM_APP || "agterm"]);
      } catch {
        // the session is open; failing to raise the app is no reason to report an error
      }
    },
  };
  return t;
}
