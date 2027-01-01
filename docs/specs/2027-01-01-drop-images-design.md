# Dropping images into the message fields

## Problem

A person can only send an agent text. To show a screenshot they save it somewhere and type its path. From another
computer they cannot even do that: the file is not on the machine the agents run on.

## Goals

- An image dropped on "What needs doing?" (`#/runs/new`) or "Write to the agent" is stored on flowd's machine, and its
  absolute path is added to the message. The person sees it and can edit it before sending.
- The same from this machine and from another one through the public address.
- The path reaches the agent word for word, also through the router.

## Non-goals

- Agents on another host: flowd runs agents only on its own machine.
- Pasting, a file picker, files that are not images.
- The reason for skipping a step (not a message to the agent) and `flow ask` pages (served without a login).

## Decisions

- **Always a copy.** A browser gives a page a dropped file's name and bytes, never its path, so a drop on the same machine is
  uploaded too.
- **Where.** `/tmp/flows/<16 random hex>/<name>.<ext>`, directories 0700, files 0600, never overwritten. `/tmp/flows` must be a
  real directory owned by flowd's user, else the drop is refused: anyone can create names in `/tmp`.
- **Limits.** 16 MiB a file, 256 MiB in all; past that a drop is refused. flowd deletes nothing; the system clears `/tmp`, so a
  file can be gone when a long run comes back to it.
- **What counts as an image.** PNG, JPEG, GIF or WebP by the first bytes, whatever the name says; the extension follows the
  type. Anything but letters, digits, `_` and `-` in the name becomes `-`: the path must survive being read out of a sentence.
- **Transport.** `POST /api/drops {name, data}`, base64 in JSON. The Host, Origin, content-type and login checks stay as they are.
  The body is counted while it is read and refused with 413 past the limit, with or without `Content-Length`; the decoded
  size is checked separately.
- **The page.** Each path goes on a line of its own at the end of the text. Sending waits until the upload ends; typing does not.
  Leaving the field's page or run abandons the upload, so a path never lands in another run's message.

## Testing

Unit tests for storing and for the text rules; HTTP tests for the guards and limits; one test from `POST /api/drops` through the
router to the run it starts, comparing the bytes at the delivered path. By eye: the UI preview, then the running flowd.
