# Plan: a file picker that does not open

Spec: `docs/specs/2027-01-02-attach-not-opened-design.md`.

## 1. The line under the button

Files: `ui/drop.js`, `ui/text.js`, `test/ui-drop.test.ts`, `docs/concepts.md`.

**The failing test**, in `test/ui-drop.test.ts`:

```ts
test("a picker that did not open is told apart: the choice is cancelled though the page was never left", () => {
  const win = new EventTarget(), doc = Object.assign(new EventTarget(), { hidden: false });
  const told: boolean[] = [];
  const watch = D.watchPicker((shut: boolean) => told.push(shut), win, doc);
  const shown = () => told.at(-1);

  watch.pressed();
  watch.cancelled();
  assert.equal(shown(), true, "nothing opened");
  watch.pressed();
  assert.equal(shown(), false, "a new press starts anew");

  win.dispatchEvent(new Event("blur"));
  watch.cancelled();
  assert.equal(shown(), false, "the person closed a picker that was open in the browser");

  watch.pressed();
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  watch.cancelled();
  assert.equal(shown(), false, "and one that covered the page inside an app");

  // a second press before the picker shows cancels the first choice
  doc.hidden = false;
  watch.pressed();
  watch.pressed();
  watch.cancelled();
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(shown(), false, "it opened after all");

  watch.stop();
  const before = told.length;
  win.dispatchEvent(new Event("blur"));
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(told.length, before, "a field that is gone hears nothing");
});
```

Run `node --test test/ui-drop.test.ts`. Expected: fails, `D.watchPicker is not a function`.

**The code**, in `ui/drop.js`:

```js
/**
 * Tells whether a press on the button opened no picker. An app's web view may refuse one, and then the choice is cancelled
 * at once. A picker that opens takes the page's focus or hides the page before it can be cancelled.
 */
export function watchPicker(tell, win = globalThis, doc = document) {
  let left = false;
  const leave = () => { left = true; tell(false); };
  const hide = () => { if (doc.hidden) leave(); };
  win.addEventListener("blur", leave);
  doc.addEventListener("visibilitychange", hide);
  return {
    pressed() { left = false; tell(false); },
    cancelled() { if (!left) tell(true); },
    stop() { win.removeEventListener("blur", leave); doc.removeEventListener("visibilitychange", hide); },
  };
}

/** For a touch screen, which has nothing to drop a file with: the system's picker. The style hides it elsewhere. */
export function Attach({ take }) {
  const input = useRef(null);
  const picker = useRef(null);
  const [shut, setShut] = useState(false);
  useEffect(() => { picker.current = watchPicker(setShut); return picker.current.stop; }, []);
  return html`<div class="attach"><button type="button" class="btn" onClick=${() => { picker.current.pressed(); input.current.click(); }}>${t("drop.attach")}</button>
    <input ref=${input} type="file" multiple hidden onCancel=${() => picker.current.cancelled()}
      onChange=${(e) => { const files = chosen(e.currentTarget); if (files.length) take(files); }} />
    ${shut && html`<p class="small muted" role="status">${t("drop.shut")}</p>`}</div>`;
}
```

`ui/text.js` gets `drop.shut` in both languages. `docs/concepts.md` says what an older agterm-remote shows.

Run `npm test` and `npm run typecheck`. Expected: 0 failed, no type errors.

## 2. By hand

`node scripts/ui-preview.ts`, opened on an emulator in agterm-remote 0.22.0 and 0.23.0 and in Chrome, "What needs doing?" and
"Write to the agent". Expected: the line in 0.22.0 only. In the other two the picker opens, and no line is there after cancelling
or after choosing a file. The chosen file's path is in the text, and the copy has the same bytes.
