---
worth: low
where: test/translate.test.ts
added: 2027-01-01
---

On a busy machine (load average 15 and more) `npm test` fails now and then in one of two tests: "a translator that
runs out of time is killed with everything it started" and "one run per text, at most two at once". Seen in 4 of
about 15 full runs; alone the file passes. On 2027-01-02 a third one failed once the same way: "close kills a group that
ignores SIGTERM at once, as the process exits right after". All start real processes and wait on real time, which is the likely
cause, not a checked one. A red run that means nothing hides one that does.

Once a full run also counted 4 tests fewer than the others with none failed; it did not come back in five runs with
the names compared. `--test-force-exit` cutting a file's last results is a guess.

Fix, if the cause holds: wait for what the fake translator does (a file it writes) instead of a fixed time.
