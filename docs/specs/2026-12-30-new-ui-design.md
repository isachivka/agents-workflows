# The new UI: a list, one run, and no editing

## Problem

The home screen shows every run as a card of the same weight, so what needs the person is found by reading.
What a run is for and how far it is takes opening it. The process and step editors are never used: definitions
are changed in files, by agents.

## Decisions

- **Home is a list and one run.** Left: "waits for you", "working on their own", "finished today". Right: the
  chosen run, else the first that waits. On a phone the list comes first and the run opens over it.
- **One run says** what kind of wait it is, the question as the headline, the card's goal and now, the agent's
  own last words, what the person can do, a box to write to the agent, and the steps as dots.
- **Buttons are only what flows can do** (open the review, the page, the PR, the terminal; retry, done, stop).
  Nothing offers an answer the agent did not offer.
- **Writing to the agent** takes the same path as a reply in the run's messenger conversation.
- **The run page** keeps everything the old one had: steps, agents, data, history, stepping in by hand.
- **Processes are read and started**, not edited. The editors go; the write API stays.
- **Settings**: plugins, the flows switch, run cards, restart, theme, language. The switch leaves the header.
- **Graphite, day and night**, by the system until the person picks one. Orange means only "this needs you".
- Preact, no build, no new dependency; IBM Plex Sans and Mono vendored.

## Not now

Cards for sessions outside flows; one input that finds the right process for a task.

## Testing

The message endpoint over HTTP (delivered, empty, ended run, unknown run). The existing UI tests: both
dictionaries whole, every text key and file present, each block showing its own error. The screens by eye: wide
and phone, day and night.
