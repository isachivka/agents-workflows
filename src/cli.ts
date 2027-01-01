import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ordinal } from "./engine.ts";

const BASE = process.env.FLOWD_URL || `http://127.0.0.1:${process.env.FLOWD_PORT || 7420}`;

class CliError extends Error {}

/** a GitHub pull request or a GitLab merge request URL; ui/pr.js has the same rule */
const PR_URL = /^https?:\/\/\S+\/(pull|merge_requests)\/\d+/;
const SLACK_URL = /^https:\/\/[\w-]+\.slack\.com\/archives\//;
/** an issue's page in a tracker (Jira: …/browse/KEY-12); ui/pr.js has the same rule */
const ISSUE_URL = /^https?:\/\/\S+\/browse\/([A-Z][A-Z0-9]*-\d+)/;

const HELP = `flow — drive flows from an agent session or a terminal

  flow show                              this session's current step: instructions, event, vars
  flow done [--note T] [--evidence URL]  close it as done
  flow failed --note T                   close it as failed
  flow set key=value …                   run variables (URLs show as links in the UI)
  flow wait --note T                     end your turn on purpose (no reminder until your next turn)
  flow wait --human --note T [--link URL …] [--file PATH]
                                         the same, waiting for the person: the note is your question to them,
                                         links and a file go with it
  flow say TEXT [--file PATH] [--link URL …]
                                         write to the run's conversation in the messenger (with a file,
                                         links to pages published elsewhere)
  flow publish FILE                      serve a copy of a report under an unguessable link; prints it
  flow ask FILE --note T                 ask the person on a page (FILE: a form fragment); posts its link,
                                         waits for them; their answer is typed in here as JSON
  flow ask --link URL --note T           the same on a page you made yourself (needs a pages plugin)
  flow review FILE --note T [--cards CARDS.json]
                                         show the person a document in agterm to annotate; waits for them;
                                         their notes and answers are typed in here as JSON
  flow review --diff [REV [REV]] --note T [--cards CARDS.json] [-- PATH …]
                                         the same for the changes git diff reports in this directory
  flow signal <type> [key=value …] [--run ID] [--outcome done|failed]
                                         emit an event; a type without a dot becomes signal.<type>
  flow start <process> [--bind role=SESSION …] [--var key=value …] [--inner <process|none> …]
                                         start a run; --var seeds its vars before the first step;
                                         --inner: the process for its inner step, then for that one's
  flow off | flow on                     switch flows off (running runs pause, agents mid-turn are stopped,
                                         nothing new starts, events wait) and back on (they all go on)
  flow skip [RUN] --note T               skip the current step of RUN, or of this session's run
  flow reopen RUN --at ENTRY [--note T]  put an ended run back to work at ENTRY; its agents resume their
                                         conversations when the run next needs them
  flow route ID… --start PROCESS [--var key=value …] | --to RUN | --offer RUN | --reply TEXT  [--note T]
                                         the router's: where the person's messages go; their text goes along by itself;
                                         --to brings an ended run back where its process has a remark entry
  flow inbox                             the last messages written without choosing a run, and what became of them
  flow ls [--all] [--status S[,S…]] [--process P] [--where k=v …] [--names]
                                         open runs (--all: finished ones too; up to 200 runs total, open first); --status:
                                         only those statuses, as flowd filters them; --names: id, status and title; filtered, exit 1 when none match
  flow check [name]                      validate FLOWS_HOME offline (all, or one process or step)
  flow done|failed --human --run ID --step ID
                                         close a step from your own terminal
  flow sidebar                           agterm's first row: this UI, its dot lit when you are needed;
                                         the router's session is hidden; repeat it from a hook
  flow install                           launchd agent, agterm and Claude hooks, skills, PATH link
  flow daemon                            run flowd in the foreground

Inside a flow session the step is found from FLOW_SESSION (zmx) or AGTERM_SESSION_ID; elsewhere pass --run and --step.
--human on done/failed always needs --run and --step.
FLOWD_URL overrides the daemon address (default http://127.0.0.1:7420).`;

