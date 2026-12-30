# The router: writing to flows without choosing a run

## Problem

Starting work means knowing the process, its project and its variables, and typing a command. A remark on work
under way means finding its run first. The person wants one field: write what is wanted, and it gets where it belongs.

## Goals

- One field on the home screen. A message written there starts a run, reaches one, or is answered.
- The person's words arrive word for word. The model decides where they go and never retypes them.
- Nothing is lost: a message is stored before anyone reads it, and what became of it is shown under it.

## Non-goals

- The router plans nothing, reads no code to judge it, and does not split a message into several runs.
- No answer after a timeout, no "wrong place" button, no messenger, no second server.

## Decisions

- **The router is a run.** A process with `inbox: true` and one agent step takes the messages. flowd starts its run
  with the first message; the agent ends its turns and stays. All that keeps a run's agent alive serves it too: the
  outbox, start screens, restarts. If its terminal was closed or its run ended, the next message reopens the run and
  resumes the same conversation. The home screen lists it only when it needs the person, and it gets no card.
- **Messages live in flowd's database** (`inbox`): text, time, what became of it, the run, the router's words.
- **The router acts by commands**, which name messages by number, so the text comes from the database:

      flow route ID… --start PROCESS --var k=v … [--note T]   a new run; the text becomes its var `ask`
      flow route ID… --to RUN [--note T]                      typed to that run's agent
      flow route ID… --offer RUN [--note T]                   shown as a button; the person sends it
      flow route ID… --reply TEXT                             an answer or a question back

  Several numbers are joined in that order, for a question back and its answer. The note is kept apart: var `note`
  for a new run, and a line marked "not the person's words" for a running one. Only the router's own session may route,
  and a message that has gone somewhere is not sent again.
- **`flow route` also ends the turn on purpose**, as `flow wait` does, so the router is not reminded of its open step.
- **An order without a run** ("push it") is offered, never sent: a wrong guess there is hard to take back.
- **`talk: ROLE` on a process**: what the person writes to a running run goes to that role, whoever's step it is.
  Without it, or when the run stopped at a step, the step's agent gets it as before.
- **The home screen** has a first row, "Write", which is also what opens when nothing waits for the person. With a run
  chosen, the box under it goes straight to that run, past the router.

## Testing

Store, daemon and HTTP with fakes: the first message starts the router, later ones reuse it; each command and its
refusals; the text unchanged with quotes and line breaks; a closed router resumes; `talk`. The UI in a browser. Then
one live message.

The person approved the plan behind this (persistent router, text untouched, offers, the field) on 2026-12-30.
