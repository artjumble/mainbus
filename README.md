# Mainbus

A local desktop app for running AI coding agents against a ticket board. You write a ticket, and a lineup of Claude Code agents takes it from plan to reviewed branch. Mainbus records the work in a thread you can read, turns agents' questions and permission requests into cards you answer, notices when an agent gets stuck, and stops at Review. From there you can merge it yourself, or have Mainbus merge it for you.

Since its MVP, Mainbus has been built by Mainbus: each feature after that is a ticket on its own board, worked by its own agents, and merged as a pull request.

The name comes from the "main bus" pattern in Factorio: one central line that feeds every production line.

## What it does

- **A board per repository.** The lanes are Backlog, Ready, In progress and Review, and the Needs you inbox sits above them: a band with a card for each permission, question or stuck-agent suggestion, answered right there. Cards show the ticket and its phase, never tokens or timers. Several repositories can be open at once, each as a workspace with its own board. Lanes are the same height and each scrolls on its own, so a card can be dragged to any lane after scrolling a long one (an empty lane is a narrow column with a hint, and Backlog shows five cards, then Show N more). Done has no lane: a `Done N · Archive N` link at the end of Review opens Finished tickets (Done and archived tickets in tabs, with search, filters and dates, grouped by the month they finished), and a search offers the Done tickets it finds. The header has two compact rows: the workspace, the fleet text, Unattended and New ticket, then search and All / Mine / Agents'. When nothing needs you, the inbox says so in one line. A card's drag handle sits on the ticket number's line.
- **One git worktree per ticket.** Each ticket gets its own branch (`mainbus/<n>-<slug>`) and a worktree in Mainbus's data folder, outside your repo. Agents work there rather than in your checkout, and several tickets can run side by side. Moving a ticket to Done removes the worktree, along with any files git ignores in it, unless it has uncommitted changes.
- **Lineups of role agents.** The default lineup is Planner → Implementer → Reviewer, and each workspace can reorder, add or edit roles. A second lineup, for Investigate tickets, has one Investigator, which has no file-editing tools. Each role is a fresh agent that hands off to the next one with a summary. A Reviewer can hand work back to the Implementer, up to three round trips, after which the ticket comes to you.
- **Your words are the acceptance bar.** The ticket's intent is kept verbatim and given to every role as the standard it may not widen. Agents are told to ask you about anything beyond it.
- **Tickets that are yours.** Set a ticket's owner to **Me** in New ticket, or choose **Mine** in a ticket's move menu, and no agent starts on it: it's a task you do yourself. The ticket view offers **Mark done**, **Hand to agents** (to give it to the lineup) and **Ask the orchestrator about this ticket**. The board marks these cards and can filter by Mine, Agents' or All. The orchestrator can create them and convert a ticket either way.
- **Images on tickets.** Paste, drop or pick images on a ticket. Mainbus stores them in its data folder, outside your repo, and every role can see them.
- **Run settings per ticket.** The **Run settings** dialog chooses which roles run, the model and effort for each, and extra instructions. **Save** keeps them on the ticket, **Reset to defaults** clears them and **Cancel** leaves it as it was; nothing in the dialog starts the ticket. Every way of starting it uses them: Start, unattended mode, dragging to In progress and the orchestrator's start proposals.
- **Questions and permissions as cards.** Agents ask through a Mainbus tool rather than a terminal prompt, and a permission request that no rule or unattended mode has answered shows as a card in the board's Needs you inbox with Allow once, Always allow here (where a rule can cover it) and Deny, and again in the ticket's conversation, where the second button is **Always allow in this workspace**. The orchestrator panel only counts them and links to the board.
- **One decision, two places.** An open question shows in the board's Needs you inbox and inline in the ticket's conversation, and answering it in either resolves both, and so does a message to the agent. (A question Mainbus asks itself, such as whether to hand work back again, needs one of its buttons, and so does a permission request.) **Later…** defers a decision until 09:00 on a date, when it comes back. A ticket can be put on hold, optionally until a date, and is released automatically when that date arrives.
- **An orchestrator beside the board.** A docked panel holds one Claude Code session for all workspaces, which has no tools for editing files or running commands. It can see every board and read each workspace's repository and ticket folders. Drag its left edge to resize it; the width is remembered. Ask it in plain words and it:
  - knows exactly which workspace you mean when you type @ and pick one from the list (the box also fills in `@"name with spaces"`); a picked workspace is your explicit choice, and sent messages show it as a chip;
  - creates tickets straight in a workspace's Backlog, with your words kept as the intent, and asks which workspace when that isn't clear. Each ticket carries a summary of the conversation under "Written by an agent", and a receipt lists what it made;
  - edits tickets in Backlog, Ready or Review that have no run open: title, spec, criteria and labels. It can only append your own words to the intent, verbatim, and the receipt has **Undo**;
  - takes pasted or dropped images, and attaches them to the tickets it creates;
  - reorders Backlog and Ready when you ask, with an **Undo**;
  - proposes merging a ticket in Review or updating its branch from main, and reports where a ticket's time went;
  - reviews a ticket that reaches Done and proposes follow-up tickets for you to confirm (a setting, on by default); with **Let the orchestrator read web pages** on, it can open pages you link and search the web;
  - proposes starting, stopping, pausing, skipping, redirecting, replacing or holding tickets, answering open decisions and promoting reports, picks a model and effort for each role, and recommends answers, flagging the ones that need your judgement. Each of these is a card you confirm or override, and Mainbus, not the model, carries it out.
