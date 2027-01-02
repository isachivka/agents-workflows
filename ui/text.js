// Everything the UI says, in English and Russian, and the rules that turn a run's state into
// words. Pure — no DOM, no fetch — so node:test loads it directly (test/ui-text.test.ts).
// Author-written text (step summaries, prompts, notes, reasons) is shown as written.

export const LANGS = ["en", "ru"];

const EN = {
  "nav.now": "Now", "nav.done": "Done", "nav.processes": "Processes", "nav.settings": "Settings", "nav.label": "Sections", "lang.label": "Language",

  "sw.confirm": "Switch flows off?\n\nEvery running run pauses, agents in the middle of a step are stopped, nothing new starts. Switching it on lets them all go on.",
  "sw.bar": "Flows is off since {when}: nothing new starts, runs are paused, events wait.", "sw.turnOn": "Turn on",
  "run.pausedOff": "flows is off",
  "title.waiting": "({n}) Waiting for you · flows", "title.page": "{page} · flows", "loading": "Loading…",
  "st.queued": "Queued", "tag.queued": "In line", "run.queued": "{n} in line: {open} of {max} runs are working", "st.running": "Running", "st.paused": "Paused", "st.needs-human": "Waiting for you", "st.done": "Finished", "st.stopped": "Interrupted",
  "tag.yourStep": "Your step", "tag.stopped": "Stopped", "tag.agentAsks": "Agent asks", "tag.working": "Agent working",
  "tag.agentWaits": "Agent waits", "tag.waiting": "Waiting",
  "tag.nest": "Choose what runs inside", "nest.title": "It reached the place where another process runs on agent {role}. Choose it, or skip this step.",
  "nest.pick": "Process inside", "nest.start": "Start on agent {role}", "nest.skip": "Skip", "nest.skipNote": "no nested process",
  "stack.under": "under it", "stack.then": "then: {step}", "stack.onTop": "on top of", "stack.waits": "it waits for this one to end",
  "inner.runs": "Inside runs", "inner.agentOn": "Agent {role} works on it now. {run} does nothing and goes on by itself once it ends.",
  "inner.stop": "Stop {run}", "why.stopChild": "this step fails, then you decide", "inner.noSkip": "Skipping is possible once nothing runs inside.",
  "agent.busyWith": "busy with {run}", "after.title": "When it ends", "after.goesOn": "{run} goes on", "after.back": "Goes back up",
  "after.nothingBack": "nothing yet", "after.stop": "If you stop it", "after.stopText": "the step of {run} fails; you decide there",
  "run.label": "{process} · run {n}", "run.round": "round {n}", "run.started": "started {when}",
  "run.finished": "Finished", "run.stopped": "Interrupted by you", "run.stepFailed": "Step “{step}” did not work out",
  "run.stoppedForYou": "The run stopped and waits for you", "run.closesBy": "Closes by itself once {what} arrives",
  "run.lineHeld": "flows cannot write to {role} since {when}", "held.covered": "A window is open over its terminal, close it",
  "held.preview": "The caret is in a file preview: finish the comment there, if you began one, and press Esc", "run.asks": "{role} waits for an answer in its terminal since {when}", "tag.stuck": "Stands still",
  "held.draft": "Unsent text is in its input box, send or clear it", "held.unclear": "Its input box cannot be read, look into its terminal",
  "held.unreachable": "agterm does not answer or takes no text", "held.missing": "agterm does not have its terminal",
  "run.agentWaitsForYou": "{role} waits for you", "run.agentWaitNote": "waiting: {note}", "run.starting": "Starting",
  "You": "You", "someone": "Someone",
  "dur.lt1m": "less than a minute", "dur.m": "{m} min", "dur.h": "{h} h", "dur.hm": "{h} h {m} min", "dur.d": "{d} d", "ago": "{d} ago",
  "ev.gh.checks": "GitHub checks", "ev.gh.merged": "the PR merge", "ev.gh.review": "a PR review", "ev.gh.opened": "the PR opening",
  "ev.gh.ci": "GitHub CI", "ev.signal": "signal {name}", "wait.for": "Waiting for {what}", "wait.pause": "Pause {d}", "inner.wait": "Waits for a nested process", "inner.child": "Nested: {run}", "do.sh": "flows runs {cmd}", "wait.until": "Pause until {when}", "wait.hold": "Waits for {hold}: {run} has it", "wait.holdFree": "Waits for {hold}",
  "do.clear": "{role} starts fresh", "do.compact": "{role} compacts its context", "do.type": "flows types into {role}'s terminal",
  "do.plugin": "Action {name}",
  "evs.delivered": "{role} got the task", "evs.done": "{role} finished", "evs.doneNote": "{role} finished: “{note}”",
  "evs.failed": "{role} failed", "evs.failedNote": "{role} failed: “{note}”", "evs.set": "Run details updated",
  "evs.start": "The run started", "evs.round": "Round {n} finished", "evs.plugin": "{what}: {outcome}",
  "outcome.done": "ok", "outcome.failed": "failed",
 "now.lead.calm": "Everything is calm.",

  "now.start": "Start a process…", "now.waiting": "Waiting for you", "now.working": "Working",
  "filter.button": "Show processes", "filter.all": "all", "filter.some": "{n} hidden", "filter.showAll": "Show all",
  "filter.hidden.one": "One run hidden", "filter.hidden.other": "{n} runs hidden", "filter.hiddenWait": "{n} of them wait for you",
 "now.older": "Show older", "now.noneToday": "Nothing finished today", "now.interrupted": "Interrupted",
  "now.endedToday.one": "One finished today, at {at}", "now.endedToday.other": "{n} finished today, the last at {at}", "now.empty": "Nothing has run yet.",
  "now.waitedFor": "waiting {d}", "now.stepOf": "Step {i} of {n}",
 "act.terminal": "Agent terminal", "act.openTerminalOf": "Open {role}'s terminal",
  "agent.asleep": "asleep", "act.wake": "Wake", "why.wake": "Opens its conversation again in a new session; it also wakes by itself with its next step",
 "act.openSlack": "Slack", "act.openIssue": "Issue",
  "act.retry": "Try again", "act.skip": "Skip this step", "act.done": "Done", "act.markDone": "Mark the step finished",
  "act.goto": "Jump to step…", "act.go": "Apply", "act.rebind": "Hand to another terminal…", "act.respawn": "Restart the agent",
  "act.restore": "Restore session", "act.restoreOf": "Restore {role}", "why.restore": "Open the agent's Claude conversation again in a new agterm session",
  "why.restoreRun": "Open the agent's conversation again. The task goes back to work with it, until you press Done",
  "act.ping": "Ping", "act.pinged": "Agent asked to ping", "why.ping": "Ask the agent to nudge whoever this run is waiting on",
  "act.pause": "Pause", "act.resume": "Resume", "act.stop": "Stop", "act.start": "Start",
 "act.cancel": "Cancel",
  "why.retry": "The agent gets the task again. Right when the cause is already gone.",

  "why.respawn": "Opens a fresh terminal for the agent and gives it the task again.",
  "why.markDone": "The run moves on as if the agent had reported.", "why.restart": "The agent gets the task once more.",
  "skip.reason": "Why skip it?", "confirm.respawn": "Restart {role}? It gets a fresh terminal and the task again; what it was doing in the old one is lost.", "confirm.stop": "Stop {run}? Its agents are interrupted. Terminals flows opened for it close, unless another run uses them.",
  "yes.stop": "Yes, stop", "yes.restart": "Yes, restart", "yes.off": "Yes, switch off", "ask.no": "No",
 "run.details": "Run details", "run.agents": "Agents", "run.agentMore": "More",
  "run.happened": "What happened", "run.fullHistory": "Full history with technical details", "run.noDetails": "Nothing yet",
  "run.nothingYet": "Nothing yet", "run.now": "Now", "run.running": "running {d}", "run.attempt": "attempt {n}",
  "run.toldAgent": "What the agent was told", "run.stepIn": "Step in by hand", "run.startAgain": "Start the step again",
  "run.otherOptions": "Other options",
  "run.noSession": "no terminal yet — one opens on its next step", "run.onlyIfNeeded": "only when needed", "run.skipped": "skipped",
  "run.agentSilent": "The agent has not reported yet. It will when it is done, and the run calls you if something goes wrong.",

  "sess.active": "working", "sess.completed": "free", "sess.idle": "free", "sess.blocked": "asks for permission",
  "sess.closed": "closed", "sess.unknown": "unknown",
  "branch.back": "If it fails → back to “{step}”", "branch.goto": "If it fails → “{step}”",
  "branch.retry": "If it fails → it tries again", "branch.end": "If it fails → nothing to do, it ends here", "branch.after": "Then → “{step}”",
  "proc.all": "All processes", "proc.repeat": "Repeats in rounds", "proc.oneRun": "One run at a time",
  "proc.maxRuns.one": "Up to {n} run at once", "proc.maxRuns.other": "Up to {n} runs at once",
  "proc.maxWorking.one": "Up to {n} run working at once (waiting ones do not count)", "proc.maxWorking.other": "Up to {n} runs working at once (waiting ones do not count)",
  "proc.manual": "Started by hand", "proc.trigger": "Starts by itself on {what}", "proc.cron": "Starts on schedule {cron}",
  "proc.cwd": "Works in {cwd}", "proc.openRuns": "Running now", "proc.who": "Who takes part", "proc.agent": "agent",
  "proc.youDo": "does the human steps", "proc.again": "Then it starts again with a new round.",
  "proc.usedIn": "Also used in: {list}.", "proc.usedNowhere": "Used only here.",
  "proc.steps.one": "{n} step", "proc.steps.other": "{n} steps",
  "proc.invalid": "This process has errors and cannot start:", "proc.triggerErrors": "Its automatic starts do not work:", "proc.told": "What the agent is told",
  "proc.toldHuman": "What is asked of you", "proc.missing": "There is no process {name}.",
 "procs.empty": "No processes yet.",
  "start.title": "Start {name}", "start.newTerminal": "Open a new terminal (recommended)", "start.who": "Terminal for {role}",
  "set.title": "Settings", "set.language": "Language",
  "set.plugins": "Plugins", "set.coreEvents": "Built-in events", "set.adhoc": "Your own events: signal.* (sent with flow signal).",
  "set.plugin": "plugin", "set.events": "events", "set.actions": "actions", "set.watching": "watching",
 "set.trigger": "trigger", "set.service": "Service", "set.restart": "Restart flows",
  "set.restartConfirm": "Restart flows? Runs carry on after the restart.",
  "tech.when": "when", "tech.type": "type", "tech.step": "step", "tech.outcome": "outcome", "tech.data": "data",
  "badge.startsOn": "First waits for {what}", "badge.closesOn": "Closes itself on {what}", "badge.holds": "Holds {hold}",
  "badge.timeout": "At most {d}", "badge.tries.one": "Up to {n} try", "badge.tries.other": "Up to {n} tries",
  "agent.claude": "Claude agent", "agent.codex": "Codex agent", "agent.generic": "a program",
  "role.beside": "in the right half beside {role}", "role.cwd": "works in {cwd}",
  "fact.who": "Who", "fact.does": "Does", "fact.runs": "Runs", "fact.where": "Where", "fact.args": "With",
  "fact.startsOn": "Starts on", "fact.closesOn": "Closes itself on", "fact.cond": "Conditions", "fact.holds": "Holds",
  "fact.holdsV": "{hold} — while it runs, other runs wait their turn here", "fact.timeout": "At most", "fact.skills": "Skills",
  "fact.tries": "Tries", "fact.ifFails": "If it fails", "fact.asksYou": "asks you what to do",
  "fact.flows": "flows itself, no agent", "fact.procFolder": "the process folder", "fact.nested": "a nested process",
  "does.inner": "Here agent {role} runs another whole process, and this one waits until it ends. Which one is chosen when the run starts (flow start --inner) or here, when the run gets to it.",
  "does.pause": "nothing: waits {d}, then goes on by itself", "does.wait": "waits for {what}; how it ends closes the step",
  "does.type": "types into {role}: {text}", "does.typeNothing": "starts {role} and types nothing: it waits to be spoken to",
 "read.panel": "Step", "read.of": "Step {n} of {total}", "read.how": "How it works",
  "read.where": "Where it lives", "read.stepFile": "The step's text", "read.procFile": "The process, step {n}",
  "read.translate": "Translate", "read.translating": "Translating… usually about 10 seconds", "read.translation": "Translation",
  "read.original": "Original", "read.textLang": "Language of the text", "read.machine": "Machine translation. Commands and placeholders are kept as the agent sees them.",
  "card.goal": "Goal",
  "card.now": "Now",
  "card.done": "Done",
  "said.reason": "Why it stopped",
  "said.role": "{role} writes",
  "said.agent": "The agent writes",
  "kind.review": "Review",
  "kind.question": "Question",
  "ask.bare": "The agent waits for you: “{note}”",
  "link.pr": "PR",
  "act.openTerminal": "Open the terminal",
  "why.openTerminal": "{role}'s session in the terminal",
  "act.openPrShort": "Open the PR",
  "why.openPr": "On GitHub",
  "act.openReview": "Open the review",
  "why.openReview": "In agterm, over the agent's session",
  "act.openPage": "Open the page",
  "why.openPage": "The question and the answers to pick from are there",
  "why.done": "The run goes on to the next step",
  "why.stop": "Its agents are interrupted, and the terminals opened for it close",
  "why.pause": "The agent stops after this turn",
  "why.resume": "The run goes on from here",
  "write.label": "Write to the agent",
  "write.send": "Send",
  "write.sent": "Sent. The agent gets it when its turn ends.",
  "done.list": "Done", "done.yesterday": "yesterday", "done.more": "Show {n} more", "done.accepted": "Accepted", "done.report": "What was done", "done.noReport": "The agent left no report",
  "shipped.title": "What was done", "shipped.every": "All projects", "shipped.projects": "Projects", "shipped.none": "No project", "shipped.noProjects": "No projects yet",
  "shipped.done": "done in this period", "shipped.nothing": "Nothing was finished in this period.", "shipped.all": "done in all", "shipped.waiting": "wait for you to accept", "shipped.back": "sent back with a remark",
  "shipped.usual": "usually from request to done", "shipped.usualNote": "your part of the wait included", "shipped.by.day": "By day", "shipped.by.week": "By week", "shipped.by.month": "By month", "shipped.byProject": "By project", "shipped.list": "Tasks",
  "period.today": "Today", "period.last": "Last {n} days", "period.all": "All time", "period.dates": "Your own dates", "period.from": "From", "period.to": "To", "period.apply": "Apply",
  "period.earlier": "Earlier", "period.later": "Later", "period.wider": "Zoom out",
  "shipped.tasks.one": "{n} task", "shipped.tasks.other": "{n} tasks", "shipped.ofWeek": "{n} in 7 days",
  "shipped.today": "today at {at}", "shipped.yesterday": "yesterday at {at}", "shipped.dayToday": "Today", "shipped.dayYesterday": "Yesterday",
  "shipped.empty": "What was done will be here", "shipped.emptyText": "When the first task is finished, its project appears at the left, and here its numbers and its changelog.",
  "done.accept": "Accept", "done.unaccept": "Take the mark off", "done.remark": "What is still to do? With this text the task goes back to work", "done.back": "Send back to work",
  "back.sending": "Sending it back to work", "back.again": "The task is back at work", "back.wakes": "The agent is waking up", "back.words": "Your words", "back.dismiss": "Dismiss",
  "back.unknown": "The connection to flows is lost. Whether the task went back to work will show once it returns: the page keeps checking. Your text is below.",
  "back.cut": "No answer: the connection to flows was lost. The text is still here.",
  "back.lost": "Not sent: the task has moved on since, it went back to work or ended again. Your text is below, copy it if you need it.",
  "done.moved": "Not done: the task has moved on since, it went back to work or ended again. Look at it and try again. The text is still here.",
  "done.off": "Not sent: flows is off. Turn it on and send again. The text is still here.",
  "drop.folder": "{name}: a folder cannot be dropped here, only files", "drop.tooBig": "{name}: a file can be at most 16 MB", "drop.busy": "Uploading…", "drop.attach": "Attach files",
  "drop.shut": "No file picker opened. In agterm-remote it works from version 0.23.0: update the app",
  "now.runs": "Runs",
  "auto.name": "Autopilot", "auto.why": "The task asks you nothing: the plan is not brought for approval, and the agent decides the rest itself",
  "inbox.row": "Write", "inbox.title": "What needs doing?", "inbox.hint": "A new task, a remark on one, or a question. The router works out where it goes.",
  "inbox.sent": "What you sent", "inbox.new": "The router is working out where it goes", "inbox.started": "New task:", "inbox.passed": "Sent to:",
  "inbox.offered": "This looks like it is for:", "inbox.sendThere": "Send it there", "inbox.stuck": "The router has stopped.", "inbox.look": "See why",
  "side.title": "Run details", "side.width": "Width of the panel", "act.terminalOf": "{role}'s terminal", "side.show": "Show details", "side.hide": "Hide details",
  "list.width": "Width of the list", "list.widthHint": "Drag to resize, double-click for the usual width",
  "now.all": "All runs",
  "now.nothingNeeded": "Nothing is needed from you",
  "now.ended.done": "The run finished.",
  "now.ended.stopped": "The run was interrupted.",
  "now.stepsOver": "All steps are behind",
  "now.wholeRun": "The whole run",
  "theme.label": "Theme",
  "theme.light": "Day",
  "theme.dark": "Night",
  "theme.toLight": "Day theme",
  "theme.toDark": "Night theme",
  "theme.auto": "As the system",
  "theme.system": "Follows the system until you pick day or night",
  "run.waitsYou": "Waits for you, {d}",
  "proc.when": "When it starts",
  "proc.stepsTitle": "Steps",
  "proc.file": "Where the file is",
  "proc.fileHint": "A process is changed in its file; here you can read it and start it.",
  "set.works": "Works",
  "set.lastErrorAt": "Last error {when}: {error}",
  "set.tech": "Technical details",
  "set.processes": "Processes",
  "set.isOn": "On. Switched off, the agents pause",
  "set.isOff": "Off: nothing starts, the runs are paused",
  "set.turnOff": "Switch off",
  "set.flowdWorks": "Works",
  "set.view": "View",
  "set.cards": "Run cards",
  "set.cardsOn": "On. The runs' conversations go to Claude Haiku, which writes the goal and where the work stands",
  "set.cardsOff": "Off. Switched on, the runs' conversations go to Claude Haiku, which writes the goal and where the work stands",
  "act.close": "Close", "act.copy": "Copy", "act.copied": "Copied",
};

