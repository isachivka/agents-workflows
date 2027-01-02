// Claude Code's dialogs as its screen shows them (2.1.358), seen live and made neutral.

const WIDE = 120;
export interface Dialog { title?: string; input?: string; about?: string[]; extra?: string[]; selected?: 1 | 2; width?: number; keys?: string; above?: string }

export function dialog(o: Dialog = {}): string {
  const w = o.width ?? WIDE, title = o.title ?? "Notes — Read All Comments", about = `About the ${title} Tool:`;
  return [
    o.above ?? "⏺ Working · 9s…", "",
    "─".repeat(w),
    " Tool use",
    ` ${title} Tool: (MCP)`,
    "╌".repeat(w),
    o.input ?? ' topic: "tea"',
    "╌".repeat(w),
    ` ${about.length < w - 1 ? about : about.slice(0, w - 3) + "…"}`,
    ...(o.about ?? ["Read the threads on a topic. The user is asked before each read."]).map((l) => ` │ ${l}`),
    ...(o.extra ?? []),
    "",
    " Do you want to proceed?",
    ` ${o.selected === 2 ? " " : "❯"} 1. Yes`,
    ` ${o.selected === 2 ? "❯" : " "} 2. No`,
    "",
    o.keys ?? " tab to amend · ctrl+x r to report unwanted prompt · esc to cancel",
    "",
  ].join("\n");
}