- **Stuck agents are noticed and recovered.** Once a minute, a detector checks every running agent's log and worktree for a stuck pattern:
  - the same command failing 5 times in a row;
  - 15 minutes without a file change, a new kind of tool or a finished command that differs from the last few;
  - 10 minutes without a single event;
  - 30 minutes in one turn without a commit, a ticked criterion or a message from the agent, and any turn over 3 hours;
  - an agent process that has ended.

  An agent that is still changing files, has declared a wait, or has a command still running within its timeout doesn't trip the no-progress or silence checks. A stuck episode raises an alert when it starts, and again only if it goes on or a redirect doesn't help. Recovery goes up a ladder:
  1. **Redirect:** one corrective message to the agent.
  2. **Replace:** a fresh agent for the same role, which starts from a generated summary of the previous run.
  3. **Failed:** if the agent gets stuck again after two replacements, the ticket is marked Failed and comes to you.

  The orchestrator proposes each step as a card. The **Replace…** button in the ticket view offers a replacement at any time. The thread marks where the replacement took over, and **View previous run** opens the old run read-only.
- **The orchestrator wakes itself.** It takes a turn without being asked when something needs a judgement call:
  - a ticket's agent failed;
  - an agent looks stuck;
  - a hold ran out on its date (releasing a hold by hand doesn't wake it);
  - a deferred decision came back;
  - a ticket reached Done, for the follow-up review.

  Wakes are batched over a few seconds, and any that were unanswered when Mainbus closed are presented again on the next launch.
- **Restart recovery.** On launch, Mainbus first ends any processes a crash left behind. Agents that were working are resumed by themselves with "Mainbus restarted; continue where you left off." So are agents that were waiting on a permission request: its card expires, deferred or not, and they may ask again. Paused runs, runs waiting on a question, runs stopped by a usage limit and queued runs stay as they were. If a ticket's folder is gone, the ticket gets a question, **Recreate the folder from the branch and continue** or **Stop the run**, rather than restarting somewhere else. Unfinished cleanups are completed, and holds that came due while Mainbus was closed are released.
- **A concurrency cap.** **Agents running at once** (1–10, default 3, one setting for the whole app, in the Mainbus settings) limits how many role agents work together. The rest show as **Queued** and start first in, first out. A handoff keeps its slot, the orchestrator doesn't count, and lowering the cap stops nothing that is running.
- **Usage limits for the whole fleet.** When Claude's usage limit is hit, every working agent is paused, and a banner reads "Usage limit reached. N agents paused; resuming at …" with a **Resume now** button. At the reset the agents resume in order, within the cap. At 90% used, the banner warns that new agents wait until the reset, and they show as Queued.
- **Investigate tickets.** A ticket of the Investigate kind runs the Investigator, which ends with `submit_report` instead of a handoff. The report is the result and the ticket stops at Review. Mainbus, not the agent, saves the report as a markdown file in the repo, `docs/investigations/<date>-<n>-<slug>.md`, with a short header (the ticket, the date and your words), and commits it on the ticket's branch with your git identity. A resubmitted report overwrites the same file in a new commit. **Save investigation reports in the repo** and its folder are workspace settings, on by default; the folder must stay inside the repo. If the save fails, the report is still kept on the ticket, with the reason and a **Save report to repo** retry. If the repo is public, so are its reports. **Make a ticket from this report** (from the ticket view or an orchestrator card, once, from Review or Done) turns the report into a new Change ticket in Ready, with its spec drafted from the report, and moves the investigation to Done.
- **Multiple workspaces.** A rail beside the board, collapsed to initials and opening on hover or focus, lists every workspace; when a tile expands, what it is doing shows beside it, so tiles don't move. **+ Add workspace** picks a repository folder, and **Options → Remove…** takes one off the rail. Each workspace keeps its own board, lineup, rules and unattended switch.
- **Find things and see what changed.** The search box (**Ctrl+K**) finds `#12` exactly, or any text in a title, label or the words you wrote. A card Mainbus just changed gets a blue outline that fades over a few seconds, or shows briefly without fading when reduced motion is on. Empty boards and empty panels say what to do next.
- **The tray and notifications.** What closing the window does is your choice (Mainbus settings → Window and tray): keep Mainbus running in the tray, keep it running until the agents finish (the default), or quit. Where the window is hidden, agents keep working (on Linux it minimizes the window instead, since the tray may not be visible). The tray menu opens the app, shows what needs you and quits, and the tooltip and taskbar badge count the tickets that need you. When the window is hidden or unfocused, a notification says which tickets reached Needs you or Review. One also says when the Claude login has expired, wherever the window is.
- **Voice dictation.** Long-form fields (the message boxes, New ticket's words and spec, Add to your words, the spec editor, extra instructions, the note on a question and a redirect's message) have a mic button, or **Ctrl+Shift+Space** while the field has focus. Speak, then press Enter or the button to stop (Esc cancels); the transcript is put in at the caret, to edit before you send anything. Speech is turned into text on this computer by Whisper (through transformers.js, on the GPU when there is one): nothing is uploaded and recordings are never kept. The model (Whisper base, 209 MB, or small, 589 MB) is downloaded once from huggingface.co into `models` in the data home, only after you agree, and checked against a pinned checksum. Voice input, the model, the language and the microphone are in the Mainbus settings. Whisper here doesn't detect the language, so Automatic means English: choose the language you speak if it is another. Windows' own voice typing (**Win+H**) also works in any field.
- **Themes and Mainbus settings.** The gear at the bottom of the rail, or **Ctrl+,**, opens **Settings**. Its Appearance page sets the theme for the whole app: Light, Dark, Night Owl or Light Owl, picked from one searchable list. The pages under Mainbus are for the whole app: the theme, the orchestrator's model and web access, **Agents running at once**, voice input, where ticket folders live, what closing the window does, update notices and Developer features. Settings that belong to a repository (the lineup and its presets, pull requests and the merge method, investigation reports, setup and the always-allowed rules) are in the same window, under This workspace.
- **Accessible by keyboard and screen reader.** The core flow works from the keyboard alone, targets are at least 44 px, and animation respects the system's reduced-motion setting.
- **Unattended mode.** Per workspace, and remembered across restarts. Mainbus starts the ticket at the top of Ready that isn't held or blocked, one at a time unless you allow more (drag cards, or use a card's menu, to reorder Backlog and Ready), and waits when Ready is empty. It also approves most permission requests by itself, including installs, scripts and commands it can't check: see [Safety model](#safety-model). It keeps the machine awake while it works.
- **Pull requests at Review.** Optionally, Mainbus pushes the branch and opens a PR through the GitHub CLI when the last role hands off, or, for an Investigate ticket, once its report's file is committed (titled "Investigation #<n>: <title>").
- **Merging from Review.** **Merge into main** (or **Merge PR**) on a ticket in Review, or **Merge…** in its card's menu, shows exactly what it will do, then does it: through the pull request with the workspace's merge method (merge commit, squash or rebase), or, with no pull request, into the local base branch. It can move the ticket to Done afterwards. When the branch is behind the base or conflicts, **Update from main** brings it up to date first, and the orchestrator can propose either as a card.
- **Dependencies, and Won't do.** A ticket can be **blocked by** other tickets: it waits, in unattended mode and for start proposals, until they are finished. **Delete…** closes a ticket as **Won't do** in Done (with an optional reason) rather than erasing it. A Won't do ticket still blocks the tickets that wait on it, since its work won't happen.
- **Presets.** A workspace keeps named run settings for its lineup. Full, Quick fix (no Planner) and Docs (Implementer only) come with it; a new ticket can start from one.
- **Insights.** Opened from the rail, it shows where time goes per ticket and workspace (waiting on you, queued, setup, tests, the model and so on), usage and cost, and the longest commands, for the last 10, 25 or 50 tickets or a date range, with progress while it loads. With Developer features on, it also shows the health of the base branch's tests.
- **Developer features.** A switch in the Mainbus settings, off by default. It shows what only helps when working on Mainbus itself: base branch tests, and build instructions in the launcher. Most people can leave it off.
- **Agents can file tickets.** The `mainbus` CLI and an MCP server let a Claude Code session in another terminal create, list and read tickets on the running board. A ticket is filed into the workspace that contains the caller's folder (its repository or one of its ticket folders), and is refused if none does. New tickets always land in Backlog for you to review.

