# Mainbus: notes for agents

This file is for agents working in this repository: Mainbus's own roles and anyone's Claude Code sessions. `README.md` is for people. Roles get their workflow from Mainbus; this file only covers the commands and the testing rules.

**Package manager:** this repo uses **pnpm**. Use `pnpm` and `pnpm exec`, never `npm` or `npx`: they would create a `package-lock.json` and install outside pnpm's lockfile. Install with `pnpm install --frozen-lockfile`.

User-visible text uses US English spelling.

A change to what users see updates its page in `docs/guide/` in the same branch. If no page covers it yet, say so in the handoff.

## Commands

- Install: `pnpm install --frozen-lockfile`
- Type check: `pnpm typecheck`
- Unit tests (Vitest): `pnpm test`, or `pnpm exec vitest run <test file>` for one file
- End-to-end tests (Playwright for Electron): `pnpm build`, then `pnpm exec playwright test e2e/<spec>.spec.ts`; `pnpm e2e` builds and runs them all
- E2E workers: `playwright.config.ts` has a `parallel` and a `serial` project. `MAINBUS_E2E_WORKERS` (a number or a percentage; default 25%) sets the worker count. A new spec that depends on hover, focus, the tray, OS notifications or animation timing goes in `SERIAL_SPECS` there. The parallel project runs the app with its window off-screen (macOS and the Linux CI's window manager keep it on screen), unfocused and with background throttling off, the serial project visible but without taking focus (`e2e/windowMode.ts`); `MAINBUS_E2E_WINDOW=normal` shows every window as the app normally does.
- Themed artboard screenshots: `pnpm artboards:screenshots` rebuilds the app and runs `e2e/artboards.spec.ts` in all four themes (about 3.5 min), saving to `test-results/artboards/`. `pnpm e2e` runs the artboards once, in the default theme.
- Marketing site (`site/`): `pnpm site:screenshots` rebuilds the app and regenerates `site/img/` from a fictional demo board (FakeRuntime, a temporary data home); `pnpm site:check` checks links, accessibility and layout, for the user guide too, which it builds: on a fresh checkout, run `pnpm docs:install` first. See `site/README.md`.
- User guide (`docs/guide/`, a VitePress package with its own lockfile): `pnpm docs:install` installs it, `pnpm docs:dev` previews it, `pnpm docs:check` checks its sources (sidebar, headings, links and images), and `pnpm docs:build` builds it into `site/docs/`, which git ignores.
- Stable build: `pnpm build:stable`, then `pnpm run run:stable`. It installs into the user's `%LOCALAPPDATA%\Mainbus` (on macOS, `~/Library/Application Support/Mainbus`), so agents don't run it.

## Testing

- **While working, run only the tests related to your change:**
  - `pnpm exec vitest related <the source files you changed> --run`, which runs every test that imports them, directly or not;
  - plus `pnpm exec vitest run <test file>` for test files you wrote or changed.
  - `git diff --name-only main...HEAD` lists what the branch changed; add your uncommitted files (`git status --short`).
- **End-to-end tests:** while working, run only the spec you touched, with `pnpm exec playwright test e2e/<spec>.spec.ts` after `pnpm build`. Never run the whole e2e suite while working.
- **Before handing off as Implementer,** run `pnpm typecheck`.
- **Don't run the full suites as Implementer:** no `pnpm test`, no `pnpm exec vitest run` without paths, no `pnpm e2e`. They take several minutes. The Reviewer runs the full suites.
- **Testing safety:** tests never touch the user's stable board or data home (`%LOCALAPPDATA%\Mainbus`). Unit tests open their database in a temporary `MAINBUS_HOME` (see `openTestDb` in `src/engine/store/testDb.ts`), and e2e tests start the app with the scripted FakeRuntime, a temporary `MAINBUS_HOME` and throwaway git repositories. New tests must do the same.

## Code map

`src/engine` is the app's core, a plain Node module behind a typed command/event API: the runner, the agent runtime, roles and their prompts, git, permissions, the stuck detector and the SQLite store (`src/engine/store`, with Drizzle migrations in `src/engine/db/migrations`). `src/main` is the Electron main process, `src/preload` the bridge, `src/renderer` the React UI (Mantine components), `src/shared` the types and pure rules both sides use, and `src/cli` the `mainbus` CLI and MCP server. See "Project layout" in `README.md` for the full map.

## Design and roadmap

- Design document: `docs/superpowers/specs/2026-10-30-mainbus-design.md`
- Roadmap: `docs/superpowers/plans/2026-10-30-mainbus-roadmap.md`
- Before any UI change, read `docs/design/DESIGN-RULES.md`; for the redesign, follow `docs/design/REDESIGN-SPEC.md` and its mockups.
