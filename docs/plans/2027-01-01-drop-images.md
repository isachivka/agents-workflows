# Dropping images — plan

Spec: [2027-01-01-drop-images-design.md](../specs/2027-01-01-drop-images-design.md).
Four tasks, one commit each. After each: `npm test` → all pass, `npm run typecheck` → exit 0.

## Task 1 — store an image

Files: `src/drops.ts`, `test/drops.test.ts`.

Failing test first, in a temp directory:
- a PNG named `Screen shot 1.png` → `<root>/<16 hex>/Screen-shot-1.png`, same bytes, file 0600, both directories 0700;
- the same name twice → two paths; `../../x`, an empty name and a Cyrillic one → a file inside its own directory;
- a JPEG named `a.png` → `.jpg`; text named `a.png` → refused, nothing written;
- over the file limit, and over the total (limits passed in small) → refused, nothing written;
- a root that is a symlink or a file → refused.

Code: `saveDrop(root, name, data, limits?) → {path} | {status, error}`; `DROP_ROOT = "/tmp/flows"`, `DROP_BYTES`, `DROP_TOTAL`.
Type from the first bytes; `lstat` and the owner's uid checked on the root; `randomBytes(8)`; written with flag `wx`.

Command: `node --test --test-force-exit test/drops.test.ts` → fails (no module), then passes.

## Task 2 — `POST /api/drops`

Files: `src/http.ts`, `test/http-helpers.ts`, `test/http.test.ts`, `test/inbox.test.ts`.

Failing test first:
- `{name, data}` → 200 `{path}`, the bytes are there; missing fields or not an image → 400; over 16 MiB decoded → 413;
- a body past the limit sent in chunks without `Content-Length` → 413, nothing written;
- `text/plain` → 415, a foreign Origin → 403, by the public name without a session → 401: nothing written;
- `inbox.test.ts`: drop, send a text with the path to `/api/inbox`, `flow route --start work`: the run's `ask` holds the text
  word for word and the file at that path has the same bytes; the same with `--to` a run: it is typed to its agent.

Code: `readBody(req, max?)` counts as it reads and throws 413, answered with `connection: close`. Only this route passes `max`
(16 MiB in base64 plus 4 KiB). `makeServer` takes `dropDir` (default `DROP_ROOT`); `serve()` passes a temp one.

Command: `node --test --test-force-exit test/http.test.ts test/inbox.test.ts` → the new cases fail, then pass.

## Task 3 — the field

Files: `ui/drop.js`, `ui/inbox.js`, `ui/ask.js`, `ui/app.js`, `ui/now.js`, `ui/text.js`, `scripts/ui-preview.ts`,
`test/ui-drop.test.ts`.

Failing test first:
- `withPath("", p)` → `p`; `withPath("look", p)` → `look\np`; text that ends in a newline gets no empty line;
- `refusal(file)`: not an image, over 16 MiB → its message; a PNG → null;
- `dropAll`: two files → two paths in order; one that fails → its error, and the others still go.

Code: `DropField`, a textarea that takes dropped files and reports `onPath`, `onBusy`, `onError`;
after it is unmounted it reports nothing. Both forms use it and keep Send and Cmd/Ctrl+Enter off while busy. `WriteBox` gets
`key=${r.id}`. The preview gets a process with `inbox: true` and a temp `dropDir`.

Commands: `node --test --test-force-exit test/ui-drop.test.ts test/ui-text.test.ts`; `node scripts/ui-preview.ts`, then in the browser at
port 7421 drop a PNG and a text file on both fields, type during an upload, change runs during one → as in the spec.

## Task 4 — documentation

Files: `docs/http-api.md` (the route, 413), `docs/architecture.md` (map, security model), `docs/concepts.md` (writing to an agent),
`README.md`, `CLAUDE.md` (map).

Command: `npm test` (`test/docs.test.ts` among them) → all pass.
