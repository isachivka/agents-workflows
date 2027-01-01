import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

/** An agent's session on disk: what `claude --resume <id>` or `codex resume <id>` takes, and where it ran. */
export interface AgentSession { id: string; cwd: string; at: number }

const textOf = (content: unknown): string[] =>
  typeof content === "string" ? [content]
    : Array.isArray(content) ? content.flatMap((b) => (b && b.type === "text" && typeof b.text === "string" ? [b.text] : [])) : [];

/** The step lines of a run that were typed into a Claude transcript, as they come in it. */
function* stepLines(text: string, run: string): Generator<{ id: string; cwd: string; at: number | null; entry: string }> {
  const marker = ` · ${run} it.`;
  if (!text.includes(marker)) return;
  const line = new RegExp(`^▶ flow: step (\\S+) · ${run.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} it\\.\\d+`);
  for (const raw of text.split("\n")) {
    if (!raw.includes(marker)) continue;
    let o: { type?: string; isSidechain?: boolean; sessionId?: string; cwd?: string; timestamp?: string; message?: { content?: unknown } };
    try { o = JSON.parse(raw); } catch { continue; }
    if (o.type !== "user" || o.isSidechain || !o.sessionId || !o.cwd) continue;
    for (const t of textOf(o.message?.content)) {
      const entry = line.exec(t)?.[1];
      if (entry) yield { id: o.sessionId, cwd: o.cwd, at: Date.parse(o.timestamp ?? "") || null, entry };
    }
  }
}

/**
 * The Claude session in this transcript, if it is the one a role of a run talked in last: its last step line for the role is
 * for the step the role was given last, and no older than that step's beginning. null: it cannot be told from this file alone.
 */
export async function currentClaudeSession(path: string, run: string, entries: string[], last: { entry: string; since: number }): Promise<AgentSession | null> {
  const told = [...stepLines(await readFile(path, "utf8").catch(() => ""), run)].filter((x) => entries.includes(x.entry)).at(-1);
  return told && told.at !== null && told.entry === last.entry && told.at >= last.since ? { id: told.id, cwd: told.cwd, at: told.at } : null;
}

/**
 * The Claude session a role of a run talked in, found in Claude Code's transcripts
 * (`<root>/<project>/<session>.jsonl`): the latest one that was typed a step line of this run for one
 * of the role's entries. Only the person's turns count, so a line quoted in a tool result or by a
 * subagent does not. Files last written before `since` are not read.
 */
export async function findClaudeSession(root: string, run: string, entries: string[], since: number): Promise<AgentSession | null> {
  let best: AgentSession | null = null;
  const projects = await readdir(root).catch(() => [] as string[]);
  for (const project of projects) {
    const files = await readdir(join(root, project)).catch(() => [] as string[]);
    for (const f of files.filter((x) => x.endsWith(".jsonl"))) {
      const path = join(root, project, f);
      const st = await stat(path).catch(() => null);
      if (!st || st.mtimeMs < since) continue;
      for (const told of stepLines(await readFile(path, "utf8").catch(() => ""), run)) {
        const at = told.at ?? st.mtimeMs;
        if (entries.includes(told.entry) && (!best || at > best.at)) best = { id: told.id, cwd: told.cwd, at };
      }
    }
  }
  return best;
}

/**
 * The Codex session a role of a run talked in: Codex keeps each as
 * `<root>/YYYY/MM/DD/rollout-…jsonl`, its id and cwd in the first `session_meta` line. The latest
 * one whose person's turn is a step line of this run for one of the role's entries.
 */
export async function findCodexSession(root: string, run: string, entries: string[], since: number): Promise<AgentSession | null> {
  const marker = ` · ${run} it.`;
  const line = new RegExp(`^▶ flow: step (\\S+) · ${run.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} it\\.\\d+`);
  const list = async (d: string) => readdir(d).catch(() => [] as string[]);
  let best: AgentSession | null = null;
  for (const y of await list(root)) for (const m of await list(join(root, y))) for (const d of await list(join(root, y, m))) {
    for (const f of (await list(join(root, y, m, d))).filter((x) => x.endsWith(".jsonl"))) {
      const path = join(root, y, m, d, f);
      const st = await stat(path).catch(() => null);
      if (!st || st.mtimeMs < since) continue;
      const text = await readFile(path, "utf8").catch(() => "");
      if (!text.includes(marker)) continue;
      let id = "", cwd = "";
      for (const raw of text.split("\n")) {
        let o: { type?: string; timestamp?: string; payload?: { id?: string; cwd?: string; role?: string; content?: { type?: string; text?: string }[] } };
        try { o = JSON.parse(raw); } catch { continue; }
        if (o.type === "session_meta") { id = o.payload?.id ?? id; cwd = o.payload?.cwd ?? cwd; continue; }
        if (o.type !== "response_item" || o.payload?.role !== "user" || !raw.includes(marker)) continue;
        const told = (o.payload.content ?? []).some((c) => c.type === "input_text" && entries.includes(line.exec(c.text ?? "")?.[1] ?? ""));
        const at = Date.parse(o.timestamp ?? "") || st.mtimeMs;
        if (told && id && cwd && (!best || at > best.at)) best = { id, cwd, at };
      }
    }
  }
  return best;
}