## How the agents are run

Mainbus drives the official, unmodified `claude` binary through the [Claude Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk), so Claude Code handles its own login and Mainbus never handles credentials. Each agent is one long-lived, headless, streaming session. Its events are normalized into a typed stream, stored in SQLite, and rendered as the ticket's thread.

```mermaid
flowchart LR
  UI["Renderer<br/>React + Mantine"] -- typed commands --> Engine
  Engine -- events --> UI
  subgraph Engine["Engine (Node, no Electron imports)"]
    Store[(SQLite)]
    Runner[Ticket runner]
    Queue["Concurrency cap + usage gate"]
    Orch[Orchestrator session]
    Wake[Wake queue]
    Stuck[Stuck detector]
    Guard[Permission guard]
    MCP[Mainbus MCP tools]
  end
  Tray["Tray (Electron main)"]
  Stuck -- reads logs --> Store
  Stuck -- stuck --> Wake
  Runner -- failures --> Wake
  Holds[Holds and deferred decisions] -- released on their date --> Wake
  Wake -- wakes a turn --> Orch
  Queue --> Runner
  Engine -- events --> Tray
  Orch -- confirmed proposals --> Runner
  Runner --> Runtime["AgentRuntime adapter"] --> SDK["Agent SDK"] --> CLI["claude.exe"]
  Orch --> Runtime
  CLI -- tool calls --> Guard
  CLI -- ask_user / handoff --> MCP
  Intake["mainbus CLI / MCP server"] -- named pipe --> Engine
```

