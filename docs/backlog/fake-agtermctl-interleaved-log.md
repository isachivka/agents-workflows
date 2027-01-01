---
worth: low
where: test/agterm.test.ts (`fakeAgtermctl`)
added: 2027-01-02
---
The fake `agtermctl` appends each argument to its log separately, so two calls running at once can end up on one line
(`[session][session][new][new]`). "a spawn with a window goes into the open window of that name" spawns two sessions at once and
then fails now and then; the code under test is fine.

Fix: build the line in a variable and write it with one `printf`.
