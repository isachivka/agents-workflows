import { LANGS } from "./cards.ts";
import { agentOf } from "./skills.ts";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parse } from "yaml";
import { Cron } from "croner";
import type { Defs, Dict, Entry, OnFail, Process, Role, StepDef, Trigger, WaitFor } from "./types.ts";

export const CORE_EVENTS = [
  "flow.step.done", "flow.step.failed", "flow.iteration.done",
  "flow.run.done", "flow.run.needs-human", "flow.run.reopened", "flow.trigger.skipped",
];
export const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

export class DefError extends Error {
  errors: string[];
  constructor(errors: string[]) {
    super(errors.join("; "));
    this.errors = errors;
  }
}

export interface DefCtx { steps: Record<string, StepDef>; eventTypes: Set<string>; actionNames: Set<string> }
export type DefKind = "process" | "step";

export function flowsHome(): string {
  return process.env.FLOWS_HOME || join(homedir(), ".config", "flows");
}

export function parseDuration(s: unknown): number {
  const m = /^(\d+)(s|m|h|d)$/.exec(String(s));
  if (!m) throw new Error(`bad duration ${JSON.stringify(s)} (use 30s, 10m, 2h, 1d)`);
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as "s" | "m" | "h" | "d"];
  return Number(m[1]) * unit;
}

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/;
const isObj = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** a skill as Claude Code and Codex name it: `deliver`, or `plugin:skill` */
const SKILL_RE = /^[A-Za-z0-9][\w.-]*(:[A-Za-z0-9][\w.-]*)?$/;

const NOTIFY = new Set(["waits", "waits_text", "done", "done_text"]);
const PROCESS_NOTIFY = new Set(["end", "done_text", "stopped_text"]);
const camel = (k: string) => k.replace(/_(\w)/g, (_m, c: string) => c.toUpperCase());

/** `notify:` of a step or an entry (`process: false`), or of a process; errors name where a misplaced key belongs. */
function parseNotify(raw: unknown, at: string, err: (m: string) => void, process = false): Dict | undefined {
  if (raw === undefined) return undefined;
  // a process's `notify: false`: flowd posts nothing of its own for its runs
  if (process && typeof raw === "boolean") return raw ? {} : { off: true };
  if (!isObj(raw)) { err(`${at}notify must be a mapping${process ? ", or false" : ""}`); return undefined; }
  const keys = process ? PROCESS_NOTIFY : NOTIFY;
  const out: Dict = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!keys.has(k)) {
      if (process && NOTIFY.has(k)) err(`${at}notify.${k} belongs to a step's or an entry's notify, not the process's`);
      else if (!process && PROCESS_NOTIFY.has(k)) err(`${at}notify.${k} belongs to the process's notify (the run's end)`);
      else err(`${at}notify: unknown key ${k}`);
      continue;
    }
    if (k.endsWith("_text")) {
      if (typeof v !== "string" || !v.trim()) err(`${at}notify.${k} must be a text`);
      else out[camel(k)] = v;
    } else if (typeof v !== "boolean") err(`${at}notify.${k} must be true or false`);
    else out[k] = v;
  }
  return out;
}

export function parseStep(id: string, text: string, source = ""): StepDef {
  const errors: string[] = [];
  if (!NAME_RE.test(id)) errors.push(`step id ${id} must match ${NAME_RE}`);
  const m = FRONTMATTER.exec(text.replace(/\r\n/g, "\n"));
  if (!m) throw new DefError([...errors, "missing --- frontmatter --- block"]);
  let fm: Dict = {};
  try {
    const parsed = parse(m[1]) ?? {};
    if (isObj(parsed)) fm = parsed;
    else errors.push("frontmatter must be a mapping");
  } catch (e) {
    errors.push(`frontmatter: ${message(e)}`);
  }
  for (const k of Object.keys(fm)) if (k !== "summary" && k !== "skills" && k !== "notify") errors.push(`unknown key ${k}`);
  const notify = parseNotify(fm.notify, "", (m) => errors.push(m));
  if (typeof fm.summary !== "string" || !fm.summary.trim()) errors.push("summary is required");
  const skills = fm.skills ?? [];
  if (!Array.isArray(skills) || !skills.every((x) => typeof x === "string" && SKILL_RE.test(x))) errors.push("skills must be a list of skill names (deliver, plugin:skill)");
  if (!m[2].trim()) errors.push("body is empty");
  if (errors.length) throw new DefError(errors);
  return { id, summary: String(fm.summary).trim(), body: m[2].trim(), skills: skills as string[], ...(notify ? { notify } : {}), source };
}