Mainbus's guiding rule is that **state lives on disk and code owns the mechanics; the models only make judgement calls.** In practice:

- **A small role protocol instead of free-form control.** Every role gets the same few Mainbus tools:
  - `ask_user` opens a decision and ends the agent's turn;
  - `handoff` passes the ticket to the next role;
  - `submit_report` ends an Investigate ticket's last role with its report, instead of a handoff (a role gets one or the other);
  - `report_problem` hands back to an earlier role or asks you;
  - `check_criterion` ticks an acceptance criterion the agent has verified;
  - `report_waiting` declares a legitimate wait of up to two hours, such as a slow build, so the stuck detector doesn't take the silence for being stuck (a longer wait is shortened to two hours, not refused).

  The engine, not the model, moves the ticket between columns.
- **Launch hardening.** Agents can't use the built-in question tool, subagents, their own worktrees, scheduling tools, the Monitor tool or the shell tools' background option (long commands run in the foreground, up to 30 minutes), so that questions and work go through Mainbus's records. They load only the repository's own Claude settings, never the user's global ones. The system prompt draws a trust boundary: the ticket and Mainbus's messages are instructions, while files, tool output and web pages are data.
- **A nudge, then a stop.** A turn that ends without a handoff, a question or a reported problem gets one nudge. A second one in a row marks the agent Failed and brings the ticket to you. "Same obstacle twice" means stop and report, not retry.
- **Replaceable runtime.** The engine talks to agents only through an `AgentRuntime` interface. A scripted fake runtime implements the same interface for tests.

## Safety model

Agents run in Claude Code's accept-edits mode inside the ticket's worktree. Reads, edits and simple file commands there go through; most other things reach Mainbus's permission callback and become a card, unless an "always allow" rule or unattended mode covers them. (Claude Code itself also lets through simple read-only commands, web pages on its own list of documentation sites, and what the repository's own Claude settings allow.) "Always allow" rules live in Mainbus's database, never in `.claude/settings.local.json`, where an agent might commit them.

On top of that, a **guard** runs before the allow list and sends what it recognizes to a card even if a broad rule would match. Only a rule for that exact command, which **Always allow here** saves, lets it through:

- **Hard stops,** which unattended mode never approves when the guard recognizes them:
  - pushes. No rule can cover a force push;
  - reading a credential file by name, or listing the environment with a command such as `env`, which no rule can cover either;
  - writing outside the ticket's folder and its scratch folder with a file tool or a common file command, or changing to a folder outside them;
  - touching `~/.claude`, or writing to agent and git settings such as `.claude`, `.git` and `.husky`;
  - force-deleting other branches, renaming branches, dropping stashes, pruning git objects;
  - `git config` and `npm config` changes.
- **Other reasons,** which unattended mode approves on its own, as it does everything the guard doesn't flag, such as installs and scripts:
  - reads outside the ticket's folder;
  - discarding uncommitted work with git, in whichever folder the command names;
  - commands the guard can't check. No rule can cover these. Only a force push is still looked for in them, so another hard stop inside one isn't seen.

