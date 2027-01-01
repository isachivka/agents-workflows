# Plan: a banner macOS muted goes to the messenger

Spec: [2027-01-02-muted-banners-design.md](../specs/2027-01-02-muted-banners-design.md). Each task: the failing test, the code, `npm test` and
`npm run typecheck` green, a commit.

1. **Read the verdict.** `src/presence.ts`: `bannerShown(session, since, o?)` → `true | false | null`. Tests in `test/presence.test.ts`, fail first with:
   no export `bannerShown`.
2. **Use it.** `src/agterm.ts`: `notify` asks after agterm took the banner; muted and unknown throw, the sound comes last. Tests in
   `test/agterm.test.ts` (fail first: a muted banner answers `true`) and `test/daemon-calls.test.ts`. Same commit: `docs/troubleshooting.md`,
   `docs/concepts.md`, `docs/plugins.md`, `docs/architecture.md`, the map in `CLAUDE.md`.
3. **Ship.** Push, restart flowd, a real call with Do Not Disturb on.