export function splitStep(text: string): { summary: string; body: string; skills: string[] } {
  const m = FRONTMATTER.exec(text.replace(/\r\n/g, "\n"));
  if (!m) return { summary: "", body: text, skills: [] };
  let summary = "";
  let skills: string[] = [];
  try {
    const fm = parse(m[1]);
    if (isObj(fm) && typeof fm.summary === "string") summary = fm.summary;
    if (isObj(fm) && Array.isArray(fm.skills)) skills = fm.skills.map(String);
  } catch {
    // lenient: the editor shows whatever is there
  }
  return { summary, body: m[2].trim(), skills };
}

export const PROCESS_KEYS = new Set(["label", "description", "cwd", "workspace", "window", "terminal", "repeat", "max_runs", "max_working", "hibernate", "respawn_lost", "pause_on", "triggers", "roles", "steps", "notify", "inbox", "talk", "remark", "restore"]);
export const ENTRY_KEYS = new Set(["id", "step", "role", "do", "text", "with", "wait_for", "wait", "sh", "cwd", "on_fail", "retries", "after", "detour", "timeout", "hold", "inner", "notify", "hibernate"]);
const SESSION_ACTIONS = new Set(["clear", "compact", "type"]);

const knownEvent = (type: string, ctx: DefCtx) => ctx.eventTypes.has(type) || /^signal\.[a-z0-9.-]+$/.test(type);

/** A text, or one in each of the UI's languages: then the first one written is the text everywhere else. */
function inLanguages(v: unknown): { text: string; all?: Record<string, string> } | null {
  if (typeof v === "string") return v.trim() ? { text: v.trim() } : null;
  const all = isObj(v) ? Object.entries(v).map(([lang, x]): [string, string] => [lang, typeof x === "string" ? x.trim() : ""]) : [];
  if (!all.length || all.some(([lang, x]) => !LANGS.includes(lang) || !x)) return null;
  return { text: all[0][1], all: Object.fromEntries(all) };
}