interface Args {
  _: string[];
  note?: string;
  evidence?: string;
  run?: string;
  step?: string;
  outcome?: string;
  bind: string[];
  human: boolean;
  all: boolean;
  process?: string;
  status?: string;
  where: string[];
  vars: string[];
  inner: string[];
  file?: string;
  links: string[];
  at?: string;
  cards?: string;
  start?: string;
  to?: string;
  offer?: string;
  reply?: string;
  names: boolean;
  diff: boolean;
  /** what follows a bare -- */
  rest?: string[];
}

export function parseArgs(argv: string[]): Args {
  const a: Args = { _: [], bind: [], human: false, all: false, where: [], vars: [], inner: [], links: [], names: false, diff: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new CliError(`${x} needs a value`);
      return v;
    };
    if (x === "--note") a.note = value();
    else if (x === "--evidence") a.evidence = value();
    else if (x === "--file") a.file = value();
    else if (x === "--link") a.links.push(value());
    else if (x === "--at") a.at = value();
    else if (x === "--run") a.run = value();
    else if (x === "--step") a.step = value();
    else if (x === "--outcome") a.outcome = value();
    else if (x === "--bind") a.bind.push(value());
    else if (x === "--var") a.vars.push(value());
    else if (x === "--inner") a.inner.push(value());
    else if (x === "--human") a.human = true;
    else if (x === "--all") a.all = true;
    else if (x === "--process") a.process = value();
    else if (x === "--status") a.status = value();
    else if (x === "--where") a.where.push(value());
    else if (x === "--cards") a.cards = value();
    else if (x === "--start") a.start = value();
    else if (x === "--to") a.to = value();
    else if (x === "--offer") a.offer = value();
    else if (x === "--reply") a.reply = value();
    else if (x === "--names") a.names = true;
    else if (x === "--diff") a.diff = true;
    else if (x === "--" && a.diff) { a.rest = argv.slice(i + 1); break; }
    else if (x.startsWith("--")) throw new CliError(`unknown option ${x}`);
    else a._.push(x);
  }
  return a;
}

function pairs(items: string[]): Record<string, string> {
  return Object.fromEntries(items.map((kv) => {
    const i = kv.indexOf("=");
    if (i < 1) throw new CliError(`expected key=value, got ${kv}`);
    return [kv.slice(0, i), kv.slice(i + 1)];
  }));
}

async function call(method: string, path: string, body?: unknown): Promise<any> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new CliError(`flowd is not running: launchctl kickstart gui/${process.getuid?.() ?? "$UID"}/local.flows`);
  }
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new CliError(data.error ?? (Array.isArray(data.errors) ? data.errors.join("\n") : `HTTP ${res.status}`));
  return data;
}

async function hook(path: string, body: Record<string, unknown>): Promise<number> {
  try {
    await fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(2_000) });
  } catch {
    // flowd down or slow: a hook must stay silent and quick
  }
  return 0;
}

