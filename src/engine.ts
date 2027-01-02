import { renderTemplate, RenderError } from "./template.ts";
import { TERMINAL } from "./types.ts";
import type { Action, Defs, Dict, Entry, EntryState, FlowEvent, Input, Outcome, Process, RunState, StepResult, WaitFor } from "./types.ts";

export const REMIND_AFTER_MS = 30_000;
export const MAX_REMINDERS = 2;
export const COMPACT_TIMEOUT_MS = 600_000;
export const START_TIMEOUT_MS = 120_000;
/** respawn_lost: how early in a step an agent's lost session counts as lost, not as its own end */
export const LOST_EARLY_MS = 600_000;
export const SHELL_TIMEOUT_MS = 1_800_000;

export const envName = (k: string) => k.toUpperCase().replace(/[^A-Z0-9_]/g, "_");

/** What a shell entry sees of the run: env vars only, so no outside value is ever run as code. */
export function shellEnv(run: RunState, event?: FlowEvent): Record<string, string> {
  const env: Record<string, string> = { FLOW_RUN: run.id, FLOW_PROCESS: run.process, FLOW_ITERATION: String(run.iteration) };
  for (const [k, v] of Object.entries(run.vars)) env[`FLOW_VAR_${envName(k)}`] = v;
  for (const [k, v] of Object.entries(event?.data ?? {})) {
    if (v !== null && v !== undefined && typeof v !== "object") env[`FLOW_EVENT_${envName(k)}`] = String(v);
  }
  return env;
}

/** 86400000 → "1d", 5400000 → "90m": the largest whole unit, as `wait:` and `timeout:` take it. */
export function formatDuration(ms: number): string {
  for (const [unit, size] of [["d", 86_400_000], ["h", 3_600_000], ["m", 60_000]] as const) {
    if (ms % size === 0) return `${ms / size}${unit}`;
  }
  return `${Math.round(ms / 1000)}s`;
}

export const notStartedText = (entry: string) =>
  `${entry}: the agent has not started 2 min after its line was delivered — look at its terminal (a trust or login prompt, an error)`;

/** Which round and attempt of an entry a line or a report belongs to. */
export const passOf = (run: RunState, entry: string): string => `${run.iteration}.${run.entries[entry]?.attempts ?? 0}`;

export const blankEntry = (): EntryState => ({ status: "pending", attempts: 0, failures: 0, sawActive: false, reminded: 0 });

export function newRun(id: string, p: Process, bind: Record<string, string> = {}): RunState {
  const roles: Record<string, string | null> = {};
  for (const r of Object.keys(p.roles)) roles[r] = bind[r] ?? null;
  const entries: Record<string, EntryState> = {};
  for (const e of p.entries) entries[e.id] = blankEntry();
  return { id, process: p.name, iteration: 1, status: "running", vars: {}, roles, entries, current: null };
}

/** 1st, 2nd, 3rd, 4th, … 11th, 21st */
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

export const queueText = (run: string, position: number, open: number, max: number) =>
  `▶ flow: ${run} is queued — now ${ordinal(position)} in line (${open} of ${max} runs open). Nothing to do: it starts by itself.`;

/** 2d, 5h, 12m: how long, rounded down to the largest whole unit */
const ageText = (ms: number) => {
  for (const [unit, size] of [["d", 86_400_000], ["h", 3_600_000]] as const) if (ms >= size) return `${Math.floor(ms / size)}${unit}`;
  return `${Math.floor(ms / 60_000)}m`;
};

export const pingText = (run: RunState, entry: string, on: string, waited: number) =>
  `▶ flow: the user asks you to ping whoever ${run.id} is waiting on — step ${entry} has waited ${ageText(waited)} for ${on}. ` +
  (run.vars.pr ? `PR: ${run.vars.pr}. ` : "") +
  (run.vars.slack_thread ? `Slack thread: ${run.vars.slack_thread}. ` : "") +
  "Find who that is (requested reviewers, owners) and nudge them where the team talks (the thread, else the PR), then end your turn. " +
  `Do not report the step: the flow keeps waiting for ${on}.`;