export function parseProcess(name: string, text: string, ctx: DefCtx, source = ""): Process {
  const errors: string[] = [];
  const err = (m: string) => { errors.push(m); };
  if (!NAME_RE.test(name)) err(`process name ${name} must match ${NAME_RE}`);
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (e) {
    throw new DefError([`yaml: ${message(e)}`]);
  }
  if (!isObj(raw)) throw new DefError(["a process file must be a YAML mapping"]);
  for (const k of Object.keys(raw)) if (!PROCESS_KEYS.has(k)) err(`unknown key ${k}`);

  const description = inLanguages(raw.description);
  if (!description) err(raw.description == null || typeof raw.description === "string" ? "description is required" : "description must be a line, or one in each language: {en: …, ru: …}");
  const cwd = typeof raw.cwd === "string" ? raw.cwd.trim() : "";
  if (!cwd) err("cwd is required");
  const repeat = raw.repeat ?? false;
  if (typeof repeat !== "boolean") err("repeat must be true or false");
  let hibernateMs: number | undefined; // the process's; an entry may set its own
  if (raw.hibernate !== undefined) {
    try {
      hibernateMs = parseDuration(raw.hibernate);
    } catch (e) {
      err(`hibernate: ${message(e)}`);
    }
  }
  if (raw.respawn_lost !== undefined && typeof raw.respawn_lost !== "boolean") err("respawn_lost must be true or false");
  let pauseOn: Process["pauseOn"];
  if (raw.pause_on !== undefined) {
    const po = raw.pause_on;
    if (!isObj(po) || typeof po.on !== "string" || !po.on) err("pause_on must be {on: <event type>, where: {...}}");
    else if (!knownEvent(po.on, ctx)) err(`pause_on: unknown event type ${po.on}`);
    else if ((po.with !== undefined && !isObj(po.with)) || (po.where !== undefined && !isObj(po.where))) err("pause_on: with and where must be mappings");
    else pauseOn = { on: po.on, with: isObj(po.with) ? po.with : {}, where: isObj(po.where) ? po.where : {} };
  }
  const maxWorking = raw.max_working;
  if (maxWorking !== undefined && (!Number.isInteger(maxWorking) || (maxWorking as number) < 1)) err("max_working must be an integer >= 1");
  // max_working alone limits only working runs: then the open ones are not capped
  const maxRuns = raw.max_runs ?? (maxWorking === undefined ? 1 : Infinity);
  if (raw.max_runs !== undefined && (!Number.isInteger(maxRuns) || (maxRuns as number) < 1)) err("max_runs must be an integer >= 1");

  const label = inLanguages(raw.label);
  if (raw.label !== undefined && !label) err("label must be a few words, or a name in each language: {en: …, ru: …}");
  if (raw.workspace !== undefined && (typeof raw.workspace !== "string" || !raw.workspace.trim())) err("workspace must be a name");
  if (raw.window !== undefined && (typeof raw.window !== "string" || !raw.window.trim())) err("window must be a name");
  const terminal = raw.terminal ?? "agterm";
  if (terminal !== "agterm" && terminal !== "zmx") err("terminal must be agterm or zmx");

  const roles: Record<string, Role> = {};
  if (raw.roles !== undefined && !isObj(raw.roles)) err("roles must be a mapping");
  for (const [r, def] of Object.entries(isObj(raw.roles) ? raw.roles : {})) {
    if (r === "human") { err("role name human is reserved"); continue; }
    if (!isObj(def) || typeof def.spawn !== "string" || !def.spawn.trim()) { err(`role ${r}: spawn is required`); continue; }
    for (const k of Object.keys(def)) if (k !== "spawn" && k !== "cwd" && k !== "name" && k !== "beside") err(`role ${r}: unknown key ${k}`);
    if (def.cwd !== undefined && typeof def.cwd !== "string") err(`role ${r}: cwd must be a string`);
    if (def.name !== undefined && (typeof def.name !== "string" || !def.name.trim())) err(`role ${r}: name must be a string`);
    roles[r] = { spawn: def.spawn, cwd: typeof def.cwd === "string" ? def.cwd : undefined, name: typeof def.name === "string" ? def.name : undefined,
      ...(typeof def.beside === "string" ? { beside: def.beside } : {}) };
    if (terminal === "zmx" && agentOf(def.spawn) === "codex") err(`role ${r} runs codex, which needs terminal: agterm (its turns reach flowd through agterm)`);
  }

  const taken = new Map<string, string>(); // host → the role in its split pane
  for (const [r, role] of Object.entries(roles)) {
    if (role.beside === undefined) continue;
    if (role.beside === r || !roles[role.beside]) err(`role ${r}: beside names no role ${role.beside}`);
    else if (roles[role.beside].beside !== undefined) err(`role ${r}: beside ${role.beside}, which itself runs beside another role`);
    else if (taken.has(role.beside)) err(`role ${r}: beside ${role.beside}, whose split pane role ${taken.get(role.beside)} already takes`);
    else if (terminal === "zmx") err(`role ${r}: beside needs terminal: agterm (zmx sessions have no split pane)`);
    else taken.set(role.beside, r);
  }

  const triggers: Trigger[] = [];
  if (raw.triggers !== undefined && !Array.isArray(raw.triggers)) err("triggers must be a list");
  for (const [i, t] of (Array.isArray(raw.triggers) ? raw.triggers : []).entries()) {
    const at = `trigger ${i + 1}`;
    if (!isObj(t)) { err(`${at}: must be a mapping`); continue; }
    if (typeof t.cron === "string") {
      try {
        new Cron(t.cron, { paused: true }).stop();
      } catch (e) {
        err(`${at}: cron ${t.cron}: ${message(e)}`);
      }
      if (t.with !== undefined) err(`${at}: with only applies to on: triggers`);
      triggers.push({ cron: t.cron, where: {}, with: {} });
    } else if (typeof t.on === "string") {
      if (!knownEvent(t.on, ctx)) err(`${at}: unknown event type ${t.on}`);
      if (t.where !== undefined && !isObj(t.where)) err(`${at}: where must be a mapping`);
      if (t.with !== undefined && !isObj(t.with)) err(`${at}: with must be a mapping`);
      triggers.push({ on: t.on, where: isObj(t.where) ? t.where : {}, with: isObj(t.with) ? t.with : {} });
    } else {
      err(`${at}: needs cron or on`);
    }
  }

  const entries: Entry[] = [];
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) err("steps must be a non-empty list");
  for (const [i, r] of (Array.isArray(raw.steps) ? raw.steps : []).entries()) {
    const at = `steps[${i + 1}]`;
    if (!isObj(r)) { err(`${at}: must be a mapping`); continue; }
    for (const k of Object.keys(r)) if (!ENTRY_KEYS.has(k)) err(`${at}: unknown key ${k}`);

    let waitFor: WaitFor | undefined;
    if (typeof r.wait_for === "string") waitFor = { on: r.wait_for, where: {}, with: {} };
    else if (isObj(r.wait_for) && typeof r.wait_for.on === "string")
      waitFor = { on: r.wait_for.on, where: isObj(r.wait_for.where) ? r.wait_for.where : {}, with: isObj(r.wait_for.with) ? r.wait_for.with : {} };
    else if (r.wait_for !== undefined) err(`${at}: wait_for must be an event type or {on, where, with}`);
    if (waitFor && !knownEvent(waitFor.on, ctx)) err(`${at}: unknown event type ${waitFor.on}`);
    if (r.with !== undefined && !isObj(r.with)) err(`${at}: with must be a mapping`);
    if (isObj(r.wait_for)) {
      for (const k of ["where", "with"]) if (r.wait_for[k] !== undefined && !isObj(r.wait_for[k])) err(`${at}: wait_for.${k} must be a mapping`);
    }

    const role = typeof r.role === "string" ? r.role : undefined;
    let kind: Entry["kind"] = "wait";
    if (r.step !== undefined && r.do !== undefined) err(`${at}: step and do are exclusive`);
    if (r.inner !== undefined && (r.step !== undefined || r.do !== undefined)) err(`${at}: inner runs another process; it cannot go with step, do, wait_for, wait, sh or hold`);
    if (typeof r.step === "string") {
      if (!ctx.steps[r.step]) err(`${at}: steps/${r.step}.md is missing or invalid`);
      if (!role) err(`${at}: step needs a role`);
      else if (role !== "human" && !roles[role]) err(`${at}: undeclared role ${role}`);
      kind = role === "human" ? "human" : "agent";
    } else if (typeof r.do === "string") {
      kind = "action";
      if (SESSION_ACTIONS.has(r.do)) {
        if (!role || !roles[role]) err(`${at}: do: ${r.do} needs a declared agent role`);
        if (r.do === "type" && typeof r.text !== "string") err(`${at}: do: type needs text`);
        // flowd learns a compaction ended from Claude Code's PostCompact hook; Codex has none
        if (r.do === "compact" && role && roles[role] && agentOf(roles[role].spawn) === "codex") err(`${at}: do: compact needs a Claude agent; role ${role} runs codex`);
      } else if (!ctx.actionNames.has(r.do)) {
        err(`${at}: unknown action ${r.do}`);
      }
    } else if (r.inner !== undefined) {
      if (r.inner !== true) err(`${at}: inner must be true`);
      if (!role || !roles[role]) err(`${at}: inner needs a declared agent role`);
      if (waitFor || r.wait !== undefined || r.sh !== undefined || r.hold !== undefined) {
        err(`${at}: inner runs another process; it cannot go with step, do, wait_for, wait, sh or hold`);
      }
      kind = "inner";
    } else if (!waitFor && r.wait === undefined && r.sh === undefined) {
      err(`${at}: needs step, do, wait_for, wait or sh`);
    }
    let sh: string | undefined;
    if (r.sh !== undefined) {
      if (typeof r.sh !== "string" || !r.sh.trim()) err(`${at}: sh must be a command`);
      else if (r.step !== undefined || r.do !== undefined || r.wait !== undefined || r.role !== undefined) {
        err(`${at}: sh runs on its own; it cannot go with step, do, wait or role`);
      } else {
        kind = "action";
        sh = r.sh;
      }
    }
    if (r.cwd !== undefined && (r.sh === undefined || typeof r.cwd !== "string")) err(`${at}: cwd on a step is only for sh, and must be a path`);
    let delayMs: number | undefined;
    if (r.wait !== undefined) {
      if (r.step !== undefined || r.do !== undefined || waitFor) err(`${at}: wait is a pause on its own; it cannot go with step, do or wait_for`);
      else kind = "delay";
      try {
        delayMs = parseDuration(r.wait);
      } catch (e) {
        err(`${at}: ${message(e)}`);
      }
    }

    let onFail: OnFail = "human";
    if (r.on_fail === "retry" || r.on_fail === "human" || r.on_fail === "end") onFail = r.on_fail;
    else if (isObj(r.on_fail) && typeof r.on_fail.goto === "string") onFail = { goto: r.on_fail.goto };
    else if (r.on_fail !== undefined) err(`${at}: on_fail must be retry, human, end or {goto: id}`);

    const retries = r.retries ?? 3;
    if (!Number.isInteger(retries) || (retries as number) < 0) err(`${at}: retries must be an integer >= 0`);

    let after: { goto: string } | undefined;
    if (isObj(r.after) && typeof r.after.goto === "string") after = { goto: r.after.goto };
    else if (r.after !== undefined) err(`${at}: after must be {goto: id}`);

    const detour = r.detour ?? false;
    if (typeof detour !== "boolean") err(`${at}: detour must be true or false`);
    if (detour === true && !after) err(`${at}: a detour needs after.goto`);

    if (r.hold !== undefined && (typeof r.hold !== "string" || !NAME_RE.test(r.hold))) err(`${at}: hold must be a name: lowercase letters, digits, dashes`);

    let timeoutMs: number | undefined;
    if (r.timeout !== undefined) {
      try {
        timeoutMs = parseDuration(r.timeout);
      } catch (e) {
        err(`${at}: ${message(e)}`);
      }
    }

    let hibernateMs: number | undefined;
    if (r.hibernate !== undefined) {
      try {
        hibernateMs = parseDuration(r.hibernate);
      } catch (e) {
        err(`${at}: hibernate: ${message(e)}`);
      }
    }

    const id = typeof r.id === "string" ? r.id : String(r.step ?? r.do ?? waitFor?.on ?? (r.wait !== undefined ? "wait" : r.sh !== undefined ? "sh" : r.inner !== undefined ? "inner" : `entry-${i + 1}`));
    // an id the author writes goes into the agent's line and into commands typed by hand (--step), so it
    // follows the name rule; one computed from do or wait_for keeps its dot (slack.post, gh.merged)
    if (typeof r.id === "string" && !NAME_RE.test(r.id)) {
      const fix = r.id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "step-1";
      err(`${at}: id ${JSON.stringify(r.id)} must be lowercase letters, digits and dashes (${NAME_RE.source}): write ${fix}`);
    }
    entries.push({
      id, kind,
      step: typeof r.step === "string" ? r.step : undefined,
      role,
      do: typeof r.do === "string" ? r.do : undefined,
      text: typeof r.text === "string" ? r.text : undefined,
      with: isObj(r.with) ? r.with : {},
      waitFor, onFail, retries: retries as number, after, detour: detour === true, timeoutMs, delayMs,
      sh, cwd: sh !== undefined && typeof r.cwd === "string" ? r.cwd : undefined,
      hold: typeof r.hold === "string" ? r.hold : undefined,
      ...(r.notify !== undefined ? { notify: parseNotify(r.notify, `${at}: `, err) } : {}),
      ...(hibernateMs !== undefined ? { hibernateMs } : {}),
    });
  }

  const ids = new Set<string>();
  for (const e of entries) {
    if (ids.has(e.id)) err(`duplicate entry id ${e.id} (give one an explicit id)`);
    ids.add(e.id);
  }
  for (const e of entries) {
    for (const target of [typeof e.onFail === "object" ? e.onFail.goto : undefined, e.after?.goto]) {
      if (target !== undefined && !ids.has(target)) err(`${e.id}: goto target ${target} does not exist`);
    }
  }
  if (entries.length && entries.every((e) => e.detour)) err("at least one entry must not be a detour");
  // the engine hands an entry an event only when it waits for one (and an agent or action then starts;
  // a human step is closed by it), or as the first entry of a run an on: trigger started; a repeating
  // run's later iterations start with fresh entries and no event
  const first = entries.find((e) => !e.detour);
  const triggered = triggers.some((t) => t.on) && repeat !== true;
  for (const e of entries) {
    const text = e.step ? ctx.steps[e.step]?.body : e.text;
    const woken = e.waitFor && e.kind !== "human";
    if (!woken && !(triggered && e === first) && /\{\{\s*event\./.test(text ?? "")) {
      err(`${e.id}: ${e.step ? `step ${e.step}` : "text"} uses {{event.*}}, but only an agent step or action with wait_for (or the first entry of a non-repeating run an on: trigger started) gets an event`);
    }
  }
  // with (an action's arguments, a wait's parameters) is rendered from the run and its vars only, so
  // {{event.*}} there fails at run time even on an entry an event woke; only its top-level strings are
  // rendered, so only those are checked
  for (const e of entries) {
    for (const [where, w] of [["with", e.with], ["wait_for.with", e.waitFor?.with]] as const) {
      for (const [k, v] of Object.entries(w ?? {})) {
        if (typeof v === "string" && /\{\{\s*event\b/.test(v)) {
          err(`${e.id}: ${where}.${k} uses {{event.*}}, but with is rendered from the run and its vars only, never from an event; use {{vars.*}} (a trigger's event data are vars) or read the event in a step's text`);
        }
      }
    }
  }
  const notify = parseNotify(raw.notify, "", err, true);
  if (raw.inbox !== undefined && typeof raw.inbox !== "boolean") err("inbox must be true or false");
  if (raw.inbox === true && (entries.length !== 1 || entries[0].kind !== "agent" || entries[0].waitFor || repeat || terminal === "zmx")) {
    err("inbox: true takes the person's messages at one agent step that never ends: exactly one step with an agent role, no wait_for, no repeat, terminal: agterm");
  }
  if (raw.talk !== undefined && (typeof raw.talk !== "string" || !roles[raw.talk])) err("talk must name one of the process's roles");
  if (raw.remark !== undefined && (typeof raw.remark !== "string" || !ids.has(raw.remark))) err("remark must name one of the process's entries");
  if (raw.restore !== undefined && !entries.some((e) => e.id === raw.restore && e.kind === "human")) {
    err("restore must name one of the process's human steps: the run waits there while the person talks to the restored agent");
  }
  if (raw.restore !== undefined && terminal === "zmx") err("restore brings back agterm windows: not for terminal: zmx");
  if (errors.length) throw new DefError(errors);
  return { name, ...(raw.inbox === true ? { inbox: true } : {}), ...(typeof raw.talk === "string" ? { talk: raw.talk } : {}), ...(typeof raw.remark === "string" ? { remark: raw.remark } : {}), ...(typeof raw.restore === "string" ? { restore: raw.restore } : {}), ...(label ? { label: label.text } : {}), ...(label?.all ? { labels: label.all } : {}),
    description: description!.text, ...(description!.all ? { descriptions: description!.all } : {}), cwd, repeat: repeat as boolean, maxRuns: maxRuns as number,
    ...(maxWorking !== undefined ? { maxWorking: maxWorking as number } : {}),
    ...(hibernateMs !== undefined ? { hibernateMs } : {}),
    ...(raw.respawn_lost === true ? { respawnLost: true } : {}),
    ...(pauseOn ? { pauseOn } : {}), ...(notify ? { notify } : {}),
    workspace: typeof raw.workspace === "string" && raw.workspace.trim() ? raw.workspace.trim() : undefined,
    ...(typeof raw.window === "string" && raw.window.trim() ? { window: raw.window.trim() } : {}),
    terminal: terminal as Process["terminal"], triggers, roles, entries, source };
}

const files = (dir: string, ext: string) => (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(ext)).sort() : []);
const errorsOf = (e: unknown) => (e instanceof DefError ? e.errors : [message(e)]);

export function loadDefs(home: string, eventTypes: Set<string>, actionNames: Set<string>): Defs {
  const defs: Defs = { processes: {}, steps: {}, invalid: {} };
  for (const f of files(join(home, "steps"), ".md")) {
    const id = basename(f, ".md");
    const path = join(home, "steps", f);
    try {
      defs.steps[id] = parseStep(id, readFileSync(path, "utf8"), path);
    } catch (e) {
      defs.invalid[`step:${id}`] = errorsOf(e);
    }
  }
  const ctx: DefCtx = { steps: defs.steps, eventTypes, actionNames };
  for (const f of files(join(home, "processes"), ".yaml")) {
    const name = basename(f, ".yaml");
    const path = join(home, "processes", f);
    try {
      defs.processes[name] = parseProcess(name, readFileSync(path, "utf8"), ctx, path);
    } catch (e) {
      defs.invalid[`process:${name}`] = errorsOf(e);
    }
  }
  return defs;
}

export function defPath(home: string, kind: DefKind, name: string): string {
  return kind === "step" ? join(home, "steps", `${name}.md`) : join(home, "processes", `${name}.yaml`);
}

export function readDef(home: string, kind: DefKind, name: string): { text: string; mtime: number } | null {
  if (!NAME_RE.test(name)) return null;
  const path = defPath(home, kind, name);
  if (!existsSync(path)) return null;
  return { text: readFileSync(path, "utf8"), mtime: statSync(path).mtimeMs };
}

const CHANGED = "the file changed on disk; reload it";

/** The directories outside `home` that its definitions and plugins.yaml link to: watched for edits as `home` is. */
export function linkedDirs(home: string): string[] {
  const root = existsSync(home) ? realpathSync(home) : home;
  const files = ["steps", "processes", "plugins"].flatMap((d) => {
    const dir = join(home, d);
    return existsSync(dir) ? readdirSync(dir).map((f) => join(dir, f)) : [];
  });
  const dirs = new Set<string>();
  for (const f of [...files, join(home, "plugins.yaml")]) {
    try {
      if (!lstatSync(f).isSymbolicLink()) continue;
      const dir = dirname(realpathSync(f));
      if (dir !== root && !dir.startsWith(root + "/")) dirs.add(dir);
    } catch { /* a dangling link: nothing to watch */ }
  }
  return [...dirs].sort();
}

/** What the home's links point to outside it, with each target's mtime: it changes when one of them does. */
export function linkedState(home: string): string {
  const root = existsSync(home) ? realpathSync(home) : home;
  const files = ["steps", "processes", "plugins"].flatMap((d) => {
    const dir = join(home, d);
    return existsSync(dir) ? readdirSync(dir).map((f) => join(dir, f)) : [];
  });
  const out: string[] = [];
  for (const f of [...files, join(home, "plugins.yaml")]) {
    try {
      if (!lstatSync(f).isSymbolicLink()) continue;
      const target = realpathSync(f);
      if (target.startsWith(root + "/")) continue;
      const st = statSync(target);
      out.push(`${f}>${target}@${st.mtimeMs}:${st.size}`);
    } catch { /* a dangling link: nothing to compare */ }
  }
  return out.sort().join("\n");
}

export function writeDef(home: string, kind: DefKind, name: string, text: string, baseMtime: number | null, ctx: DefCtx):
  { ok: true; mtime: number } | { ok: false; status: 409 | 422; errors: string[] } {
  if ((readDef(home, kind, name)?.mtime ?? null) !== baseMtime) return { ok: false, status: 409, errors: [CHANGED] };
  try {
    if (kind === "step") parseStep(name, text);
    else parseProcess(name, text, ctx);
  } catch (e) {
    return { ok: false, status: 422, errors: errorsOf(e) };
  }
  // a definition linked in from elsewhere (a repo shared between machines) is written there, the link kept
  const linked = defPath(home, kind, name);
  const path = existsSync(linked) && lstatSync(linked).isSymbolicLink() ? realpathSync(linked) : linked;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
  return { ok: true, mtime: statSync(path).mtimeMs };
}

export function deleteDef(home: string, kind: DefKind, name: string, baseMtime: number | null):
  { ok: true } | { ok: false; status: 404 | 409; errors: string[] } {
  const cur = readDef(home, kind, name);
  if (!cur) return { ok: false, status: 404, errors: [`no ${kind} ${name}`] };
  if (cur.mtime !== baseMtime) return { ok: false, status: 409, errors: [CHANGED] };
  unlinkSync(defPath(home, kind, name));
  return { ok: true };
}
