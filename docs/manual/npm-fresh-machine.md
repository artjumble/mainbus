# The npm install on a fresh machine, by hand

Checks that someone with a new machine can install, use, update and remove Mainbus from npm, following only the [README](../../README.md#install-with-npm). Run it for a `next` release before moving that version to `latest` ([release.md](../release.md)).

**Not yet run:** no `next` release has been published. The steps come from the launcher and the release workflow. Record each run in the table at the end.

The CI smoke test already installs and launches each published package ([release.md](../release.md)). This walkthrough covers what it can't: a person's machine, the first-run setup, and an agent connecting without `MAINBUS_HOME` set.

## Machine

A new user account or a VM with no Mainbus data home, no `mainbus` command and no checkout of this repository, on one of Windows x64, macOS on Apple silicon or Linux x64 (glibc, with a desktop session). Don't set `MAINBUS_HOME`.

## Steps

In the commands, `<version>` is the release under test, such as `0.1.0-next.0`.

| # | Do | Expect |
|---|---|---|
| 1 | Install Node.js 22 or later and Git. Don't install Claude Code yet. | `node --version` and `git --version` work. |
| 2 | Ubuntu 24.04, and any other release that restricts unprivileged user namespaces, only: `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`. | |
| 3 | `npm i -g @artjumble/mainbus@<version>`, then `mainbus`. | It says it is unpacking `<version>` into the data home, the app opens, and the terminal and the app both say Claude Code is missing. |
| 4 | Install Claude Code, run `claude auth login`, quit Mainbus from its tray icon and run `mainbus` again. | No setup hints, and nothing is unpacked again. |
| 5 | Add a workspace for a throwaway Git repository, write a small ticket and drag it to Ready. | An agent starts, and the ticket reaches Review. |
| 6 | Open **Settings > Agents > Connect agents** and run the Claude Code line it shows. | The line ends in `mainbus mcp`. |
| 7 | In the throwaway repository, run `claude` and ask it to list the Mainbus tickets, then to file one. | Both work, and the new ticket appears in Backlog. |
| 8 | In a terminal in that repository, run `mainbus ticket list`. | The same board. |
| 9 | Quit Mainbus. `mainbus uninstall`, then `npm uninstall -g @artjumble/mainbus`. | The app versions are removed from `app` in the data home; the database is still there. |
| 10 | `npx @artjumble/mainbus@<version>` | The board is as you left it. |
| 11 | If an older release exists: quit, install it, run `mainbus`, then update with `npm i -g @artjumble/mainbus@<version>` and run `mainbus`. | The newer version opens with the same board. |
| 12 | Quit. Run `npm i -g @artjumble/mainbus@<version>`, delete the `mainbus-<os>-<arch>` folder under `@artjumble/mainbus/node_modules/@artjumble` in the folder `npm root -g` prints, then run `mainbus uninstall` and `mainbus`. (`--omit=optional` doesn't work here: npm ignores it in a global install.) | It says the platform package isn't installed, downloads the app from the GitHub release and starts it. |

macOS only, at step 3: the app opens with no Gatekeeper warning.

## Runs

| Date | Version | OS | Result |
|---|---|---|---|
| | | | |