const RU = {
  "nav.now": "Сейчас", "nav.done": "Готово", "nav.processes": "Процессы", "nav.settings": "Настройки", "nav.label": "Разделы", "lang.label": "Язык",

  "sw.confirm": "Выключить flows?\n\nВсе работающие прогоны встанут на паузу, агенты посреди шага будут остановлены, новое не запустится. Включишь — всё продолжится.",
  "sw.bar": "Flows выключен с {when}: новое не запускается, прогоны на паузе, события ждут.", "sw.turnOn": "Включить",
  "run.pausedOff": "flows выключен",
  "title.waiting": "({n}) Ждут тебя · flows", "title.page": "{page} · flows", "loading": "Загрузка…",
  "st.queued": "В очереди", "tag.queued": "В очереди", "run.queued": "В очереди №{n}: работают {open} из {max}", "st.running": "Работает", "st.paused": "На паузе", "st.needs-human": "Ждёт тебя", "st.done": "Готово", "st.stopped": "Прерван",
  "tag.yourStep": "Твой шаг", "tag.stopped": "Остановился", "tag.agentAsks": "Агент просит", "tag.working": "Агент работает",
  "tag.agentWaits": "Агент ждёт", "tag.waiting": "Ждёт",
  "tag.nest": "Выбери, что делать внутри", "nest.title": "Дошёл до места, где на агенте {role} работает другой процесс. Выбери его или пропусти шаг.",
  "nest.pick": "Процесс внутри", "nest.start": "Запустить на агенте {role}", "nest.skip": "Пропустить", "nest.skipNote": "без вложенного процесса",
  "stack.under": "под ним", "stack.then": "потом: {step}", "stack.onTop": "лежит поверх", "stack.waits": "он ждёт, пока этот закончится",
  "inner.runs": "Внутри работает", "inner.agentOn": "Агент {role} сейчас на нём. {run} ничего не делает и пойдёт дальше сам, когда тот закончится.",
  "inner.stop": "Остановить {run}", "why.stopChild": "этот шаг не получится — дальше решаешь ты", "inner.noSkip": "Пропустить шаг можно, только когда внутри ничего не идёт.",
  "agent.busyWith": "занят {run}", "after.title": "Когда закончится", "after.goesOn": "{run} продолжит", "after.back": "Наверх вернётся",
  "after.nothingBack": "пока ничего", "after.stop": "Если остановить", "after.stopText": "шаг {run} не получится, решать будешь там",
  "run.label": "{process} · запуск {n}", "run.round": "круг {n}", "run.started": "начат {when}",
  "run.finished": "Готово", "run.stopped": "Прерван тобой", "run.stepFailed": "Шаг «{step}» не получился",
  "run.stoppedForYou": "Процесс остановился и ждёт тебя", "run.closesBy": "Закроется сам, когда дождёмся: {what}",
  "run.lineHeld": "flows не может написать агенту {role} с {when}", "held.covered": "Поверх его терминала открыто окно, закрой его",
  "held.preview": "Курсор стоит в просмотре файла: закончи там комментарий, если начал, и нажми Esc", "run.asks": "{role} ждёт ответа в своём терминале с {when}", "tag.stuck": "Не идёт",
  "held.draft": "В поле ввода остался неотправленный текст, отправь его или сотри", "held.unclear": "Не получается прочитать поле ввода, загляни в терминал агента",
  "held.unreachable": "agterm не отвечает или не принимает текст", "held.missing": "В agterm нет его терминала",
  "run.agentWaitsForYou": "{role} ждёт тебя", "run.agentWaitNote": "ждёт: {note}", "run.starting": "Запускается",
  "You": "Ты", "someone": "Кто-то",
  "dur.lt1m": "меньше минуты", "dur.m": "{m} мин", "dur.h": "{h} ч", "dur.hm": "{h} ч {m} мин", "dur.d": "{d} дн", "ago": "{d} назад",
  "ev.gh.checks": "проверки GitHub", "ev.gh.merged": "мёрдж PR", "ev.gh.review": "ревью PR", "ev.gh.opened": "открытие PR",
  "ev.gh.ci": "CI на GitHub", "ev.signal": "сигнал {name}", "wait.for": "Ждём: {what}", "wait.pause": "Пауза {d}", "inner.wait": "Ждёт вложенный процесс", "inner.child": "Вложенный: {run}", "do.sh": "flows выполняет {cmd}", "wait.until": "Пауза до {when}", "wait.hold": "Ждёт {hold}: сейчас занят {run}", "wait.holdFree": "Ждёт {hold}",
  "do.clear": "{role} начинает с чистого листа", "do.compact": "{role} сжимает контекст", "do.type": "flows печатает в терминал {role}",
  "do.plugin": "Действие {name}",
  "evs.delivered": "{role} получил задание", "evs.done": "{role} закончил", "evs.doneNote": "{role} закончил: «{note}»",
  "evs.failed": "{role} не справился", "evs.failedNote": "{role} не справился: «{note}»", "evs.set": "Данные запуска обновились",
  "evs.start": "Запуск начался", "evs.round": "Круг {n} закончился", "evs.plugin": "{what}: {outcome}",
  "outcome.done": "успешно", "outcome.failed": "не прошло",
 "now.lead.calm": "Всё спокойно.",

  "now.start": "Запустить процесс…", "now.waiting": "Ждут тебя", "now.working": "Работают",
  "filter.button": "Показывать процессы", "filter.all": "все", "filter.some": "скрыто {n}", "filter.showAll": "Показать все",
  "filter.hidden.one": "Скрыт {n} запуск", "filter.hidden.few": "Скрыто {n} запуска", "filter.hidden.many": "Скрыто {n} запусков", "filter.hidden.other": "Скрыто {n} запуска",
  "filter.hiddenWait": "из них {n} ждут тебя",
 "now.older": "Показать раньше", "now.noneToday": "Сегодня ещё ничего не закончилось", "now.interrupted": "Прервано",
  "now.endedToday.one": "Сегодня закончился {n}, последний в {at}", "now.endedToday.few": "Сегодня закончились {n}, последний в {at}", "now.endedToday.many": "Сегодня закончилось {n}, последний в {at}", "now.endedToday.other": "Сегодня закончились {n}, последний в {at}",
  "now.empty": "Пока ничего не запускалось.", "now.waitedFor": "ждёт {d}", "now.stepOf": "Шаг {i} из {n}",
 "act.terminal": "Терминал агента", "act.openTerminalOf": "Открыть терминал {role}",
  "agent.asleep": "спит", "act.wake": "Разбудить", "why.wake": "Откроет его разговор в новой сессии; со следующим шагом он проснётся и сам",
 "act.openSlack": "Slack", "act.openIssue": "Задача",
  "act.retry": "Попробовать снова", "act.skip": "Пропустить шаг", "act.done": "Готово", "act.markDone": "Считать шаг сделанным",
  "act.goto": "Перейти к шагу…", "act.go": "Применить", "act.rebind": "Поручить другому терминалу…", "act.respawn": "Перезапустить агента",
  "act.restore": "Восстановить сессию", "act.restoreOf": "Восстановить {role}", "why.restore": "Открыть разговор агента с Claude заново в новой сессии agterm",
  "why.restoreRun": "Открыть разговор агента заново. Вместе с ним в работу вернётся и задача, пока ты не нажмёшь «Готово»",
  "act.ping": "Пингануть", "act.pinged": "Агент пингует", "why.ping": "Попросить агента пингануть того, на ком висит задача",
  "act.pause": "Пауза", "act.resume": "Продолжить", "act.stop": "Остановить",
  "act.start": "Запустить", "act.cancel": "Отмена",
  "why.retry": "Агент получит задание заново. Подходит, если причину уже убрали.",

  "why.respawn": "Откроет агенту новый терминал и даст задание заново.",
  "why.markDone": "Процесс пойдёт дальше, как будто агент отчитался.", "why.restart": "Агент получит задание ещё раз.",
  "skip.reason": "Почему пропускаешь?", "confirm.respawn": "Перезапустить {role}? Агент получит новый терминал и задание заново; то, что он делал в старом, пропадёт.", "confirm.stop": "Остановить {run}? Агенты прервутся. Терминалы, которые flows открыл для этого запуска, закроются, если они не нужны другому запуску.",
  "yes.stop": "Да, остановить", "yes.restart": "Да, перезапустить", "yes.off": "Да, выключить", "ask.no": "Нет",
 "run.details": "Данные запуска", "run.agents": "Агенты", "run.agentMore": "Ещё",
  "run.happened": "Что происходило", "run.fullHistory": "Вся история с техническими подробностями", "run.noDetails": "Пока пусто",
  "run.nothingYet": "Пока ничего", "run.now": "Сейчас", "run.running": "идёт {d}", "run.attempt": "попытка {n}",
  "run.toldAgent": "Что поручено агенту", "run.stepIn": "Вмешаться вручную", "run.startAgain": "Начать шаг заново",
  "run.otherOptions": "Другие варианты",
  "run.noSession": "терминала пока нет — он откроется на следующем шаге", "run.onlyIfNeeded": "только если нужно", "run.skipped": "пропущен",
  "run.agentSilent": "Агент ещё не отчитывался. Он сообщит, когда закончит, а если что-то пойдёт не так — процесс позовёт тебя.",

  "sess.active": "работает", "sess.completed": "свободен", "sess.idle": "свободен", "sess.blocked": "ждёт разрешения",
  "sess.closed": "закрыт", "sess.unknown": "неизвестно",
  "branch.back": "Не получилось → обратно к «{step}»", "branch.goto": "Не получилось → «{step}»",
  "branch.retry": "Не получилось → пробует снова", "branch.end": "Не получилось → делать нечего, на этом всё", "branch.after": "Потом → «{step}»",
  "proc.all": "Все процессы", "proc.repeat": "Повторяется по кругу", "proc.oneRun": "Один запуск за раз",
  "proc.maxRuns.one": "До {n} запуска одновременно", "proc.maxRuns.few": "До {n} запусков одновременно",
  "proc.maxRuns.many": "До {n} запусков одновременно", "proc.maxRuns.other": "До {n} запуска одновременно",
  "proc.maxWorking.one": "В работе до {n} запуска (ждущие не в счёт)", "proc.maxWorking.few": "В работе до {n} запусков (ждущие не в счёт)",
  "proc.maxWorking.many": "В работе до {n} запусков (ждущие не в счёт)", "proc.maxWorking.other": "В работе до {n} запуска (ждущие не в счёт)",
  "proc.manual": "Запускаешь ты вручную", "proc.trigger": "Запускается сам: {what}", "proc.cron": "Запускается по расписанию {cron}",
  "proc.cwd": "Работает в {cwd}", "proc.openRuns": "Сейчас идут", "proc.who": "Кто участвует", "proc.agent": "агент",
  "proc.youDo": "делаешь шаги человека", "proc.again": "Потом всё начинается заново — новый круг.",
  "proc.usedIn": "Ещё используется в: {list}.", "proc.usedNowhere": "Больше нигде не используется.",
  "proc.steps.one": "{n} шаг", "proc.steps.few": "{n} шага", "proc.steps.many": "{n} шагов", "proc.steps.other": "{n} шага",
 "proc.invalid": "В процессе ошибки, запустить его нельзя:", "proc.triggerErrors": "Автозапуск не работает:", "proc.told": "Что поручено агенту",
  "proc.toldHuman": "Что нужно от тебя", "proc.missing": "Процесса {name} нет.",
 "procs.empty": "Процессов пока нет.",
  "start.title": "Запустить {name}", "start.newTerminal": "Открыть новый терминал (рекомендуется)", "start.who": "Терминал для {role}",
  "set.title": "Настройки", "set.language": "Язык",
  "set.plugins": "Плагины", "set.coreEvents": "Встроенные события", "set.adhoc": "Свои события: signal.* (отправляются через flow signal).",
  "set.plugin": "плагин", "set.events": "события", "set.actions": "действия", "set.watching": "следит за",
 "set.trigger": "запуск", "set.service": "Сервис", "set.restart": "Перезапустить flows",
  "set.restartConfirm": "Перезапустить flows? Запуски продолжатся после перезапуска.",
  "tech.when": "когда", "tech.type": "тип", "tech.step": "шаг", "tech.outcome": "итог", "tech.data": "данные",
  "badge.startsOn": "Сначала ждёт: {what}", "badge.closesOn": "Закроется сам: {what}", "badge.holds": "Занимает {hold}",
  "badge.timeout": "Не дольше {d}", "badge.tries.one": "До {n} попытки", "badge.tries.few": "До {n} попыток",
  "badge.tries.many": "До {n} попыток", "badge.tries.other": "До {n} попытки",
  "agent.claude": "агент Claude", "agent.codex": "агент Codex", "agent.generic": "программа",
  "role.beside": "в правой половине рядом с {role}", "role.cwd": "работает в {cwd}",
  "fact.who": "Кто делает", "fact.does": "Что делает", "fact.runs": "Выполняет", "fact.where": "Где", "fact.args": "С параметрами",
  "fact.startsOn": "Сначала ждёт", "fact.closesOn": "Закроется сам по событию", "fact.cond": "Условия", "fact.holds": "Занимает",
  "fact.holdsV": "{hold} — пока шаг идёт, другие запуски ждут здесь своей очереди", "fact.timeout": "Не дольше", "fact.skills": "Навыки",
  "fact.tries": "Попытки", "fact.ifFails": "Если не получилось", "fact.asksYou": "спросит тебя, что делать",
  "fact.flows": "flows сам, без агента", "fact.procFolder": "папка процесса", "fact.nested": "вложенный процесс",
  "does.inner": "Здесь агент {role} целиком проходит другой процесс, а этот ждёт, пока тот закончится. Какой — выбирают при запуске (flow start --inner) или здесь же, когда запуск дойдёт до этого места.",
  "does.pause": "ничего: ждёт {d} и идёт дальше сам", "does.wait": "ждёт: {what}; чем это кончится, тем и закроется шаг",
  "does.type": "печатает в {role}: {text}", "does.typeNothing": "запускает {role} и ничего не печатает: он ждёт, пока к нему обратятся",
 "read.panel": "Шаг", "read.of": "Шаг {n} из {total}", "read.how": "Как устроен",
  "read.where": "Где лежит", "read.stepFile": "Текст шага", "read.procFile": "Процесс, шаг {n}",
  "read.translate": "Перевести на русский", "read.translating": "Перевожу… обычно около 10 секунд", "read.translation": "Перевод",
  "read.original": "Оригинал", "read.textLang": "Язык текста", "read.machine": "Машинный перевод. Команды и подстановки оставлены как в оригинале — их видит агент.",
  "card.goal": "Цель",
  "card.now": "Сейчас",
  "card.done": "Сделано",
  "said.reason": "Причина остановки",
  "said.role": "{role} пишет",
  "said.agent": "Агент пишет",
  "kind.review": "Ревью",
  "kind.question": "Вопрос",
  "ask.bare": "Агент ждёт тебя: «{note}»",
  "link.pr": "PR",
  "act.openTerminal": "Открыть терминал",
  "why.openTerminal": "Сессия {role} в терминале",
  "act.openPrShort": "Открыть PR",
  "why.openPr": "На GitHub",
  "act.openReview": "Открыть ревью",
  "why.openReview": "В agterm, поверх сессии агента",
  "act.openPage": "Открыть страницу",
  "why.openPage": "Там вопрос и варианты ответа",
  "why.done": "Процесс пойдёт к следующему шагу",
  "why.stop": "Агенты прервутся, открытые для них терминалы закроются",
  "why.pause": "Агент остановится после этого хода",
  "why.resume": "Процесс пойдёт дальше с этого места",
  "write.label": "Написать агенту",
  "write.send": "Отправить",
  "write.sent": "Отправлено. Агент получит, когда закончит ход.",
  "done.list": "Готово", "done.yesterday": "вчера", "done.more": "Показать ещё {n}", "done.accepted": "Принято", "done.report": "Что сделано", "done.noReport": "Агент не оставил отчёта",
  "shipped.title": "Что сделано", "shipped.every": "Все проекты", "shipped.projects": "Проекты", "shipped.none": "Без проекта", "shipped.noProjects": "Проектов пока нет",
  "shipped.done": "сделано за период", "shipped.nothing": "За этот период ничего не закончено.", "shipped.all": "сделано всего", "shipped.waiting": "ждут приёмки", "shipped.back": "возвращал с замечанием",
  "shipped.usual": "обычно от просьбы до готово", "shipped.usualNote": "вместе с ожиданием тебя", "shipped.by.day": "По дням", "shipped.by.week": "По неделям", "shipped.by.month": "По месяцам", "shipped.byProject": "По проектам", "shipped.list": "Задачи",
  "period.today": "Сегодня", "period.last": "Последние {n} дней", "period.all": "Всё время", "period.dates": "Свои даты", "period.from": "С", "period.to": "По", "period.apply": "Применить",
  "period.earlier": "Раньше", "period.later": "Позже", "period.wider": "Отдалить",
  "shipped.tasks.one": "{n} задача", "shipped.tasks.few": "{n} задачи", "shipped.tasks.many": "{n} задач", "shipped.tasks.other": "{n} задачи", "shipped.ofWeek": "{n} за 7 дней",
  "shipped.today": "сегодня в {at}", "shipped.yesterday": "вчера в {at}", "shipped.dayToday": "Сегодня", "shipped.dayYesterday": "Вчера",
  "shipped.empty": "Здесь будет то, что сделано", "shipped.emptyText": "Когда закончится первая задача, слева появится её проект, а здесь статистика и ченжлог.",
  "done.accept": "Принять", "done.unaccept": "Снять отметку", "done.remark": "Что доделать? С этим текстом задача вернётся в работу", "done.back": "Вернуть в работу",
  "back.sending": "Возвращаю в работу", "back.again": "Задача снова в работе", "back.wakes": "Агент просыпается", "back.words": "Твои слова", "back.dismiss": "Убрать",
  "back.unknown": "Связь с flows оборвалась. Вернулась ли задача в работу, станет видно, когда связь появится: страница проверяет сама. Твой текст ниже.",
  "back.cut": "Ответа нет: связь с flows оборвалась. Текст остался в поле.",
  "back.lost": "Не отправлено: задача с тех пор вернулась в работу или закончилась ещё раз. Твой текст ниже, скопируй его, если нужен.",
  "done.moved": "Не вышло: задача с тех пор вернулась в работу или закончилась ещё раз. Посмотри на неё и попробуй снова. Текст остался в поле.",
  "done.off": "Не отправлено: flows выключен. Включи его и отправь ещё раз. Текст остался в поле.",
  "drop.folder": "{name}: папку сюда бросить нельзя, только файлы", "drop.tooBig": "{name}: файл может быть не больше 16 МБ", "drop.busy": "Загружается…", "drop.attach": "Прикрепить файлы",
  "drop.shut": "Выбор файлов не открылся. В agterm-remote он работает с версии 0.23.0: обнови приложение",
  "now.runs": "Запуски",
  "auto.name": "Автопилот", "auto.why": "Задача ничего у тебя не спросит: план не придёт на одобрение, остальное агент решит сам",
  "inbox.row": "Написать", "inbox.title": "Что нужно сделать?", "inbox.hint": "Новая задача, замечание к старой или вопрос. Куда отправить, решит роутер.",
  "inbox.sent": "Что ты отправил", "inbox.new": "Роутер решает, куда отправить", "inbox.started": "Новая задача:", "inbox.passed": "Передано в:",
  "inbox.offered": "Похоже, это сюда:", "inbox.sendThere": "Отправить туда", "inbox.stuck": "Роутер остановился.", "inbox.look": "Посмотреть почему",
  "side.title": "Подробности запуска", "side.width": "Ширина панели", "act.terminalOf": "Терминал {role}", "side.show": "Показать подробности", "side.hide": "Скрыть подробности",
  "list.width": "Ширина списка", "list.widthHint": "Потяни, чтобы изменить ширину. Двойной клик вернёт обычную",
  "now.all": "Все запуски",
  "now.nothingNeeded": "От тебя ничего не нужно",
  "now.ended.done": "Запуск закончился.",
  "now.ended.stopped": "Запуск прерван.",
  "now.stepsOver": "Все шаги позади",
  "now.wholeRun": "Весь ход",
  "theme.label": "Тема",
  "theme.light": "День",
  "theme.dark": "Ночь",
  "theme.toLight": "Дневная тема",
  "theme.toDark": "Ночная тема",
  "theme.auto": "Как в системе",
  "theme.system": "Как в системе, пока не выберешь день или ночь",
  "run.waitsYou": "Ждёт тебя, {d}",
  "proc.when": "Когда запускается",
  "proc.stepsTitle": "Шаги",
  "proc.file": "Где лежит файл",
  "proc.fileHint": "Процесс меняется в файле, а здесь его можно посмотреть и запустить.",
  "set.works": "Работает",
  "set.lastErrorAt": "Последняя ошибка {when}: {error}",
  "set.tech": "Технические подробности",
  "set.processes": "Процессы",
  "set.isOn": "Включены. Если выключить, агенты встанут на паузу",
  "set.isOff": "Выключены: новое не запускается, запуски на паузе",
  "set.turnOff": "Выключить",
  "set.flowdWorks": "Работает",
  "set.view": "Вид",
  "set.cards": "Карточки запусков",
  "set.cardsOn": "Включены. Разговоры запусков уходят в Claude Haiku, он пишет цель и где сейчас работа",
  "set.cardsOff": "Выключены. Если включить, разговоры запусков уйдут в Claude Haiku, он напишет цель и где сейчас работа",
  "act.close": "Закрыть", "act.copy": "Скопировать", "act.copied": "Скопировано",
};