/** At login agterm, whose launch runs `flow sidebar`, may be up before flowd. */
async function flowdUp(): Promise<void> {
  const until = Date.now() + Number(process.env.FLOWD_WAIT_MS || 60_000);
  while (Date.now() < until) {
    if (await fetch(BASE, { signal: AbortSignal.timeout(2_000) }).then(() => true, () => false)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
}

const out = (s: string) => { process.stdout.write(`${s}\n`); };
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** What a Claude Code hook gets on stdin; anything unreadable is no input. */
async function stdinJson(): Promise<Record<string, unknown>> {
  if (process.stdin.isTTY) return {};
  const text = await new Promise<string>((resolve) => {
    let s = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => { s += c; });
    process.stdin.on("end", () => resolve(s));
    process.stdin.on("error", () => resolve(s));
    setTimeout(() => resolve(s), 1_000).unref();
  });
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/** This agterm pane as flowd names it: the session id, `<id>:right` in its split pane. */
const agtermSession = () =>
  process.env.AGTERM_SESSION_ID ? `${process.env.AGTERM_SESSION_ID}${process.env.AGTERM_PANE === "right" ? ":right" : ""}` : "";

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd === "agterm-hook") {
    // the event on stdin says which pane set a status (a split pane runs an agent of its own)
    const event = await stdinJson();
    const pane = str((event.payload as Record<string, unknown> | undefined)?.pane);
    return hook("/agterm", { kind: process.env.AGT_EVENT_KIND, status: process.env.AGT_EVENT_STATUS, session: process.env.AGT_SESSION_ID, pane });
  }
  if (cmd === "claude-hook") {
    const event = rest[0];
    if (event === "compacted") return hook("/claude", { event, session: process.env.FLOW_SESSION || agtermSession() });
    // turn signals are for zmx sessions only: agterm reports an agterm session's turns itself
    if (!process.env.FLOW_SESSION) return 0;
    const input = await stdinJson();
    return hook("/claude", { event, session: process.env.FLOW_SESSION, claude: str(input.session_id), source: str(input.source) });
  }
  const session = process.env.FLOW_SESSION || agtermSession() || undefined;
  // Claude Code tells its commands which conversation they run in: flowd reads that one for the run's card
  const claude = str(process.env.CLAUDE_CODE_SESSION_ID);
  try {
    const a = parseArgs(rest);
    switch (cmd) {
      case "show": {
        const q = new URLSearchParams();
        if (a.run) q.set("run", a.run);
        if (a.step) q.set("entry", a.step);
        if (!a.run && session) q.set("session", session);
        if (!a.run && claude) q.set("claude", claude);
        out((await call("GET", `/api/show?${q}`)).text);
        return 0;
      }
      case "done":
      case "failed": {
        if (cmd === "failed" && !a.note) throw new CliError("flow failed needs --note saying what went wrong");
        await call("POST", "/api/report", { session, claude, run: a.run, entry: a.step, outcome: cmd, note: a.note, evidence: a.evidence, human: a.human });
        out(`recorded ${cmd}${a.step ? ` for ${a.step}` : ""}`);
        return 0;
      }
      case "wait": {
        if (!a.note) throw new CliError("flow wait needs --note saying what you are waiting for");
        await call("POST", "/api/wait", { session, claude, run: a.run, entry: a.step, note: a.note, human: a.human,
          ...(a.file ? { file: resolve(a.file) } : {}), ...(a.links.length ? { links: a.links } : {}) });
        out(`waiting: ${a.note}`);
        return 0;
      }
      case "say": {
        if (a._.length !== 1 || !a._[0].trim()) throw new CliError('usage: flow say "text" [--file PATH] [--link URL]... [--run ID]');
        await call("POST", "/api/say", { session: a.run ? undefined : session, run: a.run, text: a._[0], file: a.file ? resolve(a.file) : undefined, ...(a.links.length ? { links: a.links } : {}) });
        out("sent");
        return 0;
      }
      case "review": {
        if (!a.note || (a.diff ? a._.length > 2 : a._.length !== 1)) {
          throw new CliError('usage: flow review FILE --note "what you ask of them, in a line" [--cards CARDS.json]   (or: flow review --diff [REV [REV]] --note "…" [-- PATH …])');
        }
        const r = await call("POST", "/api/review", { session: a.run ? undefined : session, run: a.run, entry: a.step, note: a.note, cards: a.cards && resolve(a.cards),
          ...(a.diff ? { diff: { cwd: process.cwd(), revs: a._, paths: a.rest ?? [] } } : { file: resolve(a._[0]) }) });
        out(r.id);
        return 0;
      }
      case "ask": {
        const link = a.links.length === 1 ? a.links[0] : undefined;
        if (!a.note || a.links.length > 1 || (a._.length === 1) === Boolean(link) || a._.length > 1) {
          throw new CliError('usage: flow ask FILE --note "the question, in a line"   (or: flow ask --link URL --note "…" for a page you made)');
        }
        const r = await call("POST", "/api/ask", { session: a.run ? undefined : session, run: a.run, entry: a.step, ...(link ? { link } : { file: resolve(a._[0]) }), note: a.note });
        if (r.chat) process.stderr.write(`flow: the link was not posted to the messenger: ${r.chat}\n`);
        out(r.url);
        return 0;
      }
      case "route": {
        const ids = a._.map(Number);
        if (!ids.length || !ids.every((n) => Number.isInteger(n) && n > 0)) throw new CliError("usage: flow route ID… --start PROCESS [--var k=v …] | --to RUN | --offer RUN | --reply TEXT   [--note T]");
        const r = await call("POST", "/api/route", { session, ids, start: a.start, to: a.to, offer: a.offer, reply: a.reply, note: a.note, vars: pairs(a.vars) });
        out(`${ids.join(" ")} ${a.reply !== undefined ? "answered" : a.offer !== undefined ? `offered for ${r.run}` : `→ ${r.run}`}`);
        return 0;
      }
      case "inbox": {
        const { messages } = await call("GET", "/api/inbox");
        if (!messages.length) out("no messages");
        for (const m of messages) out(`${m.id}  ${m.state}${m.run ? ` ${m.run}` : ""}${m.answer ? `: ${m.answer}` : ""}\n${m.text.split("\n").map((l: string) => `  ${l}`).join("\n")}`);
        return 0;
      }
      case "publish": {
        if (a._.length !== 1) throw new CliError("usage: flow publish FILE");
        out((await call("POST", "/api/publish", { file: resolve(a._[0]) })).url);
        return 0;
      }
      case "off":
      case "on": {
        const r = await call("POST", "/api/switch", { on: cmd === "on" });
        out(r.off === null ? "flows is on: the runs it paused go on" : "flows is off: nothing new starts, running runs are paused (flow on to go on)");
        return 0;
      }
      case "skip": {
        if (!a.note) throw new CliError("flow skip needs --note saying why");
        await call("POST", "/api/skip", { session: a._[0] ? undefined : session, run: a._[0] ?? a.run, note: a.note });
        out("skipped");
        return 0;
      }
      case "reopen": {
        if (a._.length !== 1 || !a.at) throw new CliError("usage: flow reopen RUN --at ENTRY [--note T]");
        await call("POST", `/api/runs/${encodeURIComponent(a._[0])}/reopen`, { entry: a.at, note: a.note });
        out(`${a._[0]} reopened at ${a.at}`);
        return 0;
      }
      case "set": {
        if (!a._.length) throw new CliError("usage: flow set key=value …");
        const vars = pairs(a._);
        await call("POST", "/api/vars", { session, run: a.run, vars });
        for (const [k, v] of Object.entries(vars)) {
          if (k !== "pr" && PR_URL.test(v)) process.stderr.write(`flow: hint: ${k} looks like a pull request — the standard name is pr (flow set pr=${v})\n`);
          if (k !== "slack_thread" && SLACK_URL.test(v)) process.stderr.write(`flow: hint: ${k} looks like a Slack thread — the standard name is slack_thread (flow set slack_thread=${v})\n`);
          const key = k === "issue_url" ? null : ISSUE_URL.exec(v)?.[1];
          if (key) process.stderr.write(`flow: hint: ${k} looks like an issue's page — the standard names are issue for its key and issue_url for the link (flow set issue=${key} issue_url=${v})\n`);
        }
        out("ok");
        return 0;
      }
      case "signal": {
        const [raw, ...kv] = a._;
        if (!raw) throw new CliError("usage: flow signal <type> [key=value …]");
        const type = raw.includes(".") ? raw : `signal.${raw}`;
        await call("POST", "/api/events", { type, run: a.run, outcome: a.outcome, data: pairs(kv) });
        out(`sent ${type}`);
        return 0;
      }
      case "start": {
        const [name] = a._;
        if (!name) throw new CliError("usage: flow start <process> [--bind role=SESSION …] [--var key=value …] [--inner <process|none> …]");
        const r = await call("POST", "/api/runs", { process: name, bind: pairs(a.bind), vars: pairs(a.vars), ...(a.inner.length ? { inner: a.inner } : {}) });
        // the id stays the first word: scripts read it
        out(r.nests ? `${r.nests.process} will run inside ${r.nests.in} when it reaches inner`
          : r.queued ? `${r.run} queued: ${ordinal(r.queued.position)} in line, ${r.queued.open} of ${r.queued.max} runs open` : r.run);
        return 0;
      }
      case "ls": {
        const where = Object.entries(pairs(a.where));
        // --status goes to flowd as typed: its statuses, its limit and its refusal are the server's
        const q = new URLSearchParams();
        if (a.all) q.set("all", "1");
        if (a.status !== undefined) q.set("status", a.status);
        const runs = (await call("GET", `/api/runs${q.size ? `?${q}` : ""}`)).filter((r: any) =>
          (!a.process || r.process === a.process) && where.every(([k, v]) => r.vars?.[k] === v));
        if (!runs.length) out("no runs");
        for (const r of runs) {
          if (a.names) { out(`${r.id}  ${r.status}  ${r.name}`); continue; }
          out([r.id, `it.${r.iteration}`, r.status, r.queue ? `${ordinal(r.queue.position)} in line` : "", r.current ? `${r.current} (${r.currentStatus}${r.agentWait ? `, waiting: ${r.agentWait.note}` : ""})` : r.queue ? "" : "-",
            r.waitingOn ? `waits ${r.waitingOn}` : "", r.heldBy ? `waits hold ${r.heldBy.hold}${r.heldBy.run ? ` (${r.heldBy.run})` : ""}` : "", r.reason ?? "", r.parent ? `↳ ${r.parent}` : ""].filter(Boolean).join("  "));
        }
        // a filtered ls is a question a script asks: exit 1 is "no such run"
        return !runs.length && (a.process || where.length || a.status) ? 1 : 0;
      }
      case "check": {
        const { checkDefs } = await import("./check.ts");
        const { flowsHome } = await import("./defs.ts");
        const r = await checkDefs(flowsHome(), a._[0]);
        for (const line of r.lines) out(line);
        return r.ok ? 0 : 1;
      }
      case "sidebar": {
        await flowdUp(); // still down: the call below says so
        const { row, router } = await call("GET", "/api/sidebar");
        if (!router) throw new CliError("there is no router yet: it starts with the first message on the home screen; then run flow sidebar");
        const { pinPage } = await import("./agterm.ts");
        let left: "hidden" | "asking";
        try {
          left = await pinPage(router, BASE, { row, adopt: (made) => call("POST", "/api/sidebar", { session: made }), socket: process.env.AGT_SOCKET || process.env.AGTERM_SOCKET || undefined });
        } catch (e) {
          throw new CliError(e instanceof Error ? e.message : String(e));
        }
        out("flows is the first row in agterm");
        if (left === "asking") out("the router waits for your answer in its terminal, so it stays in the sidebar: answer it, then run flow sidebar again");
        return 0;
      }
      case "install": {
        const { install, InstallRefused } = await import("./install.ts");
        try {
          await install();
        } catch (e) {
          if (e instanceof InstallRefused) throw new CliError(e.message);
          throw e;
        }
        return 0;
      }
      case "daemon": {
        const { startDaemon } = await import("./main.ts");
        await startDaemon();
        return -1;
      }
      case undefined:
      case "help":
      case "--help":
      case "-h":
        out(HELP);
        return 0;
      default:
        throw new CliError(`unknown command ${cmd} (flow help)`);
    }
  } catch (e) {
    if (e instanceof CliError) {
      process.stderr.write(`flow: ${e.message}\n`);
      return 1;
    }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => {
    if (code >= 0) process.exit(code);
  });
}