The guard recognizes particular commands, not every way of doing the same thing, and unattended mode approves what it doesn't recognize. For example, it takes some commands that unpack an archive outside the ticket's folder for a read, and doesn't flag a folder-wide search that includes a `.env`, a command that prints one environment variable, an edit to the worktree's `.npmrc`, a changed git remote, or a command that moves another local branch.

The guard parses the command lines of the Bash and PowerShell tools, including chains, redirects, interpreters and cmd builtins, and it errs towards asking. It reads the command, not what a script does once it runs, and it isn't a sandbox: agents run as your user, with your access. A target it can't resolve, such as a path held in a variable, counts as outside. The guard was added after the first spike showed that the CLI's automatic permission mode would allow a force-push and file deletion outside the working folder when the prompt implied it.

Other boundaries:

- Agents see `MAINBUS_AGENT` in their environment. The CLI and the build scripts refuse to file tickets on, or replace, the board that is running them.
- The stable build, development runs and tests each use a separate data home, so testing a branch doesn't touch the real board.
- The database is backed up before every schema migration.

## How it's built

Mainbus is an experiment in building software with AI agents. That includes using agents to build the tool that runs agents.

1. **Design first.** The product was worked out in conversation and written up as a [design document](docs/superpowers/specs/2026-10-30-mainbus-design.md). It covers goals, non-goals and anti-goals (failures even if the software technically works), with every decision recorded and calls made without the user marked as such.
2. **Spike the assumptions.** Before any product code, a throwaway [spike](docs/spikes/2026-10-30-m0-results.md) tested each assumption the design rested on, on the target machine. Several findings changed the design:
   - the permission guard, after auto mode proved too permissive;
   - SQLite through Node's built-in `node:sqlite`, with no native modules;
   - isolating agents from the user's global Claude settings;
   - dropping a planned background-session runtime.
3. **Build the smallest self-hosting version.** The [MVP](docs/superpowers/plans/2026-10-30-m1-mvp.md) was the least Mainbus that could finish a real Mainbus ticket: one role, worktrees, permission cards, and a stable build that survives the merges it produces.
4. **Then build Mainbus with Mainbus.** From [milestone 2](docs/superpowers/plans/2026-10-30-mainbus-roadmap.md) on, each change is a ticket on Mainbus's own board, worked by its agents, opened as a [pull request](https://github.com/artjumble/mainbus/pulls?q=is%3Apr), reviewed and merged. Rough edges found while using it go back on the board as tickets.

   For example, permission cards that fired when they didn't need to became four small tickets:
   - a read-only `git worktree list` no longer asks;
   - agents are steered to the Edit tool instead of `sed -i` loops;
   - each ticket gets its own scratch folder for temp files;
   - the guard recognises `$TEMP` as that folder.

   Each was written, tested and opened as a PR by the agents.

## Status