export const nudgeText = (run: RunState, entry: string) =>
  `▶ flow: step ${entry} · ${run.id} it.${run.iteration} — run \`flow show\` for the instructions`;

export const reminderText = (entry: string) =>
  `▶ flow: step ${entry} is not closed — \`flow done\`, \`flow failed --note "…"\`, or \`flow wait --note "…"\` if you are waiting on purpose`;

/** Why a run stopped when its process went invalid or missing; a tick once it is back lets the run go on. */
export const missingProcess = (name: string) => `process ${name} is invalid or missing`;

/** YYYY-MM-DD in local time: the day a person would name */
const localDate = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function renderData(run: RunState, event?: FlowEvent): Dict {
  return {
    run: { id: run.id, process: run.process, iteration: run.iteration, date: run.startedAt === undefined ? undefined : localDate(run.startedAt) },
    vars: run.vars,
    event: event ? { type: event.type, outcome: event.outcome, data: event.data } : undefined,
  };
}

export function renderPrompt(run: RunState, entry: Entry, defs: Defs): string {
  const def = entry.step ? defs.steps[entry.step] : undefined;
  if (!def) throw new RenderError(`step file ${entry.step}.md is missing or invalid`);
  return renderTemplate(def.body, renderData(run, run.entries[entry.id]?.event));
}

export function renderWith(w: Dict, run: RunState): Dict {
  const out: Dict = {};
  for (const [k, v] of Object.entries(w)) out[k] = typeof v === "string" ? renderTemplate(v, renderData(run)) : v;
  return out;
}

