import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** What the fake agterm holds. `spaces[0]` is the container of the top-level sessions, which has no name. */
export interface FakeState {
  spaces: { name: string; sessions: any[] }[];
  /** the states a page goes through, one per look, the last one staying */
  page?: string[];
  /** what the router's session becomes right after it was hidden */
  afterSnooze?: object;
  /** commands that fail, as `session move` */
  fail?: string[];
  log?: string[][];
}

/** One agtermctl call: changes the state as agterm would and returns what it prints; throws what it refuses. */
function answer(s: FakeState, argv: string[]): string {
  (s.log ??= []).push(argv);
  const opt = (n: string) => { const i = argv.indexOf(n); return i < 0 ? undefined : argv[i + 1]; };
  const all = () => s.spaces.flatMap((w) => w.sessions);
  const say = (result: object) => JSON.stringify({ ok: true, result });
  const two = argv.slice(0, 2).join(" ");
  if (s.fail?.includes(two)) throw new Error("boom");
  if (two === "window list") return say({ windows: [{ id: "W0", name: "shut", open: false }, { id: "W1", name: "main", open: true }] });
  if (argv[0] === "tree") {
    for (const p of all().flatMap((x) => x.htmlOverlays ?? [])) p.state = p.states.length > 1 ? p.states.shift() : p.states[0];
    return say({ tree: { workspaces: s.spaces } });
  }
  if (two === "session new") { s.spaces[0].sessions.push({ id: "NEW", name: opt("--name") }); return say({ id: "NEW" }); }
  const it = all().find((x) => x.id === opt("--target"));
  if (!it) throw new Error(`no such session: ${opt("--target")}`);
  const take = () => { for (const w of s.spaces) w.sessions = w.sessions.filter((x) => x !== it); };
  if (two === "session move") {
    take();
    const top = s.spaces[0].sessions, before = opt("--before");
    top.splice(before ? top.findIndex((x) => x.id === before) : top.length, 0, it);
  } else if (two === "session rename") it.name = argv[2];
  else if (two === "session select") for (const x of all()) x.active = x === it;
  else if (two === "session close") take();
  else if (two === "session unsnooze") { delete it.snoozeEffectiveUntil; delete it.snoozeWake; }
  else if (two === "session status") it.status = argv[2];
  else if (two === "call session.snooze") {
    const a = JSON.parse(opt("--args")!);
    Object.assign(it, { snoozeEffectiveUntil: a.until, snoozeWake: a.wake, snoozeShowing: false }, s.afterSnooze);
  } else if (two === "session overlay") {
    if (argv[2] === "open") Object.assign(it, { paneOverlays: ["left"], htmlOverlays: [{ pane: "left", url: opt("--url"), states: [...(s.page ?? ["loaded"])], error: "refused" }] });
    if (argv[2] === "close") { delete it.paneOverlays; delete it.htmlOverlays; }
    if (argv[2] === "show") delete it.hiddenOverlays;
  } else throw new Error(`unknown ${two}`);
  return say({ id: it.id });
}

const looks = (s: () => FakeState) => ({
  all: () => s().log ?? [],
  /** the calls that changed something, without the window and the socket; `session new` without its options */
  acts: () => (s().log ?? []).filter((a) => a[0] !== "window" && a[0] !== "tree").map((a) => {
    const cut = a.findIndex((x) => x === "--window" || x === "--socket");
    return (a[1] === "new" ? a.slice(0, 2) : cut < 0 ? a : a.slice(0, cut)).join(" ");
  }),
  session: (id: string) => s().spaces.flatMap((w) => w.sessions).find((x) => x.id === id),
});

/** An agterm in this state, in this process. */
export function fakeSidebar(s: FakeState) {
  return { ctl: async (args: string[]) => answer(s, args), ...looks(() => s) };
}

/** The same as a program, its state in a file: for the CLI. */
export function sidebarProgram(s: FakeState) {
  const dir = mkdtempSync(join(tmpdir(), "flows-sidebar-")), bin = join(dir, "agtermctl"), path = join(dir, "state.json");
  writeFileSync(path, JSON.stringify(s));
  writeFileSync(bin, `#!/bin/sh\nFAKE_STATE='${path}' exec '${process.execPath}' '${fileURLToPath(import.meta.url)}' "$@"\n`);
  chmodSync(bin, 0o755);
  const read = (): FakeState => JSON.parse(readFileSync(path, "utf8"));
  return { bin, forget: () => writeFileSync(path, JSON.stringify({ ...read(), log: [] })), ...looks(read) };
}

if (import.meta.main && process.env.FAKE_STATE) {
  const s: FakeState = JSON.parse(readFileSync(process.env.FAKE_STATE, "utf8"));
  try { console.log(answer(s, process.argv.slice(2))); } catch (e) { console.error((e as Error).message); process.exitCode = 1; }
  writeFileSync(process.env.FAKE_STATE, JSON.stringify(s));
}