export const DICT = { en: EN, ru: RU };

let lang = "en";
export function setLang(l) { lang = LANGS.includes(l) ? l : "en"; }
export function getLang() { return lang; }
/** `ru*` browsers get Russian, everyone else English. */
export function defaultLang(navLang) { return /^ru\b/i.test(navLang || "") ? "ru" : "en"; }

export function t(key, params = {}) {
  const s = DICT[lang][key] ?? DICT.en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (m, k) => (params[k] === undefined || params[k] === null ? m : String(params[k])));
}

/** A counted phrase: `key.one`, `key.few`, … chosen by the language's plural rules. */
export function tn(key, n, params = {}) {
  const form = new Intl.PluralRules(lang).select(n);
  return t(DICT[lang][`${key}.${form}`] !== undefined ? `${key}.${form}` : `${key}.other`, { n, ...params });
}

export function duration(ms) {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return t("dur.lt1m");
  if (min < 60) return t("dur.m", { m: min });
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? t("dur.hm", { h, m: min % 60 }) : t("dur.h", { h });
  return t("dur.d", { d: Math.floor(h / 24) });
}
export const ago = (ts, now) => t("ago", { d: duration(now - ts) });
export const clock = (ts) => new Date(ts).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" });
/** Time of day for today, date and time before that. */
export function moment(ts, now) {
  return new Date(ts).toDateString() === new Date(now).toDateString()
    ? clock(ts)
    : new Date(ts).toLocaleString(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** `pr-loop#4` → "pr-loop · run 4" */
export function runLabel(id) {
  const i = id.lastIndexOf("#");
  return i < 0 ? id : t("run.label", { process: id.slice(0, i), n: id.slice(i + 1) });
}

const KNOWN_EVENTS = ["gh.checks", "gh.merged", "gh.review", "gh.opened", "gh.ci"];
export function eventPhrase(type) {
  if (KNOWN_EVENTS.includes(type)) return t(`ev.${type}`);
  if (type.startsWith("signal.")) return t("ev.signal", { name: type.slice(7) });
  return type;
}

const roleName = (role) => (role === "human" ? t("You") : role);

export function entryPhrase(e) {
  if (e.kind === "wait") return t("wait.for", { what: eventPhrase(e.waitFor || "") });
  if (e.kind === "delay") return t("wait.pause", { d: duration(e.waitMs || 0) });
  if (e.kind === "inner") return e.child ? t("inner.child", { run: runLabel(e.child) }) : t("inner.wait");
  if (e.kind === "action" && e.sh) return t("do.sh", { cmd: e.sh.length > 60 ? `${e.sh.slice(0, 57)}…` : e.sh });
  if (e.kind === "action") return ["clear", "compact", "type"].includes(e.do) ? t(`do.${e.do}`, { role: e.role }) : t("do.plugin", { name: e.do });
  return (e.summaries && e.summaries[getLang()]) || e.summary || e.step || e.id;
}

/** Where an entry leads besides "next": its failure route and its explicit jump. */
export function entryBranch(e, plan) {
  const num = (id) => plan.findIndex((x) => x.id === id) + 1;
  const name = (id) => entryPhrase(plan.find((x) => x.id === id));
  const out = [];
  if (e.onFail === "retry") out.push(t("branch.retry"));
  if (e.onFail === "end") out.push(t("branch.end"));
  else if (e.onFail && typeof e.onFail === "object") {
    out.push(t(num(e.onFail.goto) < num(e.id) ? "branch.back" : "branch.goto", { step: name(e.onFail.goto) }));
  }
  if (e.after) out.push(t("branch.after", { step: name(e.after.goto) }));
  return out;
}

/** The short badges on a process entry's card: what it waits for, what it holds, its limits. A pure
 * wait says what it waits for in its own phrase. */
export function entryBadges(e) {
  const out = [];
  if (e.waitFor && e.kind !== "wait") out.push({ tone: "wait", text: t(e.kind === "human" ? "badge.closesOn" : "badge.startsOn", { what: eventPhrase(e.waitFor) }) });
  if (e.hold) out.push({ tone: "hold", text: t("badge.holds", { hold: e.hold }) });
  if (e.timeoutMs) out.push({ tone: "lim", text: t("badge.timeout", { d: duration(e.timeoutMs) }) });
  if (e.onFail === "retry" && (e.kind === "agent" || e.kind === "action")) out.push({ tone: "lim", text: tn("badge.tries", e.retries) });
  return out;
}

export const agentName = (agent) => t(`agent.${agent === "claude" || agent === "codex" ? agent : "generic"}`);
const roleDef = (role, roleDefs) => (roleDefs || []).find((r) => r.name === role) || null;

/** Under a role's name on a process page: which agent, where it runs. */
export function roleLine(rd, processCwd) {
  return [agentName(rd.agent), rd.beside ? t("role.beside", { role: rd.beside }) : "", rd.cwd && rd.cwd !== processCwd ? t("role.cwd", { cwd: rd.cwd }) : ""]
    .filter(Boolean).join(" · ");
}

/** The small line above an entry's title in the step panel. */
export function entryWho(e, roleDefs) {
  if (e.kind === "human") return t("You");
  if (e.kind === "agent" || e.kind === "inner") {
    const rd = roleDef(e.role, roleDefs);
    return `${e.role} · ${e.kind === "inner" ? t("fact.nested") : rd ? agentName(rd.agent) : t("proc.agent")}`;
  }
  return t("fact.flows");
}

const conditions = (e) => Object.entries({ ...(e.waitWhere || {}), ...(e.waitWith || {}) }).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ");

/** "How it works" in the step panel: one plain line for each thing that applies to the entry. */
export function entryFacts(e, roleDefs) {
  const out = [];
  const fact = (k, v, mono) => out.push(mono ? { k: t(k), v, mono: true } : { k: t(k), v });
  if (e.kind === "human") fact("fact.who", t("You"));
  else if (e.kind === "agent" || e.kind === "inner") {
    const rd = roleDef(e.role, roleDefs);
    fact("fact.who", `${e.role} — ${rd ? agentName(rd.agent) : t("proc.agent")}`);
  } else fact("fact.who", t("fact.flows"));
  if (e.kind === "inner") fact("fact.does", t("does.inner", { role: e.role }));
  if (e.kind === "delay") fact("fact.does", t("does.pause", { d: duration(e.waitMs || 0) }));
  if (e.kind === "wait") fact("fact.does", t("does.wait", { what: eventPhrase(e.waitFor || "") }));
  if (e.kind === "action" && e.sh) {
    fact("fact.runs", e.sh, true);
    fact("fact.where", e.cwd || t("fact.procFolder"));
  } else if (e.kind === "action" && e.do === "type") {
    fact("fact.does", e.text ? t("does.type", { role: e.role, text: e.text }) : t("does.typeNothing", { role: e.role }));
  } else if (e.kind === "action" && e.do) {
    fact("fact.does", ["clear", "compact"].includes(e.do) ? t(`do.${e.do}`, { role: e.role }) : t("do.plugin", { name: e.do }));
    if (e.with && Object.keys(e.with).length) fact("fact.args", JSON.stringify(e.with), true);
  }
  if (e.waitFor && e.kind !== "wait") fact(e.kind === "human" ? "fact.closesOn" : "fact.startsOn", eventPhrase(e.waitFor));
  if (e.waitFor && conditions(e)) fact("fact.cond", conditions(e), true);
  if (e.hold) fact("fact.holds", t("fact.holdsV", { hold: e.hold }));
  if (e.timeoutMs) fact("fact.timeout", duration(e.timeoutMs));
  if (e.skills && e.skills.length) fact("fact.skills", e.skills.join(", "));
  if (e.onFail === "retry" && (e.kind === "agent" || e.kind === "action")) fact("fact.tries", tn("badge.tries", e.retries));
  if (e.onFail === "human" && (e.kind === "agent" || e.kind === "action")) fact("fact.ifFails", t("fact.asksYou"));
  return out;
}

export const currentEntry = (r) => r.plan.find((e) => e.id === r.current) || null;

/** Why a run waits for a person, or null. Agrees with RunSummary.needsYou. */
export function situation(r) {
  const cur = currentEntry(r);
  if (r.status === "needs-human") return cur && cur.status === "failed" ? "failed" : "stopped";
  if (r.status === "done" || r.status === "stopped") return null;
  if (r.lineHeld) return "stuck"; // flowd names it only where no question of the run's own comes first
  if (cur && cur.kind === "human" && (cur.status === "active" || cur.status === "waiting")) return "human";
  if (r.agentWait && r.agentWait.human) return "agentAsks";
  if (cur && cur.kind === "inner" && r.needsYou && !cur.child) return "nest";
  return null;
}

/** 1st, 2nd, 3rd, 4th, … 11th, 21st (src/engine.ts has the same) */
const ordinalEn = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

export function describeRun(r) {
  const cur = currentEntry(r);
  const what = cur ? entryPhrase(cur) : t("run.starting");
  switch (situation(r)) {
    case "failed": return { tone: "you", tag: t("tag.stopped"), title: t("run.stepFailed", { step: what }), detail: r.reason };
    case "stopped": return { tone: "you", tag: t("tag.stopped"), title: t("run.stoppedForYou"), detail: r.reason };
    case "stuck": return { tone: "you", tag: t("tag.stuck"), title: what, detail: lineHeldPhrase(r.lineHeld) };
    case "human": return { tone: "you", tag: t("tag.yourStep"), title: what, detail: r.waitingOn ? t("run.closesBy", { what: eventPhrase(r.waitingOn) }) : null };
    case "agentAsks": return { tone: "you", tag: t("tag.agentAsks"), title: t("run.agentWaitsForYou", { role: cur ? cur.role : "" }), detail: r.agentWait.note };
    case "nest": return { tone: "you", tag: t("tag.nest"), title: t("nest.title", { role: cur.role }), detail: null };
  }
  if (r.status === "done") return { tone: "calm", tag: t("st.done"), title: t("run.finished"), detail: null };
  if (r.status === "stopped") return { tone: "calm", tag: t("st.stopped"), title: t("run.stopped"), detail: null };
  if (r.status === "paused") return { tone: "calm", tag: t("st.paused"), title: what, detail: r.pausedBy === "off" ? t("run.pausedOff") : null };
  if (r.status === "queued" && r.queue) {
    const n = lang === "ru" ? r.queue.position : ordinalEn(r.queue.position);
    return { tone: "wait", tag: t("tag.queued"), title: t("run.queued", { n, open: r.queue.open, max: r.queue.max }), detail: null };
  }
  if (cur && cur.kind === "inner" && cur.child) return { tone: "wait", tag: t("tag.waiting"), title: what, detail: null };
  if (r.agentWait) return { tone: "wait", tag: t("tag.agentWaits"), title: what, detail: t("run.agentWaitNote", { note: r.agentWait.note }) };
  if (r.waitUntil) return { tone: "wait", tag: t("tag.waiting"), title: t("wait.until", { when: moment(r.waitUntil, Date.now()) }), detail: null };
  if (r.heldBy) return { tone: "wait", tag: t("tag.waiting"), title: holdPhrase(r.heldBy), detail: null };
  if (r.waitingOn) return { tone: "wait", tag: t("tag.waiting"), title: t("wait.for", { what: eventPhrase(r.waitingOn) }), detail: null };
  return { tone: "work", tag: t("tag.working"), title: what, detail: null };
}

/** What a run just sent back to work waits for before its first agent begins: the agent waking, unless something holds it. */
export function wakePhrase(r) {
  const d = describeRun(r);
  if (r.status === "paused") return sentences([d.tag, d.detail]);
  // its own commands on the way to the agent are no news to the person
  return d.tone === "work" ? t("back.wakes") : sentences([headline(r).step, d.detail]);
}

/** What a process is called in the page's language; takes a process or a run of it. */
export const labelOf = (x) => (x.labels && x.labels[lang]) || x.label || x.process || x.name;

/** What a process does, in the page's language. */
export const descriptionOf = (p) => (p.descriptions && p.descriptions[lang]) || p.description || "";

/** flowd's name of a run ("title · process", or "process · date"), its process in the page's language. */
export function nameOf(r) {
  const own = labelOf(r);
  if (!r.name || !r.label || own === r.label) return r.name;
  if (r.name.endsWith(` · ${r.label}`)) return r.name.slice(0, -r.label.length) + own;
  return r.name.startsWith(`${r.label} · `) ? own + r.name.slice(r.label.length) : r.name;
}

/** Parts as one text; a part may bring its own full stop or not. */
export const sentences = (parts) => parts.filter(Boolean).map((s) => (/[.!?…]$/.test(s) ? s : `${s}.`)).join(" ");

const CAPITALS = new Set(["pr", "url", "id"]);
/** A run's variable as words: slack_thread → "Slack thread". */
export function varName(key) {
  const words = key.split("_").filter(Boolean).map((w) => (CAPITALS.has(w) ? w.toUpperCase() : w)).join(" ");
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

/** A link for one narrow line, without its scheme: what may be cut, and a short last part (a PR's number, an issue's key) that stays. */
export function urlParts(url) {
  const bare = url.replace(/^https?:\/\//, "");
  const at = bare.lastIndexOf("/");
  return at > 0 && bare.length - at <= 13 ? [bare.slice(0, at), bare.slice(at)] : [bare, ""];
}

/** A run's name in a narrow list: its title without the leading ticket key and tags, else its process. */
export function listTitle(r) {
  const full = runTitle(r);
  const plain = full && full.replace(/^(?:[A-Z][A-Z0-9]*-\d+[\s:.–—-]*|\[[^\]]*\]\s*)+/, "").trim();
  return plain ? plain[0].toUpperCase() + plain.slice(1) : full || (r.label && labelOf(r)) || runLabel(r.id);
}

/** When something ended, for a narrow list: the time today, "yesterday", else the day. */
export function dayOrTime(ts, now) {
  const day = (x) => new Date(x).toDateString();
  if (day(ts) === day(now)) return clock(ts);
  return day(ts) === day(new Date(now).setHours(0, 0, 0, 0) - 1) ? t("done.yesterday") : new Date(ts).toLocaleDateString(lang, { day: "numeric", month: "short" });
}

/** Finished tasks the person has not accepted yet, the newest ending first. */
export const toAccept = (runs) => runs.filter((r) => r.finished && !r.finished.accepted).sort((a, b) => b.finished.at - a.finished.at);

/** A text cut at its web links: `{text, href?}`. What closes the sentence after a link is not part of it. */
export function linked(text) {
  const out = [];
  let from = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"«»]+/g)) {
    let url = m[0];
    // a closing bracket belongs to the address only when it was opened there
    while (/[.,;:!?'*`\]]$/.test(url) || (url.endsWith(")") && url.split("(").length < url.split(")").length)) url = url.slice(0, -1);
    if (m.index > from) out.push({ text: text.slice(from, m.index) });
    out.push({ text: url, href: url });
    from = m.index + url.length;
  }
  if (from < text.length) out.push({ text: text.slice(from) });
  return out;
}

/** The process under that name; nothing when the run has no title and goes by its process already. */
export const listProcess = (r) => (r.label && labelOf(r) !== listTitle(r) ? labelOf(r) : null);

/** The agent whose words a run shows: the one on the current step, or the only one it has. */
export function agentRole(r) {
  const cur = currentEntry(r);
  if (cur && cur.role && cur.role !== "human") return cur.role;
  const roles = Object.keys(r.roles);
  return roles.length === 1 ? roles[0] : null;
}

/**
 * The first glance at a run: what kind of wait it is, the headline (the agent's question, else what the run
 * is about), the page the question links to, and the step it stands on.
 */
export function headline(r) {
  const d = describeRun(r);
  const s = situation(r);
  const cur = currentEntry(r);
  const step = d.title;
  if (s === "agentAsks") {
    const link = (/(?:^|\s)(https?:\/\/\S+)\s*$/.exec(r.agentWait.note) || [])[1] || null;
    const note = (link ? r.agentWait.note.slice(0, r.agentWait.note.lastIndexOf(link)) : r.agentWait.note).replace(/[\s·]+$/, "").trim();
    return { kind: t(r.review ? "kind.review" : link ? "kind.question" : "tag.agentAsks"), link, step: cur ? entryPhrase(cur) : step,
      // one word is no question: say whose word it is
      title: !note ? d.title : /\s/.test(note) ? note : t("ask.bare", { note }) };
  }
  if (s === "stuck") return { kind: d.tag, title: d.detail, link: null, step }; // why it stands still is the news, not the step
  if (s) return { kind: d.tag, title: d.title, link: null, step: cur ? entryPhrase(cur) : step };
  return { kind: d.tag, title: runTitle(r) || nameOf(r) || runLabel(r.id), link: null, step };
}

/**
 * Open runs as the stacks they form on agents: a run whose nested run is in the list sits under
 * it. Each stack: its top run and the runs under it, nearest first.
 */
export function stacks(runs) {
  const byId = Object.fromEntries(runs.map((r) => [r.id, r]));
  return runs.filter((r) => !(r.child && byId[r.child])).map((top) => {
    const under = [];
    for (let p = byId[top.parent]; p && !under.includes(p); p = byId[p.parent]) under.push(p);
    return { top, under };
  });
}

/** The process of a run id: `pr-loop#4` → "pr-loop". */
export const processOf = (id) => id.slice(0, id.lastIndexOf("#") < 0 ? id.length : id.lastIndexOf("#"));

/** A stack stays on the home screen unless every run in it is of a process the person hid. */
export const pileShown = (pile, hidden) => [pile.top, ...pile.under].some((r) => !hidden.has(r.process));

/** "then: <the step after the current one>", for the tab of a run under a nested one. */
export function thenPhrase(r) {
  const i = r.plan.findIndex((e) => e.id === r.current);
  const next = i < 0 ? undefined : r.plan.slice(i + 1).find((e) => !e.detour);
  return next ? t("stack.then", { step: entryPhrase(next) }) : null;
}

/** The vars a nested run has that its parent has not: what goes back up when it ends done. */
export function handedBack(child, parent) {
  return Object.keys(child.vars).filter((k) => child.vars[k] !== parent.vars[k]);
}

/** A line flowd could not type into an agent's terminal for a while: since when, and why. */
export const lineHeldPhrase = (h) => (h.reason === "asks" ? sentences([t("run.asks", { role: h.role, when: moment(h.since, Date.now()) })]) : sentences([t("run.lineHeld", { role: h.role, when: moment(h.since, Date.now()) }), t(`held.${h.reason}`)]));

export function holdPhrase(h) {
  return h.run ? t("wait.hold", { hold: h.hold, run: h.run }) : t("wait.holdFree", { hold: h.hold });
}

/** Since when a run has waited for a person (ms), for "waiting 25 min". */
export function waitingSince(r) {
  const s = situation(r);
  const cur = currentEntry(r);
  if (s === "stuck") return r.lineHeld.since;
  if (s === "agentAsks") return r.agentWait.since;
  if (s === "human") return (cur && cur.startedAt) || r.updated;
  return r.updated;
}

/** The bar on a run card: the steps on the main line, and where the run stands among them. Pauses, commands and session actions are not steps. */
export function progress(r) {
  const line = r.plan.filter((e) => !e.detour);
  const steps = line.filter((e) => e.kind !== "delay" && e.kind !== "action");
  const main = steps.length ? steps : line;
  const here = line.findIndex((e) => e.id === r.current);
  // between two steps: at the one that comes next; on a detour, or finished: right after the last finished one
  const at = here >= 0 ? main.filter((e) => line.indexOf(e) < here).length : main.filter((e) => e.status === "done" || e.status === "skipped").length;
  return { i: Math.min(at + 1, main.length), n: main.length, segs: main.map((_, i) => (i < at ? "done" : i === at ? "cur" : "todo")) };
}

/** How much of the bar is filled, 0 to 1: up to the middle of the step the run is on. */
export function filled(r) {
  if (r.status === "done") return 1;
  const { n, segs } = progress(r);
  return n ? segs.reduce((sum, s) => sum + (s === "done" ? 1 : s === "cur" ? 0.5 : 0), 0) / n : 0;
}

/** One line for the short "What happened" list, or null for events it leaves out. */
export function eventSentence(e, plan) {
  const id = e.entry || (e.data && e.data.entry);
  const entry = plan.find((x) => x.id === id);
  const role = entry && entry.role ? roleName(entry.role) : t("someone");
  const note = e.data && e.data.note;
  switch (e.type) {
    case "entry.delivered": return t("evs.delivered", { role });
    case "flow.step.done": if (entry && entry.kind === "action") return entryPhrase(entry);
      return t(note ? "evs.doneNote" : "evs.done", { role, note });
    case "flow.step.failed": return t(note ? "evs.failedNote" : "evs.failed", { role, note });
    case "run.set": return t("evs.set");
    case "run.start": return t("evs.start");
    case "flow.iteration.done": return t("evs.round", { n: e.data && e.data.iteration });
  }
  if (plan.some((x) => x.waitFor === e.type)) {
    return t("evs.plugin", { what: eventPhrase(e.type), outcome: t(e.outcome === "failed" ? "outcome.failed" : "outcome.done") });
  }
  return null;
}

/** The chips under a process's name. */
export function processFacts(p) {
  const out = [];
  if (p.repeat) out.push(t("proc.repeat"));
  if (p.maxWorking) out.push(tn("proc.maxWorking", p.maxWorking));
  if (p.maxRuns !== null || !p.maxWorking) out.push(p.maxRuns > 1 ? tn("proc.maxRuns", p.maxRuns) : t("proc.oneRun"));
  out.push(p.triggers.length
    ? p.triggers.map((x) => (x.cron ? t("proc.cron", { cron: x.cron }) : t("proc.trigger", { what: eventPhrase(x.on) }))).join(" · ")
    : t("proc.manual"));
  if (p.cwd) out.push(t("proc.cwd", { cwd: p.cwd }));
  return out;
}

/** The rounds a run's events (newest first, as the API sends them) say ended, newest first, each
 * with the note of the step that ended it — the run list only knows the current round. */
export function roundsEnded(events) {
  const out = [];
  let note = null;
  for (const e of [...events].reverse()) {
    if (e.type === "flow.step.done") note = (e.data && e.data.note) || null;
    else if (e.type === "flow.iteration.done") out.push({ iteration: e.data.iteration, at: e.ts, note });
  }
  return out.reverse();
}

/** What a run works on — its `title` var (flowd fills it from the PR title; an agent may set it) —
 * or null, and the UI falls back to "process · run N". A conventional-commit title loses its
 * "type(scope):" prefix and [TICKET] tags here; the full one is the tooltip (`r.vars.title`). */
export function runTitle(r) {
  const full = (r.vars && typeof r.vars.title === "string" && r.vars.title.trim()) || null;
  if (!full) return null;
  const plain = full.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, "").replace(/\[[A-Z][A-Z0-9]*-\d+\]\s*/g, "").trim();
  return plain ? plain[0].toUpperCase() + plain.slice(1) : full;
}
