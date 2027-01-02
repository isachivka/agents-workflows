// Claude Code's own dialog that asks before an MCP tool runs, as a screen shows it, and the answer a task on autopilot gives it.

export interface ToolPrompt {
  /** server and tool as the dialog names them */
  tool: string;
  /** null: left to the person */
  answer: "yes" | "no" | null;
  selected: "yes" | "no";
  /** the dialog without its selection mark: the same text is the same question */
  key: string;
}

const READS = new Set(["read", "get", "list", "search", "view", "fetch", "find", "show"]);
// what cannot be taken back, or leaves this machine for other people
const HARMS = new Set(["delete", "remove", "erase", "purge", "destroy", "drop", "wipe", "publish", "unpublish", "deploy", "send", "share", "invite", "grant",
  "pay", "purchase", "buy", "checkout", "transfer", "refund"]);

// a name that begins with reading and holds one of these does more than read ("Get Or Create Order")
const MORE = new Set(["and", "or", "then", "create", "add", "insert", "append", "write", "edit", "update", "upsert", "modify", "change", "set", "put", "patch", "save",
  "upload", "import", "replace", "rename", "move", "copy", "merge", "mark", "archive", "close", "cancel", "approve", "submit", "execute", "run", "apply"]);

/** By the tool's name alone, the server's left out: reading is allowed, harm refused, anything else is the person's. */
function answerTo(server: string, tool: string): ToolPrompt["answer"] {
  // an organization may have set these to ask
  if (/^claude\.ai\b/i.test(server)) return null;
  const words = tool.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const harms = words.some((w) => HARMS.has(w));
  // a narrow pane cuts a long name: the rest could be anything
  if (READS.has(words[0])) return harms || tool.endsWith("…") || words.some((w) => MORE.has(w)) ? null : "yes";
  return harms ? "no" : null;
}

/**
 * The dialog at the very end of a screen, or null. Read from the bottom up, every line accounted for: one line more, such as
 * the "Rule … says to ask" of a permission rule or what a hook said, and it is another question, the person's.
 */
export function toolPrompt(screen: string): ToolPrompt | null {
  const lines = screen.trimEnd().split("\n").map((l) => l.trimEnd());
  let at = lines.length - 1;
  const take = (re: RegExp) => { const m = re.exec(lines[at] ?? ""); if (m) at--; return m; };
  if (!take(/^ tab to amend · (ctrl\+x r to report unwanted prompt · )?esc to cancel$/) || !take(/^$/)) return null;
  const no = take(/^ (❯| ) 2\. No$/), yes = take(/^ (❯| ) 1\. Yes$/);
  if (!no || !yes || (no[1] === "❯") === (yes[1] === "❯")) return null;
  if (!take(/^ Do you want to proceed\?$/) || !take(/^$/)) return null;
  take(/^ \(ctrl\+o to expand description\)$/);
  let described = false;
  while (take(/^ │/)) described = true;
  const about = take(/^ About the (.+):$/) ?? take(/^ About the (.+…)$/); // a narrow pane cuts it
  if (!described || !about || !take(/^╌+$/)) return null;
  // the tool's input, whatever it holds, then the title
  for (; at > 2; at--) {
    if (!/^╌+$/.test(lines[at])) continue;
    const title = /^ (.+) \(MCP\)$/.exec(lines[at - 1])?.[1].replace(/:$/, "");
    if (!title || lines[at - 2] !== " Tool use" || !/^─+$/.test(lines[at - 3] ?? "")) continue;
    if (about[1].endsWith("…") ? !title.startsWith(about[1].slice(0, -1)) : title !== about[1]) return null;
    const parts = title.replace(/ Tool$/, "").split(" — ");
    if (parts.length !== 2) return null; // where the server's name ends cannot be told
    return {
      tool: parts.join(" — "), answer: answerTo(parts[0], parts[1]), selected: yes[1] === "❯" ? "yes" : "no",
      key: lines.slice(at - 2).join("\n").replace(/^ ❯/gm, "  "),
    };
  }
  return null;
}
