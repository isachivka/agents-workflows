# Attaching files from a phone

## Problem

A file reaches a message only by being dropped on the field. A phone has no drag and drop to speak of, so there an agent can be sent
text only.

## Goals

- On a touch device the message fields ("What needs doing?", "Write to the agent", a remark on a finished task) have a button that
  opens the system's file picker. Each chosen file goes the way of a dropped one: uploaded, its path added to the text.
- The same when the flows page is open inside agterm-remote.

## Non-goals

- The button on a computer: files are dropped there.
- Taking a photo, pasting, sharing from another app. What the system's picker itself offers is left as it is.
- Other limits or file types: 16 MB a file, any type, as for a dropped file.

## Approaches

1. **A button that opens a hidden file input, over the same upload.** Chosen: the system's own picker, nothing new on the server.
2. A bare file input. It shows its own "no file chosen", which is wrong as soon as the path is in the text.
3. Attaching in agterm-remote's own toolbar. It would not help in a phone's browser.

## Decisions

- Shown where the main pointer is coarse (`pointer: coarse`), not by the window's width: a narrow window is common on a computer.
- The button stands under the field, outside its label: a press on a label goes to the field.
- Several files at once; the same file can be chosen twice in a row.
- Uploads, refusals, "Uploading…" and the wait before sending are those of dropped files, from the same code.
- agterm-remote's web view opens no picker before the version that allows it. Until the app is updated the button does nothing there.

## Testing

`test/ui-drop.test.ts`: what was chosen is taken in order, and the input is emptied for the next choice. By hand: the UI preview
with a touch screen emulated and without; a phone's browser and agterm-remote, both fields, comparing the bytes of the copy.
