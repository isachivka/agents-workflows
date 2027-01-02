# Plan: attaching files from a phone

Spec: `docs/specs/2027-01-02-attach-from-phone-design.md`.

## 1. The button

Files: `ui/drop.js`, `ui/inbox.js`, `ui/ask.js`, `ui/text.js`, `ui/style.css`, `test/ui-drop.test.ts`.

**The failing test**, in `test/ui-drop.test.ts`:

```ts
test("chosen files are taken in their order, and the input is emptied so the same file can be chosen again", () => {
  const files = [file("a.png"), file("b.pdf", "application/pdf")];
  // a real input's list empties together with its value
  const input = { files: [...files], set value(v: string) { assert.equal(v, ""); this.files.length = 0; } };
  assert.deepEqual(D.chosen(input), files);
  assert.equal(input.files.length, 0);
});
```

Run `node --test test/ui-drop.test.ts`. Expected: fails, `D.chosen is not a function`.

**The code.** In `ui/drop.js` the upload moves out of `DropField` into a hook that both ways in use:

```js
/** Uploads files for one field: `take(files, folders)`. `onPath` gets each path, `onBusy` whether an upload is under way, `onError` a message or null. */
export function useUploads({ onPath, onBusy, onError }) {
  const there = useRef(true);
  const waiting = useRef(0);
  useEffect(() => () => { there.current = false; }, []);
  // once the field is gone its message is too: a late path must not land in another run's
  const still = (fn) => (x) => { if (there.current) fn(x); };
  return async (files, folders = []) => {
    onError(null);
    waiting.current++;
    onBusy(true);
    const errors = await dropAll(files, upload, still(onPath), folders);
    waiting.current--;
    if (errors.length) still(onError)(errors.join("\n"));
    still(onBusy)(waiting.current > 0);
  };
}

/** What was chosen. Emptied after, or choosing the same file again would be no change. */
export function chosen(input) {
  const files = [...input.files];
  input.value = "";
  return files;
}

/** For a touch screen, which has nothing to drop a file with: the system's picker. The style hides it elsewhere. */
export function Attach({ take }) {
  const input = useRef(null);
  return html`<div class="attach"><button type="button" class="btn" onClick=${() => input.current.click()}>${t("drop.attach")}</button>
    <input ref=${input} type="file" multiple hidden onChange=${(e) => { const files = chosen(e.currentTarget); if (files.length) take(files); }} /></div>`;
}
```

`DropField` takes `take` in place of the three callbacks and keeps only the drag and drop events. `ui/inbox.js` and `TextForm` in
`ui/ask.js` call `useUploads` (before any early return, as hooks must be) and draw `<${Attach} take=${take} />` right after the label.

`ui/text.js`: `"drop.attach"`: "Attach files" / "Прикрепить файлы".

`ui/style.css`: `.attach { display: none; }` and `@media (pointer: coarse) { .attach { display: block; } }`.

Run `npm test` and `npm run typecheck`. Expected: `fail 0`, no type errors.

By eye, `node scripts/ui-preview.ts`: with touch emulated both forms have the button, two files give two paths, and sending waits for
the upload; without touch there is no button, and dropping still works.

## 2. The docs

- `docs/concepts.md`, after "can be dropped on either field (not a folder)": on a touch screen the button under the field chooses
  them; inside agterm-remote that needs the version that lets a page choose files.
- `docs/architecture.md` and the map in `CLAUDE.md`: `ui/drop.js` and `src/drops.ts` take dropped and chosen files.

Commit, with step 1: `feat(ui): on a touch screen a button attaches files to a message`.

## 3. Ship

Check the commits for anything personal, restart flowd, push, then the checks by hand from the spec.