export function matches(where: Dict, data: Dict): boolean {
  return Object.entries(where).every(([k, v]) => data[k] !== undefined && String(data[k]) === String(v));
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** holders: which open run stands on an entry holding each name (from the daemon) */
export interface StepCtx { process?: Process; defs: Defs; now: number; holders?: Record<string, string> }

export function step(prev: RunState, input: Input, ctx: StepCtx): StepResult {
  if (TERMINAL.includes(prev.status) && input.kind !== "reopen") {
    const hint = input.kind === "goto" ? `; to bring it back at ${input.entry}, reopen it (flow reopen ${prev.id} --at ${input.entry})` : "";
    return { run: prev, actions: [], error: `run ${prev.id} is ${prev.status}${hint}` };
  }
  const run: RunState = structuredClone(prev);
  const actions: Action[] = [];
  const { defs, now } = ctx;
  const fail = (error: string): StepResult => ({ run: prev, actions: [], error });
  const done = (): StepResult => ({ run, actions });

  const emit = (type: string, data: Dict = {}) => {
    actions.push({ kind: "emit", event: { type, data: { process: run.process, run: run.id, ...data }, source: "flow" } });
  };
  const halt = (reason: string) => {
    run.status = "needs-human";
    run.reason = reason;
    emit("flow.run.needs-human", { reason });
  };
  const resume = () => {
    if (run.status === "needs-human") {
      run.status = "running";
      run.reason = undefined;
      run.startBlocked = undefined;
    }
  };

  // inputs that do not need a valid process definition
  switch (input.kind) {
    case "stop": {
      if (run.current && run.entries[run.current]?.status === "waiting") actions.push({ kind: "unwatch", entry: run.current });
      run.status = "stopped";
      delete run.returned;
      delete run.stuck;
      return done();
    }
    case "pause":
      if (run.status !== "running") return fail(`only a running run can be paused (this one is ${run.status})`);
      run.status = "paused";
      run.pausedAt = now;
      if (input.by) run.pausedBy = input.by;
      return done();
    case "resume": {
      if (run.status !== "paused") return fail(`run ${run.id} is not paused`);
      run.status = "running";
      // time paused does not count: the current entry's clocks move on by it (timeouts, start watch, reminders);
      // a pause entry (`wait: 24h`) is wall time and keeps its own
      const kind = ctx.process?.entries.find((e) => e.id === run.current)?.kind;
      const s = run.current && kind !== "delay" ? run.entries[run.current] : undefined;
      const gap = run.pausedAt === undefined ? 0 : Math.max(0, now - run.pausedAt);
      if (s && gap) {
        if (s.startedAt !== undefined) s.startedAt += gap;
        if (s.startBy !== undefined) s.startBy += gap;
        if (s.remindAt !== undefined) s.remindAt += gap;
      }
      delete run.pausedAt;
      delete run.pausedBy;
      return done();
    }
    case "set":
      Object.assign(run.vars, input.vars);
      return done();
    case "halt":
      halt(input.reason);
      return done();
    case "stuck":
      if (input.stuck) run.stuck = input.stuck;
      else delete run.stuck;
      return done();
    case "start-blocked":
      if (input.entry !== run.current) return done();
      run.entries[input.entry].startBy = undefined;
      halt(input.reason);
      run.startBlocked = input.entry;
      return done();
  }

  const p = ctx.process;
  if (!p) {
    if (input.kind === "reopen") return fail(`run ${run.id} cannot be reopened: ${missingProcess(run.process)}`);
    const reason = missingProcess(run.process);
    if (run.reason !== reason) halt(reason);
    return done();
  }
  // the definition is back (fixed, or restored): a run it stopped goes on
  if (run.status === "needs-human" && run.reason === missingProcess(run.process)) resume();
  for (const e of p.entries) run.entries[e.id] ??= blankEntry();
  for (const r of Object.keys(p.roles)) if (!(r in run.roles)) run.roles[r] = null;
  const byId = (id: string) => p.entries.find((e) => e.id === id);
  const st = (id: string) => run.entries[id];
  const deliver = (role: string, text: string, entry?: string) => {
    actions.push(entry ? { kind: "deliver", role, text, entry, pass: passOf(run, entry) } : { kind: "deliver", role, text });
  };
  let iterationsEnded = 0;
  // Steps that finish at once (type, clear, a skipped inner) lead straight into the next one. Entering is a
  // loop here, not recursion, so the stack stays flat however long such a chain is. Nothing in one chain
  // waited, and those steps change nothing that decides where they go, so a step entered twice in it is a
  // goto loop that would never end: the run stops for the person instead. A new iteration starts a fresh
  // chain (the iteration guard in endIteration covers those).
  let chain: string[] | null = null;
  let next: string | null = null;
  let chainStart = 0;

  function enter(id: string): void {
    if (chain) {
      next = id; // the loop below enters it once the step that led here has returned
      return;
    }
    chain = [];
    chainStart = actions.length;
    next = id;
    try {
      while (next !== null) {
        const at: string = next;
        next = null;
        const again = chain.indexOf(at);
        if (again >= 0) {
          // what the loop typed or announced is dropped; what came before the chain (the report that led here) stays
          actions.length = chainStart;
          const ids = p!.entries.map((x) => x.id);
          const loop = [...new Set(chain.slice(again))].sort((x, y) => ids.indexOf(x) - ids.indexOf(y));
          run.current = at;
          halt(`${loop.join(", ")} go round without waiting for anything (a goto among steps that finish at once): put a step that waits in that loop`);
          break;
        }
        chain.push(at);
        enterNow(at);
      }
    } finally {
      chain = null;
      next = null;
    }
  }

  function enterNow(id: string): void {
    const e = byId(id)!;
    const s = st(id);
    run.current = id;
    Object.assign(s, { status: "pending", startedAt: now, deliveredAt: undefined, sawActive: false, remindAt: undefined, reminded: 0, wait: undefined, startBy: undefined, queued: undefined, child: undefined, respawned: undefined });
    proceed(id);
  }

  /** What entering does once the entry's hold, if any, is this run's. */
  function proceed(id: string): void {
    const e = byId(id)!;
    const s = st(id);
    const holder = e.hold ? ctx.holders?.[e.hold] : undefined;
    if (holder && holder !== run.id) {
      s.status = "waiting";
      s.queued = { hold: e.hold!, since: now };
      return;
    }
    if (e.kind === "delay") {
      s.status = "waiting"; // the tick closes it once startedAt + delayMs has passed
      return;
    }
    if (e.kind === "inner") {
      s.status = "waiting"; // the daemon attaches the nested run; its end reports this entry
      const [next, ...chain] = run.inner ?? [];
      if (next === "none") {
        s.status = "skipped";
        s.note = "no inner process";
        s.by = "system";
        return advance(id);
      }
      if (next) actions.push({ kind: "start-child", entry: id, role: e.role!, process: next, chain });
      return;
    }
    if (e.waitFor) {
      let w: WaitFor;
      try {
        w = { ...e.waitFor, with: renderWith(e.waitFor.with, run) };
      } catch (err) {
        return halt(`${id}: ${errMsg(err)}`);
      }
      s.status = "waiting";
      // a re-armed wait (retry, or a goto back within the iteration) learns what last woke it, so a
      // plugin can avoid firing again on that same thing; a new iteration starts without it
      const prev = s.woke?.type === w.on ? s.woke : undefined;
      actions.push(prev ? { kind: "watch", entry: id, waitFor: w, previous: prev } : { kind: "watch", entry: id, waitFor: w });
      return;
    }
    begin(id);
  }

  function begin(id: string): void {
    const e = byId(id)!;
    const s = st(id);
    s.status = "active";
    s.attempts++;
    s.startedAt = now;
    if (e.kind === "agent") {
      try {
        renderPrompt(run, e, defs);
      } catch (err) {
        return halt(`${id}: ${errMsg(err)}`);
      }
      deliver(e.role!, nudgeText(run, id), id); // deliveredAt is set by the "delivered" input once it is typed
      return;
    }
    if (e.kind === "human" || e.kind === "wait") return;
    if (e.do === "clear" || e.do === "compact") {
      if (!run.roles[e.role!]) return finish(id, "done", { note: `fresh session, no ${e.do} needed`, by: "system" });
      deliver(e.role!, `/${e.do}`);
      if (e.do === "clear") finish(id, "done", { by: "system" });
      return; // compact finishes on the "compacted" input
    }
    if (e.do === "type") {
      let text: string;
      try {
        text = renderTemplate(e.text ?? "", renderData(run, s.event));
      } catch (err) {
        return halt(`${id}: ${errMsg(err)}`);
      }
      deliver(e.role!, text);
      return finish(id, "done", { by: "system" });
    }
    if (e.sh !== undefined) {
      let cwd: string;
      try {
        cwd = e.cwd ? renderTemplate(e.cwd, renderData(run)) : p!.cwd;
      } catch (err) {
        return halt(`${id}: ${errMsg(err)}`);
      }
      actions.push({ kind: "shell", entry: id, command: e.sh, cwd, env: shellEnv(run, s.event), timeoutMs: e.timeoutMs ?? SHELL_TIMEOUT_MS });
      return;
    }
    let args: Dict;
    try {
      args = renderWith(e.with, run);
    } catch (err) {
      return halt(`${id}: ${errMsg(err)}`);
    }
    actions.push({ kind: "plugin-action", entry: id, name: e.do!, with: args });
  }

  function finish(id: string, outcome: Outcome, info: { note?: string; evidence?: string; by: string }): void {
    const e = byId(id)!;
    const s = st(id);
    if (e.kind === "agent" || e.kind === "inner") delete run.returned;
    if (s.status === "waiting") actions.push({ kind: "unwatch", entry: id });
    s.status = outcome;
    s.by = info.by;
    s.remindAt = undefined;
    s.wait = undefined;
    if (info.note !== undefined) s.note = info.note;
    if (info.evidence !== undefined) s.evidence = info.evidence;
    emit(outcome === "done" ? "flow.step.done" : "flow.step.failed", { entry: id, note: info.note ?? "" });
    if (outcome === "done") return advance(id);
    s.failures++;
    // end is the process's own "nothing to do here": no human, and retries does not apply
    if (e.onFail === "end") return endIteration();
    const why = info.note ? `: ${info.note}` : "";
    if (s.failures > e.retries) return halt(`${id} failed ${s.failures} times${why}`);
    if (e.onFail === "human") return halt(`${id} failed${why}`);
    if (e.onFail === "retry") return enter(id);
    jump(id, e.onFail.goto);
  }

  function advance(from: string): void {
    const e = byId(from)!;
    if (e.after) return jump(from, e.after.goto);
    const next = p!.entries.slice(p!.entries.indexOf(e) + 1).find((x) => !x.detour);
    if (next) return enter(next.id);
    endIteration();
  }

  function jump(from: string, to: string): void {
    const ids = p!.entries.map((x) => x.id);
    const fi = ids.indexOf(from);
    const ti = ids.indexOf(to);
    for (const id of ti <= fi ? ids.slice(ti, fi + 1) : [to]) {
      const old = st(id);
      run.entries[id] = { ...blankEntry(), attempts: old.attempts, failures: old.failures, woke: old.woke };
    }
    enter(to);
  }

  function endIteration(): void {
    delete run.returned;
    if (!p!.repeat) {
      run.status = "done";
      run.current = null;
      delete run.stuck;
      emit("flow.run.done", { iteration: run.iteration });
      return;
    }
    if (++iterationsEnded > 1) return halt("an iteration finished without waiting for anything; it did no work");
    emit("flow.iteration.done", { iteration: run.iteration });
    run.iteration++;
    run.vars = {};
    for (const e of p!.entries) run.entries[e.id] = blankEntry();
    if (chain) chain.length = 0; // a new iteration may enter the same steps again
    enter(p!.entries.find((x) => !x.detour)!.id);
  }

  function recover(role: string): void {
    const redeliver = cur?.role === role && cur.kind === "agent" && st(cur.id).status === "active";
    // only a halt this role caused is lifted; a failed step of another role stays with the human
    if (redeliver || run.reason?.startsWith(`role ${role} `)) resume();
    if (!redeliver) return;
    const s = st(cur.id);
    s.deliveredAt = undefined;
    s.sawActive = false;
    s.reminded = 0;
    s.remindAt = undefined;
    s.wait = undefined;
    deliver(role, nudgeText(run, cur.id), cur.id);
  }

  const curId = run.current;
  const cur = curId ? byId(curId) : undefined;
  const openChild = curId ? run.entries[curId]?.child : undefined;
  if (openChild && (input.kind === "skip" || input.kind === "retry" || input.kind === "goto")) {
    return fail(`${curId} has a nested run ${openChild} open; stop it first`);
  }
  if (curId && !cur && input.kind !== "goto" && input.kind !== "reopen" && input.kind !== "bind" && input.kind !== "respawn") {
    const reason = `entry ${curId} no longer exists`;
    if (run.reason !== reason) halt(reason);
    return done();
  }

  switch (input.kind) {
    case "reopen": {
      if (!TERMINAL.includes(prev.status)) return fail(`run ${run.id} is ${run.status}, not ended: move it with goto`);
      if (run.parent) return fail(`run ${run.id} is nested in ${run.parent.run}: its parent decides what its end meant`);
      if (!byId(input.entry)) return fail(`no entry ${input.entry} in ${p.name}`);
      run.status = "running";
      run.reason = undefined;
      run.startBlocked = undefined;
      run.pausedBy = undefined;
      run.pausedAt = undefined;
      for (const role of Object.keys(run.roles)) if (!input.keep.includes(role)) run.roles[role] = null;
      run.asleep = { ...run.asleep, ...input.asleep };
      for (const role of Object.keys(run.asleep)) if (run.roles[role]) delete run.asleep[role];
      if (!Object.keys(run.asleep).length) delete run.asleep;
      // the entry and all after it start over; a stopped run's current entry too (it may come before)
      const ids = p.entries.map((x) => x.id);
      for (const id of [...ids.slice(ids.indexOf(input.entry)), ...(cur ? [cur.id] : [])]) {
        const old = st(id);
        // a remark is new work: small ones that branch through on_fail must not add up to the retries limit
        run.entries[id] = { ...blankEntry(), attempts: old.attempts, failures: input.remark ? 0 : old.failures, woke: old.woke };
      }
      delete run.returned;
      if (input.remark) run.returned = { text: input.remark.text };
      // the number tells a second remark with the same words from this one's entry run again
      if (input.remark) Object.assign(run.vars, { remark: input.remark.text, note: input.remark.note, remarks: String((Number(run.vars.remarks) || 0) + 1) });
      run.current = null;
      emit("flow.run.reopened", { entry: input.entry, note: input.note ?? "" });
      enter(input.entry);
      return done();
    }
    case "start": {
      if (curId) return fail(`run ${run.id} already started`);
      if (run.status === "queued") {
        run.status = "running";
        run.queuePos = undefined;
        run.queuedEvent = undefined;
      }
      run.startedAt = now;
      const first = p.entries.find((x) => !x.detour)!;
      Object.assign(run.vars, input.vars); // flow start --var: there before the first prompt renders
      if (input.event) {
        st(first.id).event = input.event;
        // the run knows what started it: scalar event data become vars, plus the event type
        for (const [k, v] of Object.entries(input.event.data)) {
          if (v !== null && v !== undefined && typeof v !== "object") run.vars[k] = String(v);
        }
        run.vars.trigger = input.event.type;
      }
      enter(first.id);
      return done();
    }
    case "report": {
      if (input.entry !== curId) return fail(`step ${input.entry} is not the current step (current: ${curId ?? "none"})`);
      const s = st(curId);
      if (input.iteration !== undefined && input.iteration !== run.iteration) {
        return fail(`step ${curId} of round ${input.iteration} is already over (the run is on round ${run.iteration}); reload to see where it is`);
      }
      if (input.attempt !== undefined && input.attempt !== s.attempts) {
        return fail(`step ${curId} attempt ${input.attempt} is already over (it is on attempt ${s.attempts}); reload to see where it is`);
      }
      if (input.by === "agent") {
        if (cur!.kind === "human") return fail(`${curId} is the human's step; a human closes it`);
        // its own failed step is still current only when the run stopped on it; the agent gets a
        // turn then only because the user talks to it, so its report carries the user's decision
        // waiting again for its event after it already had the step (a re-armed review wait): a turn
        // now is the user talking to it, as with failed; a fresh wait is a step it never had
        const waitingAgain = cur!.kind === "agent" && s.status === "waiting" && !s.queued && s.attempts > 0;
        if (cur!.kind === "agent" && s.status === "waiting" && !waitingAgain && cur!.waitFor) return fail(`step ${curId} waits for ${cur!.waitFor.on} and has not reached you yet`);
        if (s.status !== "active" && s.status !== "failed" && !waitingAgain) return fail(`step ${curId} is not active (${s.status})`);
        if (s.deliveredAt === undefined && !waitingAgain) return fail(`step ${curId} has not reached the agent yet`);
      } else if (!["active", "waiting", "failed"].includes(s.status)) {
        return fail(`step ${curId} is ${s.status}`);
      }
      if (input.outcome === "failed" && !input.note && input.by !== "system") return fail("a failure needs --note");
      resume();
      finish(curId, input.outcome, { note: input.note, evidence: input.evidence, by: input.by });
      return done();
    }
    case "wait": {
      if (input.entry !== curId) return fail(`step ${input.entry} is not the current step (current: ${curId ?? "none"})`);
      const s = st(curId);
      if (cur!.kind !== "agent") return fail(`flow wait is for an agent's step; ${curId} is a ${cur!.kind} step`);
      if (s.status !== "active") return fail(`step ${curId} is not active (${s.status})`);
      if (s.deliveredAt === undefined) return fail(`step ${curId} has not reached the agent yet`);
      if (!input.note) return fail("flow wait needs --note saying what you are waiting for");
      // declared mid-turn it parks on the turn end; declared after the turn (or from another
      // terminal) no turn end will follow, so it is parked already
      s.wait = { note: input.note, human: input.human, since: now, parked: !input.sessionActive, ...(input.say ? { say: input.say } : {}) };
      s.reminded = 0;
      s.remindAt = undefined;
      return done();
    }
    case "skip": {
      if (input.entry !== curId) return fail(`step ${input.entry} is not the current step (current: ${curId ?? "none"})`);
      if (!input.note) return fail("a skip needs a reason");
      const s = st(curId);
      if (s.status === "waiting") actions.push({ kind: "unwatch", entry: curId });
      s.status = "skipped";
      s.note = input.note;
      s.by = "human";
      if (cur!.kind === "agent" || cur!.kind === "inner") delete run.returned;
      resume();
      advance(curId);
      return done();
    }
    case "goto": {
      if (!byId(input.entry)) return fail(`no entry ${input.entry} in ${p.name}`);
      if (curId && st(curId)?.status === "waiting") actions.push({ kind: "unwatch", entry: curId });
      resume();
      jump(cur ? curId! : input.entry, input.entry);
      return done();
    }
    case "retry": {
      if (input.entry !== curId) return fail(`step ${input.entry} is not the current step (current: ${curId ?? "none"})`);
      if (st(curId).status === "waiting") actions.push({ kind: "unwatch", entry: curId });
      resume();
      enter(curId);
      return done();
    }
    case "delivered": {
      if (input.entry === curId && st(curId).status === "active") {
        const s = st(curId);
        s.deliveredAt = now;
        // an active seen after this line was queued means the turn already started
        if (!s.sawActive) s.startBy = now + START_TIMEOUT_MS;
      }
      return done();
    }
    case "typing": {
      // the turn a wait was declared in is over, also when agterm never reported it completed
      // (a review over the session: blocked, then idle), so the turn this line starts uses the wait up
      const s = cur?.role === input.role ? st(cur.id) : undefined;
      if (s?.wait) s.wait.parked = true;
      return done();
    }
    case "event": {
      if (!cur || !cur.waitFor || st(cur.id).status !== "waiting") return done();
      const ev = input.event;
      if (ev.type !== cur.waitFor.on || (ev.entry && ev.entry !== cur.id) || !matches(cur.waitFor.where, ev.data)) return done();
      st(cur.id).event = ev;
      st(cur.id).woke = { type: ev.type, data: ev.data };
      if (cur.kind === "agent" || cur.kind === "action") {
        actions.push({ kind: "unwatch", entry: cur.id });
        begin(cur.id);
      } else {
        finish(cur.id, ev.outcome === "failed" ? "failed" : "done", { note: `${ev.type}${ev.outcome ? ` ${ev.outcome}` : ""}`, by: "system" });
      }
      return done();
    }
    case "session": {
      const roles = Object.keys(run.roles).filter((r) => run.roles[r] === input.session);
      if (!roles.length) return done();
      const busy = cur && roles.includes(cur.role ?? "") && cur.kind !== "human" && st(cur.id).status === "active";
      if (input.status === "closed") {
        for (const r of roles) run.roles[r] = null;
        const s = busy ? st(cur!.id) : undefined;
        // respawn_lost: an agent gone within its step's first minutes, before it reported or waited,
        // is started again once — a session something else closed, not a step that went wrong
        if (s && p.respawnLost && !s.respawned && !s.wait && s.deliveredAt !== undefined && now - s.deliveredAt < LOST_EARLY_MS) {
          s.respawned = true;
          recover(cur!.role!);
          return done();
        }
        if (busy) halt(`role ${cur!.role} session closed`);
        return done();
      }
      if (!busy || cur!.kind !== "agent") return done();
      const s = st(cur!.id);
      if (!s.deliveredAt) return done();
      if (input.status === "active") {
        if (s.wait?.parked) s.wait = undefined; // the agent's next turn began: the wait is used up
        s.sawActive = true;
        delete run.returned;
        s.remindAt = undefined;
        s.startBy = undefined;
        if (run.startBlocked === cur!.id) resume(); // the prompt that held it was answered
      } else if (input.status === "completed") {
        // only completed ends a turn: idle is agterm clearing the status (the user pressed a key, a session started)
        if (s.wait) {
          s.wait.parked = true; // the turn the wait was declared in ended; repeats change nothing
          s.remindAt = undefined;
        } else if (s.sawActive) {
          s.remindAt = now + REMIND_AFTER_MS;
        }
      }
      return done();
    }
    case "compacted": {
      if (cur?.do === "compact" && st(cur.id).status === "active" && run.roles[cur.role!] === input.session) {
        finish(cur.id, "done", { by: "system" });
      }
      return done();
    }
    case "queued": {
      if (run.status !== "queued") return fail(`${run.id} is not queued`);
      run.queuePos = input.position;
      // only roles that already have a session hear it: a notice never spawns an agent
      for (const [role, session] of Object.entries(run.roles)) if (session) deliver(role, queueText(run.id, input.position, input.open, input.max));
      return done();
    }
    case "ping": {
      if (run.status !== "running") return fail(`${run.id} is ${run.status}`);
      const s = cur ? st(cur.id) : undefined;
      if (!cur || !s) return fail(`${run.id} is not waiting for anyone: it has no current step`);
      if (cur.kind === "delay") return fail(`${run.id} is not waiting for anyone: step ${cur.id} is a pause`);
      if (s.status !== "waiting" || !cur.waitFor || s.queued) return fail(`${run.id} is not waiting for anyone: step ${cur.id} is ${s.queued ? "queued for a hold" : s.status}`);
      // the step's own agent if it has one; a human step's wait is pinged by any agent of the run
      const own = cur.kind === "agent" && run.roles[cur.role!] ? cur.role! : undefined;
      const role = own ?? Object.keys(p.roles).find((r) => run.roles[r]);
      if (!role) return fail(`no agent of ${run.id} has a session to send the ping from`);
      deliver(role, pingText(run, cur.id, cur.waitFor.on, now - (s.startedAt ?? now)));
      return done();
    }
    case "child": {
      const s = st(input.entry);
      if (input.entry !== curId || cur!.kind !== "inner" || s.status !== "waiting") return fail(`${input.entry} is not waiting for a nested run`);
      if (s.child) return fail(`${input.entry} already has ${s.child}`);
      s.child = input.child;
      return done();
    }
    case "hold-free": {
      if (run.status !== "running" || !cur || !st(cur.id).queued) return fail(`${run.id} is not queued for a hold`);
      const s = st(cur.id);
      s.queued = undefined;
      s.startedAt = now;
      proceed(cur.id);
      return done();
    }
    case "tick": {
      if (run.status !== "running" || !cur) return done();
      const s = st(cur.id);
      if (s.status !== "active" && s.status !== "waiting") return done();
      if (s.queued || s.child) return done(); // its timeout starts once it has the hold; a nested run keeps its own time
      if (cur.kind === "delay" && s.status === "waiting" && s.startedAt !== undefined && now - s.startedAt >= cur.delayMs!) {
        finish(cur.id, "done", { note: `waited ${formatDuration(cur.delayMs!)}`, by: "system" });
        return done();
      }
      const timeout = cur.timeoutMs ?? (cur.do === "compact" ? COMPACT_TIMEOUT_MS : undefined);
      if (timeout !== undefined && s.startedAt !== undefined && now - s.startedAt >= timeout) {
        finish(cur.id, "failed", { note: `timed out after ${timeout / 1000}s`, by: "system" });
        return done();
      }
      if (cur.kind === "agent" && s.status === "active" && !s.wait && s.startBy !== undefined && now >= s.startBy) {
        s.startBy = undefined;
        halt(notStartedText(cur.id));
        run.startBlocked = cur.id;
        return done();
      }
      if (s.remindAt !== undefined && now >= s.remindAt) {
        s.remindAt = undefined;
        if (s.reminded >= MAX_REMINDERS) {
          halt(`${cur.id}: the agent ended its turn ${s.reminded + 1} times without flow done/failed`);
        } else {
          s.reminded++;
          s.sawActive = false;
          deliver(cur.role!, reminderText(cur.id), cur.id);
        }
      }
      return done();
    }
    case "bind": {
      if (!(input.role in run.roles)) return fail(`${p.name} has no role ${input.role}`);
      run.roles[input.role] = input.session;
      // a session for a sleeping role: it is awake again
      if (input.session && run.asleep?.[input.role]) {
        delete run.asleep[input.role];
        if (!Object.keys(run.asleep).length) delete run.asleep;
      }
      if (input.by === "human") recover(input.role);
      return done();
    }
    case "sleep": {
      // the session the daemon checked is still the role's: else something rebound it meanwhile
      if (run.roles[input.role] !== input.session) return fail(`${input.role} of ${run.id} is no longer in ${input.session}`);
      run.roles[input.role] = null;
      run.asleep = { ...run.asleep, [input.role]: input.asleep };
      return done();
    }
    case "respawn": {
      if (!(input.role in run.roles)) return fail(`${p.name} has no role ${input.role}`);
      run.roles[input.role] = null;
      recover(input.role);
      return done();
    }
  }
  return done();
}
