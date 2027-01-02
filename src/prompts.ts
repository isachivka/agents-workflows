// Claude Code's own dialog that asks before an MCP tool runs, as a screen shows it, and the answer a task on autopilot gives it.

export interface ToolPrompt {
  /** server and tool as the dialog names them */
  tool: string;
  /** check: whether the person asked for it (src/asked.ts); null: left to the person */
  answer: "yes" | "check" | null;
  /** what the dialog selects by itself, and what is selected now */
  first: "yes" | "no";
  selected: "yes" | "no";
  /** the tool, its input and description, as shown */
  call: string;
  /** the dialog without its selection mark: the same text is the same question */
  key: string;
}

const READS = new Set(["read", "get", "list", "search", "view", "fetch", "find", "show"]);
// a name that begins with reading and holds one of these does more than read ("Get Or Create Order")
const MORE = new Set(["delete", "remove", "erase", "purge", "destroy", "drop", "wipe", "publish", "unpublish", "deploy", "send", "share", "invite", "grant",
  "pay", "purchase", "buy", "checkout", "transfer", "refund", "and", "or", "then", "create", "add", "insert", "append", "write", "edit", "update", "upsert", "modify",
  "change", "set", "put", "patch", "save", "upload", "import", "replace", "rename", "move", "copy", "merge", "mark", "archive", "close", "cancel", "approve", "submit",
  "execute", "run", "apply"]);

/** By the tool's name: reading is allowed, anything else is checked against the person's words. */
function answerTo(server: string, tool: string): ToolPrompt["answer"] {
  // an organization may have set these to ask; a narrow pane cuts a long name, and the rest could be anything
  if (/^claude\.ai\b/i.test(server) || tool.endsWith("…")) return null;
  const words = tool.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return READS.has(words[0]) && !words.some((w) => MORE.has(w)) ? "yes" : "check";
}

/** Claude Code stands at a question before a tool runs, of this kind or another: what is typed there goes into it, and Enter answers it. */
export const atDialog = (screen: string): boolean => /(^|\n) tab to amend · [^\n]*esc to cancel\s*$/.test(screen);

/**
 * The dialog at the very end of a screen, or null. Read from the bottom up, every line accounted for: one line more, such as
 * the "Rule … says to ask" of a permission rule or what a hook said, and it is another question, the person's.
 */
export function toolPrompt(screen: string): ToolPrompt | null {
  const lines = screen.trimEnd().split("\n").map((l) => l.trimEnd());
  let at = lines.length - 1;
  const take = (re: RegExp) => { const m = re.exec(lines[at] ?? ""); if (m) at--; return m; };
  if (!take(/^ tab to amend · (ctrl\+x r to report unwanted prompt · )?esc to cancel$/) || !take(/^$/)) return null;
  // two forms: "1. Yes, 2. No", and "No, Yes" without numbers
  const last = take(/^ (❯| ) (2\. No|Yes)$/);
  const top = last && take(last[2] === "Yes" ? /^ (❯| ) No$/ : /^ (❯| ) 1\. Yes$/);
  if (!top || (top[1] === "❯") === (last[1] === "❯")) return null;
  const first = last[2] === "Yes" ? "no" : "yes", other = first === "no" ? "yes" : "no";
  if (!take(/^ Do you want to proceed\?$/) || !take(/^$/)) return null;
  take(/^ \(ctrl\+o to expand description\)$/);
  const end = at + 1;
  let described = false;
  while (take(/^ │/)) described = true;
  const about = take(/^ About the (.+):$/) ?? take(/^ About the (.+…)$/); // a narrow pane cuts it
  const body = lines.slice(at + 1, end);
  if (!described || !about || !take(/^╌+$/)) return null;
  const rule = at + 1;
  // the tool's input, whatever it holds, then the title
  for (; at > 2; at--) {
    if (!/^╌+$/.test(lines[at])) continue;
    const title = /^ (.+) \(MCP\)$/.exec(lines[at - 1])?.[1].replace(/:$/, "");
    if (!title || lines[at - 2] !== " Tool use" || !/^─+$/.test(lines[at - 3] ?? "")) continue;
    if (about[1].endsWith("…") ? !title.startsWith(about[1].slice(0, -1)) : title !== about[1]) return null;
    const parts = title.replace(/ Tool$/, "").split(" — ");
    if (parts.length !== 2) return null; // where the server's name ends cannot be told
    const tool = parts.join(" — ");
    return {
      tool, answer: answerTo(parts[0], parts[1]), first, selected: top[1] === "❯" ? first : other,
      call: [tool, ...lines.slice(at + 1, rule), ...body].join("\n"),
      key: lines.slice(at - 2).join("\n").replace(/^ ❯/gm, "  "),
    };
  }
  return null;
}