Mainbus is a personal tool: one user, one machine. It runs on your own Claude subscription through the official CLI. It installs [with npm](#install-with-npm) on Windows, macOS and Linux, or [builds from source](#build-from-source). Windows is where it is used day to day; macOS and Linux are newer, and rough edges are expected.

| Milestone | Scope | Built | State |
|---|---|---|---|
| M0 | Agent SDK spike | Directly | Done |
| M1 | Self-hosting MVP | Directly | Done |
| M2 | Lineups and handoffs | Through Mainbus | Done |
| M3 | Orchestrator agent that drafts and starts tickets | Through Mainbus | Done |
| M4 | Decisions in three places, holds and "Later" | Through Mainbus | Done |
| M5 | Stuck detection, Redirect and Replace | Through Mainbus | Done |
| M6 | Restart recovery, the orchestrator's wake queue, usage limits and a concurrency cap | Through Mainbus | Done |
| M7 | Investigate tickets, multiple workspaces, the tray and polish (search, empty states, accessibility, wireframe pass) | Through Mainbus | Done |

Since M7, work through Mainbus has added npm distribution and releases, a signed and notarized macOS build, Insights, presets, dependencies, merging from Review, and the Window and tray choices. It continues as tickets on Mainbus's own board.

## Getting started

### Install with npm

**Requirements**

- [Node.js](https://nodejs.org/) 22 or later, with npm.
- [Claude Code](https://code.claude.com/docs/en/setup) on your PATH and signed in (`claude auth login`). Mainbus never signs in for you. Agents need that sign-in: API keys, base URLs and the Bedrock, Vertex and Foundry switches in your environment variables or personal Claude Code settings aren't passed on to them.
- [Git](https://git-scm.com/downloads).
- Optional: the [GitHub CLI](https://cli.github.com/), signed in, to open pull requests at Review.

**Platforms**

| Platform | Notes |
|---|---|
| Windows, x64 | The app isn't code-signed, so antivirus software may flag `Mainbus.exe`. |
| macOS, Apple silicon (arm64) | Signed and notarized. Intel Macs aren't supported. |
| Linux, x64 with glibc | Needs a graphical session. musl distributions such as Alpine aren't supported. |

On Ubuntu 24.04, and any other release that restricts unprivileged user namespaces, AppArmor keeps the app from starting until you lift the restriction, which applies to every program on the machine: `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`. The setting lasts until a restart.

**Install and start**

Until the first full release, install the `next` tag:

```sh
npx @artjumble/mainbus@next            # run it without installing the command
npm i -g @artjumble/mainbus@next       # or install it, then:
mainbus
```

The package is `@artjumble/mainbus` and the command it installs is `mainbus`. Until the first full release, the `latest` tag is a 0.0.0 placeholder with no `mainbus` command, so leaving out `@next` doesn't work; from that release on, drop it (`npx @artjumble/mainbus`, `npm i -g @artjumble/mainbus`). If npm says it can't find the package, no release has been published yet.

The first start unpacks the app into the data home and launches it. npm installs the app for your platform along with the package (a global install does this even with `--omit=optional`, which npm ignores there); if it didn't, for example because that download failed, `mainbus` downloads it from the matching [GitHub release](https://github.com/artjumble/mainbus/releases) and checks its hash. Set `MAINBUS_NO_DOWNLOAD=1` to forbid that.

Install globally if you want other agents to file tickets ([below](#let-other-agents-file-tickets)): `npx` doesn't put `mainbus` on your PATH.

**Update**

Quit Mainbus from its tray icon, then run the command you installed with again:

```sh
npm i -g @artjumble/mainbus@next       # or: npx @artjumble/mainbus@next
mainbus
```

After the first full release use `@latest`. The app shows a notice when a newer version is tagged `latest` (it asks the npm registry at most once a day, and you can turn that off in the Mainbus settings); it downloads nothing. It doesn't watch the `next` tag. `mainbus update` prints the command for `latest` and runs nothing.

**Uninstall**

Quit Mainbus, then:

```sh
mainbus uninstall                      # removes the unpacked app
npm uninstall -g @artjumble/mainbus    # removes the package and the command
```

With `npx`, run `npx @artjumble/mainbus@next uninstall`. Both leave your board, settings and ticket folders in place. `mainbus uninstall --purge-app` also removes the rest of the `app` folder, including any stable builds there. If you added Mainbus to Claude Code, run `claude mcp remove --scope user mainbus`.

**Where your data is**

| OS | Data home |
|---|---|
| Windows | `%LOCALAPPDATA%\Mainbus` |
| macOS | `~/Library/Application Support/Mainbus` |
| Linux | `$XDG_DATA_HOME/mainbus`, or `~/.local/share/mainbus` |

It holds the database and its backups, attachments, downloaded speech models, ticket folders (unless you moved them in the settings) and the unpacked app, under `app`. `MAINBUS_HOME` names another folder. A stable build made from source uses the same data home, so both show the same board. To delete everything, remove the folder after uninstalling; ticket folders may hold uncommitted work.

### Build from source

To work on Mainbus itself.

#### Requirements

- Windows 11. macOS (Apple silicon) and Linux are work in progress; see "macOS and Linux (work in progress)" below. The steps outside that section are the Windows ones.
- Node.js 24, [pnpm](https://pnpm.io/) 9 and Git.
- [Claude Code](https://docs.claude.com/en/docs/claude-code) on your PATH and signed in. Mainbus checks this at startup and never runs the login itself.
- Optional: the [GitHub CLI](https://cli.github.com/), signed in, to open pull requests at Review.

#### Windows path lengths

The repo's `.npmrc` shortens pnpm's store folder names (`virtual-store-dir-max-length=40`) so ticket folders stay under Windows' 260-character path limit. If you pulled this change into an existing checkout, run `pnpm install` again so `node_modules` uses the shorter layout. Turning on `git config --global core.longpaths true` is also recommended.

#### Run it

```bash
pnpm install
pnpm dev
```

`pnpm dev` uses a development data home (`%LOCALAPPDATA%\Mainbus-dev`). Set `MAINBUS_HOME` to use another one. On the welcome screen, choose **+ Add workspace** and pick a repository folder, add a ticket, and choose **Create and start**. (Tickets in Ready start by themselves only with **Unattended** on.) Add more workspaces from the rail's **+ Add workspace** button. The gear at the bottom of the rail (or **Ctrl+,**) opens **Settings**, with the Mainbus pages, such as the theme, and the open workspace's pages, with the lineup, pull request and investigation report settings. There, **Ticket folders location** moves new tickets' worktrees, scratch folders and base-test folders to another drive, such as a Windows Dev Drive; the database, attachments and settings stay in the data home.

**The tray.** **When I close the window**, in Settings under **Window and tray**, has three choices. **Keep Mainbus running in the tray** (**in the Dock** on macOS; **Keep Mainbus running, minimized** on Linux) always hides the window. **Keep running until agents finish, then quit** (the default) hides it while agents are working or queued, quits once none has been for 30 seconds, and quits at once if none is. **Quit Mainbus** quits. The first time the window is hidden, a notification says so. Quit from the tray icon's menu to stop everything.

**macOS and Linux (work in progress).** These are the from-source steps; to install a release, see [Install with npm](#install-with-npm).

**macOS (from source).** The build is for Apple silicon (arm64) only and is ad-hoc signed, so it runs on the Mac that built it. `pnpm build:stable` builds and installs it under `~/Library/Application Support/Mainbus`, and `pnpm run run:stable` starts it. The `mainbus` CLI launcher is installed in `bin` there (see "Let other agents file tickets"). Run these from your own terminal, not from an agent. A signed, notarized build is made by the Release workflow; see [docs/release.md](docs/release.md) and [docs/release-macos.md](docs/release-macos.md).

**Linux (from source).** On Ubuntu 24.04, AppArmor blocks Electron's sandbox when it runs from `node_modules`. Run `sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0`, or `sudo chown root node_modules/electron/dist/chrome-sandbox && sudo chmod 4755 node_modules/electron/dist/chrome-sandbox`. Here, where the choice above would hide the window, it is minimized instead, so it stays in the taskbar or dock; close it from there again to quit. The launcher badge shows only with a matching `app.mainbus.desktop` file in `~/.local/share/applications`.

**Linux packages (work in progress).** These are built locally, not released. Build with `pnpm build && pnpm exec electron-builder --linux`. That gives `dist/mainbus_<version>_amd64.deb` and an AppImage. Install the deb with `sudo apt install ./dist/mainbus_*.deb`, then start Mainbus from the app menu or with `mainbus-app`. `mainbus` is the CLI, in any terminal. The deb sets up the Chromium sandbox, including on Ubuntu 24.04. The AppImage needs libfuse2 (`libfuse2t64` on Ubuntu 24.04) and unprivileged user namespaces, which Ubuntu 24.04's AppArmor blocks, so prefer the deb there. Never run Mainbus with `--no-sandbox`.

**Notifications and the Start Menu shortcut.** The packaged build (the stable build) keeps a Start Menu shortcut so Windows will show Mainbus's notifications. Development runs, tests and any run with `MAINBUS_HOME` set don't create one.

#### The stable build

To work on Mainbus with Mainbus, run a built copy rather than the dev server, so merging a branch doesn't reload the app that is driving the agents:

```bash
pnpm build:stable
pnpm run run:stable
```

`build:stable` installs the build under `%LOCALAPPDATA%\Mainbus\app`, keeps the three newest builds, and installs the `mainbus` CLI launcher in `%LOCALAPPDATA%\Mainbus\bin`. To go back to the build before the current one, run `scripts\run-stable.ps1 -Previous`.

### Let other agents file tickets

Agents on this machine can file tickets on the running board. **Settings > Agents > Connect agents** shows the lines to copy for Claude Code, Codex and GitHub Copilot.

With Mainbus installed globally from npm, the MCP server is `mainbus mcp`:

```sh
claude mcp add --scope user mainbus -- cmd /c mainbus mcp    # Windows
claude mcp add --scope user mainbus -- mainbus mcp           # macOS and Linux
mainbus ticket list --column review                          # or use the CLI directly
```

With a stable build from source running, register its MCP server instead (PowerShell):

```powershell
claude mcp add --scope user mainbus -- "$env:LOCALAPPDATA\Mainbus\bin\mainbus.cmd" mcp
```

Or use the CLI directly:

```powershell
$mainbus = "$env:LOCALAPPDATA\Mainbus\bin\mainbus.cmd"
& $mainbus ticket create --json ticket.json
& $mainbus ticket list --column review
& $mainbus ticket show 12
```

On macOS (zsh or bash):

```bash
claude mcp add --scope user mainbus -- "$HOME/Library/Application Support/Mainbus/bin/mainbus" mcp

mainbus="$HOME/Library/Application Support/Mainbus/bin/mainbus"
"$mainbus" ticket create --json ticket.json
"$mainbus" ticket list --column review
"$mainbus" ticket show 12
```

## Testing

```bash
pnpm typecheck
pnpm test
pnpm e2e
```

- **Unit tests** (Vitest) cover the engine, the permission guard and shell parser, the stuck detector's rules, restart recovery, the concurrency queue, the CLI and intake protocol, and the React components, which are also checked with axe for accessibility. The SDK message normalizer is tested against messages recorded from real sessions during the spike.
- **End-to-end tests** (Playwright for Electron) build the app and drive it against throwaway repositories and a temporary data home. A scripted fake agent runtime asks questions, requests permissions, hands off and loops on a failing command, so the full flow runs without calling a model. A fake clock moves time forward for holds, deferred decisions, usage-limit resets and the stuck detector. Further ones cover the whole app: a keyboard-only run of the core flow, an axe pass over every screen, and the artboard tests, which reproduce each wireframe artboard and save screenshots to `test-results/artboards/`.
- **By hand:** [the M5 stuck-recovery scenario](docs/manual/m5-stuck-recovery-by-hand.md) runs the same detect, redirect and replace sequence against a real `claude` agent.

## Project layout

```
src/
  engine/         the app's core, a plain Node module behind a typed command/event API
    runtime/      AgentRuntime: the Agent SDK adapter and the scripted fake
    runner/       runs tickets through their lineup, handoffs, decisions, unattended mode, the concurrency queue, usage limits and restart recovery
    orchestrator/ the orchestrator session, its tools, prompt and wake queue
    proposals/    proposal kinds the user confirms: create, start, stop, pause, skip, hold, set owner, answer, redirect, replace, promote, update from main, merge
    attachments/  images on tickets and in the orchestrator, stored in the data folder
    holds/        holds, deferred decisions and the clock that releases them
    stuck/        the stuck detector, its rules and the recovery ladder
    processes/    ends the processes an agent leaves running
    permissions/  the guard, shell parsing and allow-rule policy
    roles/        role prompts, the role protocol and launch hardening
    git/          worktrees, branches, pull requests and merging
    freshness/    how far a ticket's branch is behind the base, and updating it from main
    baseline/     test health of the base branch (Developer features)
    archive/      archiving old Done tickets
    time/         where a ticket's time went, for Insights and the orchestrator
    updates/      the check for a newer release
    voice/        the speech models for dictation
    setup/        a workspace's setup command
    ticketFolders/ where ticket folders live
    intake/       the named-pipe server behind the CLI and MCP server
    state/        what each ticket is doing now, the lineup strip and the rail's counts
    tickets/      ticket validation, edits, run settings and making a ticket from a report
    store/, db/   SQLite through node:sqlite and Drizzle, with migrations
  main/           Electron main process
    tray/         the tray, its close behaviour, notifications and the Start Menu shortcut
  preload/        the bridge between the renderer and the engine
  renderer/       React UI built from Mantine components: board, ticket, thread, orchestrator, workspace, settings (Mainbus settings and themes), Insights, Finished tickets, setup and attachments
  shared/         types and pure rules shared by the engine and the renderer
  cli/            the mainbus CLI and MCP server
e2e/              Playwright end-to-end tests and fake-runtime scripts
site/             the marketing site for mainbus.app: static HTML and CSS, and its hosting notes
                  (site/docs/ is the built user guide, which git ignores)
scripts/site/     the site's demo board, screenshot script (pnpm site:screenshots) and checks (pnpm site:check)
docs/             design, spike results, roadmap, plans, proposals and manual test runs
  guide/          the user guide, a VitePress package with its own lockfile (pnpm docs:dev)
```

One of the plans, [options for sharing tickets between computers](docs/superpowers/plans/2026-11-06-ticket-sharing-options.md), is a proposal, not work in progress.

## Acknowledgements

Mainbus grew out of using [firstmate](https://github.com/kunchenguid/firstmate), a terminal-based setup where an orchestrator agent supervises coding agents. Its orchestrator and its approach to durability are the main reference for Mainbus's design. Appendix B of the design document lists what was borrowed and what was left out.

## License

Mainbus is released under the [MIT License](LICENSE). Copyright © 2026 artjumble.

Night Owl and Light Owl theme colours by Sarah Drasner (MIT), from [Night Owl for VS Code](https://github.com/sdras/night-owl-vscode-theme).

Its dependencies keep their own licenses. The Claude Agent SDK, in particular, is covered by Anthropic's terms rather than MIT, and Mainbus doesn't include Claude Code itself: each user installs it and signs in to it.
