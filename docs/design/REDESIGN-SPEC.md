# Mainbus UI redesign: implementation spec

Status: proposal, agreed in review with the owner on 2026-12-09. Not yet built.
Companion files: `DESIGN-RULES.md` (rules every future UI change follows) and `mockups/` (a PNG and a static HTML export of each screen).

The mockups use sample data and the dark Night Owl theme. They show layout, hierarchy and wording, not exact pixels. Where this spec and a mockup disagree, this spec wins.

## Decisions (2026-12-09)

The owner decided these after the first review. They win over the text below where they differ, and each is also marked where it applies.

1. **Minimum window 1280 x 800** (section 3, rule 16). The app enforces it, but never more than the screen's usable area: on a smaller screen the minimum is the usable area.
2. **A human-owned ticket that would be in Needs you shows in In progress**, meta `Yours to do` (section 2 glossary, section 4, rule 1). The inbox holds agent requests only.
3. **A setting's description** shows under its label when short (about one line at the settings width). A longer one goes in a tooltip on a labeled info button (section 8, rule 27).
4. **The orchestrator panel stays collapsible** (section 3, rule 11): shown by default on every main screen, never hidden automatically.
5. **The workspace rail keeps expanding on hover** to show full names (section 3), with the spec's 40 px tiles, selection ring, count badges and tooltips.

## 1. Why

- The app's own "Where time goes" (Workspace settings, last 10 tickets) shows about 19.5 of 35 hours spent **waiting on the user**: permissions 9 h 19 min, questions 10 h 12 min. The main goal is to make anything an agent is waiting on impossible to miss and quick to answer.
- Screens had grown by adding controls at equal weight: eight ticket actions, eleven new-ticket fields, one long settings scroll, three copies of each permission prompt.

## 2. Glossary (use these meanings exactly)

| Term                           | Meaning                                                                                                                                                                                                                                                                                              |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Needs you                      | An agent is blocked waiting on the user's feedback: a permission prompt, a question, or a stuck-agent suggestion from the orchestrator. **Ready for review is not Needs you.** A human-owned ticket is not an agent request, so it never shows here: it shows in In progress (decision, 2026-12-09). |
| Unattended                     | A workspace mode that (a) starts Ready tickets automatically, up to "Unattended: tickets at once", and (b) auto-approves lower-risk permission prompts.                                                                                                                                              |
| Orchestrator focus             | The selected workspace. The orchestrator always sees all workspaces; focus only sets the default for new tickets and bare `#numbers`.                                                                                                                                                                |
| Lineup                         | The ordered roles that work a ticket (Planner, Implementer, Reviewer; Investigator for investigations).                                                                                                                                                                                              |
| Own run settings               | The ticket has saved run settings (from Run settings or a preset) instead of the workspace lineup defaults. Shows the preset's name when there is one.                                                                                                                                               |
| Hold (don't start)             | Unattended and the orchestrator's start proposals skip the ticket until a date or until released. Does not stop a running agent.                                                                                                                                                                     |
| Make a ticket from this report | (Was "Promote".) Turns a finished investigation's report into a change ticket in Ready with the report attached; the investigation moves to Done.                                                                                                                                                    |
| Finished                       | Done and archived tickets, shown in one view.                                                                                                                                                                                                                                                        |

## 3. App frame (all main screens)

Three columns, left to right:

1. **Workspace rail**, 64 px: a 40 px tile per workspace (short label, colour), a ring on the selected one, an orange count badge when it has Needs you items. Bottom: Add workspace, Insights, Settings (text labels under icons). Tooltip on hover shows the full name and state. The rail keeps expanding on hover to show full names (decision, 2026-12-09).
2. **Main area**, fluid.
3. **Orchestrator panel**, about 340 px, **shown by default** (owner requirement). Resizable (keep the existing 44 px resize handle, #213). It stays collapsible by the user, and is never hidden automatically (decision, 2026-12-09).

Minimum window is 1280 x 800, enforced by the app and limited to the screen's usable area on a smaller screen (decision, 2026-12-09; there were small-screen overlap bugs, #209). At that size the main area is about 870 px wide: every layout below must work at 870 px without horizontal scroll, except the board lanes, which may scroll sideways.

## 4. Board (`mockups/01-board.png`, `02-needs-you-empty.png`)

**Header, row 1:** workspace name (22 px bold) and path (12 px muted) on the left. On the right: fleet text `0 working · 0 idle` (muted, plain text, not buttons), the Unattended switch with a second line "Starts Ready tickets, approves low-risk prompts", and the primary **New ticket** button.

**Header, row 2 (filter row):** search box first (`Search tickets (Ctrl+K)`, about 280 px), then the **All / Mine / Agents'** segmented switch, then any future filters. Search filters the board and, as today, offers a link to matching archived tickets. The filter row sits in the same place on every list screen (see Finished).

**Needs you inbox**, a full-width band under the header:

- Heading `Needs you · N` in orange, with a muted line "Agents waiting on your answer".
- Cards in a 3-column grid (2 at narrow widths), oldest first. Each card: a label line `KIND · #id · Role · age` (orange, 12 px semibold), one line of context naming the ticket, then the actions. All actions fit on one row.
    - **Permission:** the full command in a monospace box (single line, ellipsis, full text on hover/expand). Buttons: **Allow once** (primary), **Always allow here**, **Deny**. **Later** is a small text button on the label line.
    - **Question:** the question text; one button per offered answer, then **Reply…**.
    - **Looks stuck:** what the agent is doing wrong, the orchestrator's suggested message in quotes, then **Send it** (primary), **Edit first**, **Ignore**. (Replaces Confirm / Override / Reject.)
- Clicking a card's ticket number opens the ticket.
- **Empty state:** the band shrinks to one 40 px line with a soft success tint (`--mainbus-success-subtle` background, `--mainbus-success-border` border) so it reads as all clear without shouting: a check in a small filled success circle, "Nothing needs you", muted summary ("2 agents working · Unattended approved 3 low-risk prompts in the last hour"), and a **See what was approved** link on the right. When an item arrives the line expands to the card row.

**Lanes:** Backlog, Ready, In progress, Review. There is **no Needs you lane and no Done lane**.

- Lanes are equal height, filling the board below the header and filter rows down to the bottom of the window, and each lane's list scrolls on its own with the lane title fixed at the top (the user's decision of 2026-12-11, so a card can be dragged to any lane after scrolling a long one). The board itself doesn't scroll vertically. An empty lane is a narrow track of about 120 px with a one-line hint at the top ("Drop a ticket here to queue it"), still full height as a drop target.
- Backlog is a single column of cards; show the first ~5 and "Show N more" (which scrolls inside the lane).
- Review ends with a link `Done 14 · Archive 204` that opens Finished.

**Ticket cards:** title first (14 px, up to 2 lines), then one meta line (12 px): `#id · Kind` plus at most one state phrase.

- No "Not started" chip: the lane already says it.
- Blocked: dashed border, darker fill, lock icon, `#145 · Waits on #225`. Title stays readable (not dimmed below 4.5:1).
- Human-owned: `#225 · Yours to do` in the purple accent. A human-owned ticket that would be in Needs you stays in In progress with this meta (decision, 2026-12-09).
- Waiting on the user: orange border and orange meta (`#241 · Waiting for your permission`, `#139 · Planner asking you`, `#150 · Stuck, asking you`).
- Review: `#237 · Investigate · PR #217` with the PR as a link.

## 5. Ticket page (`mockups/03-ticket.png`)

One page serves every state; only the header actions, status tag and default tab change.

**Header:** back link, title (22 px, may wrap), then a meta line: status tag, `#id`, kind, run settings name ("Own run settings" or the preset), PR link, last hand-off time. Remove "Source: Local" (dead fixed text in `TicketView.tsx`).

**Actions: one primary, at most one secondary, the rest in More.**

| State                 | Primary                                  | Secondary                      | More menu                                                                 |
| --------------------- | ---------------------------------------- | ------------------------------ | ------------------------------------------------------------------------- |
| Backlog / Ready       | Start                                    | Run settings…                  | Move to…, Hold (don't start)…, Delete…                                    |
| Running               | Stop                                     | (none)                         | Skip to next role, Replace…, Run settings…, Move to…, Hold (don't start)… |
| Waiting on you        | the inbox actions inline in Conversation | Stop                           | as Running                                                                |
| Review, change        | Merge PR                                 | (none)                         | Re-run setup (`<setup command>`), Run settings…, Move to…, Hold…, Delete… |
| Review, investigation | Merge report PR                          | Make a ticket from this report | as above                                                                  |

Menu items carry a one-line muted explanation where the label alone is unclear (Re-run setup: "Only while no agent is working"; Hold: "Unattended and the orchestrator skip it"). Destructive items are last, red, below a divider. "Re-run setup" shows the real command and only appears when the workspace has a setup command and no agent is working.

**Lineup stepper** stays (Planner → Implementer → Reviewer with each role's state).

**Tabs:** Outcome · Conversation (`N runs`) · Brief · Usage and time (`$3.43 · 6 min`).

- Default tab: **Conversation** while a run is active or waiting; **Outcome** once the last role has handed off.
- **Outcome:** hand-off summary card; acceptance criteria each with a verdict tag (Met / Partly / Not met / Not checked) set by the reviewing role, with a short reason; a folded summary of the last run ("read 6 files · fetched 4 pages · ran 5 commands · low-risk prompts approved by Unattended", link to Conversation); the reply box.
- **Conversation:** tool calls grouped per turn ("Read 6 files, fetched 4 pages"), expandable. "Allowed by unattended mode" becomes a small badge on the group, not a line per call. Permission prompts appear inline here with the same buttons as the inbox.
- **Brief:** Your words (with Add to your words), Spec (read view, Edit button), acceptance criteria editing, attachments, labels, blocked by, branch.
- **Usage and time:** today's usage, time bars, longest commands and activity timeline, unchanged in content.
- Right side column (on Outcome and Conversation): compact Brief summary (Your words, Spec excerpt, Lineup, Branch, Labels, Created by, Blocked by).

**Two message boxes, clearly named:** the ticket box says who receives it and what happens: "Reply to the Investigator (starts run 3)". The orchestrator box stays in its panel.

## 6. Orchestrator panel (all screens)

- Header: "Orchestrator", model and effort on the right, a `Focus: <workspace>` chip. No explanation text, no fleet line (fleet moved to the board header).
- When Needs you has items and the user is not on the board, one orange line: "N waiting in Needs you · answer them there" linking to the board. **No full permission cards in the panel.**
- Chat:
    - Older history folds into "Earlier: N messages · summarized".
    - One ORCHESTRATOR label per turn, not per step. Tool steps fold into one row per reply: `▸ Worked 9s · read 2 files, searched code`. Expanded, steps read in words; raw tool input (JSON) sits behind a Details toggle.
    - Answers always show in full.
    - `#numbers` are links to tickets. Tickets the orchestrator creates render as clickable cards.
    - File paths render as chips (click to open/reveal); image files show a small preview.
    - Tables wider than the panel show their first columns and an "Open wide" button that opens them over the main area.
- Composer: 2-3 quick-prompt chips that depend on the screen (board: "What needs me?"; ticket: "Summarize this report", "Make follow-up tickets"), the input (placeholder only, accessible name "Message the orchestrator"), Send, Add images. Ctrl+J focuses the input from anywhere.

## 7. New ticket dialog (`mockups/04-new-ticket.png`)

- Title "New ticket in <workspace>".
- Two segmented switches side by side, each with its help text **for the selected option** always visible: Who does it (Agents / Me), What kind (Change / Investigate).
- Title (required), In your words (required, "Kept exactly as you write it. Agents read this first.").
- **More options** (collapsed): Spec, Acceptance criteria, Labels, Run preset, Blocked by, Images, Column. When collapsed, show a chip per option; chips with a value are highlighted (e.g. "Blocked by #149").
- Footer: "Tip: or just describe it to the orchestrator" on the left; **Create** and **Create and start** (primary) on the right. Create and start is hidden when Who does it = Me.

## 8. Settings (`mockups/05-settings.png`)

One Settings window (replaces the separate header-gear Workspace settings and bottom-left Mainbus settings) with a side menu:

- **Mainbus:** Appearance, Orchestrator, Voice input, Ticket folders, Window and tray (move "When I close the window" here; it is an app setting).
- **This workspace · <name>:** General (base branch, name tag, colour, agents at once, Unattended: tickets at once, archive after), Lineup, Setup and tests, Permissions.
- Every field **saves on change** (text fields on blur) with a small "Saved" note by the page title. Remove the per-field Save buttons (Save base branch, Save label, Save setup, Save test commands).
- Each setting's description shows under its label when short (about one line at the settings width). A longer one goes in a tooltip on a labeled info button: it has an accessible name, and keyboard focus shows the tooltip. This is the one allowed exception to "no hover-only help" (decision, 2026-12-09).
- Permissions ("Always allowed in this workspace") becomes a searchable table grouped by tool with remove per row, and a filter for one-off exact commands.
- Usage, cost, Where time goes, Longest commands and base-branch test health move to a new **Insights** view (rail button), per workspace with an all-workspaces total. Export CSV goes with them.

## 9. Finished (`mockups/06-finished.png`)

Replaces the Done lane and the Archive page.

- Title "Finished tickets", back link to the board.
- Tabs: On the board (N) · Archived (N) · All.
- Filter row in the same place as the board's: search, All / Mine / Agents', Outcome, Kind, Label, **Finished: any time** (any time, last 7 days, last 30 days, pick dates).
- Muted note: "Archived tickets still count as done for blockers and usage".
- Groups by the month the ticket finished ("Finished in November 2026").
- Row: checkbox, outcome tag (Done green / Won't do grey), `#id title`, labels as muted text, PR link (or "no PR"), finished date, Restore (on hover/focus only).
- Selecting rows shows a bar: "N selected · Restore to board · Clear".

## 10. Theme

Night Owl dark is drawn; the same layout must work in the light theme. Use semantic tokens, never raw hex in components. Values used in the mockups (dark):

| Token          | Dark                                       | Use                                                                                                                                                                                                |
| -------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bg             | #011627                                    | app background                                                                                                                                                                                     |
| surface        | #0b2942                                    | cards, inputs                                                                                                                                                                                      |
| surface-sunken | #06203a                                    | lanes, filter groups                                                                                                                                                                               |
| border         | #1d4466                                    | card and input borders                                                                                                                                                                             |
| text           | #d6deeb                                    | body                                                                                                                                                                                               |
| text-strong    | #ffffff                                    | titles                                                                                                                                                                                             |
| text-muted     | #8ca6bc                                    | meta, help. The mockups draw #8aa1b8, which is only 4.37:1 on a hovered row (#1d3b53), below rule 29; #8ca6bc is Night Owl's adjusted dimmed text already in the app (deviation for rule 29, #238) |
| primary        | #2563eb                                    | the one primary button per area. The mockups draw #3b82f6, but white text on it is only 3.7:1; #2563eb gives 5.2:1                                                                                 |
| link           | #82aaff                                    | links and text buttons                                                                                                                                                                             |
| attention      | #f6c69a text, #8a5a32 border, #3a2416 fill | Needs you only                                                                                                                                                                                     |
| success        | #addb67                                    | Met, Done, positive status                                                                                                                                                                         |
| human          | #c792ea                                    | human-owned tickets                                                                                                                                                                                |
| danger         | #ff8f8f                                    | destructive menu items                                                                                                                                                                             |

The tokens live in `src/renderer/src/theme.ts` as `tokens` for every theme (dark and light), and as `--mainbus-<token>` CSS variables (`--mainbus-text-muted`, `--mainbus-attention-text`, `--mainbus-attention-border`, `--mainbus-attention-fill`, and so on). `theme.test.ts` checks their contrast (rule 29).

## 11. Build order (each phase shippable on its own)

1. **Wording and quick wins:** renames from the glossary, remove Source: Local, remove "Not started" chips, card meta line, blocked-card style, More menu on the ticket page with one primary action. Acceptance: no screen shows Promote, Custom run, Source: Local or Run setup again.
2. **Needs you inbox:** inbox band and empty state on the board; remove the Needs you lane; orchestrator panel shows the one-line pointer instead of full cards; Looks stuck card with Send it / Edit first / Ignore. Acceptance: a permission prompt can be answered from the board without opening the ticket or scrolling the panel, and appears in exactly two places (inbox, ticket conversation).
3. **Board layout:** header rows and filter row, equal-height lanes, Done link, workspace rail tiles and badges, fleet text.
4. **Ticket page tabs:** Outcome / Conversation / Brief / Usage and time, state-dependent default tab, grouped tool calls, criteria verdicts, named reply box.
5. **Orchestrator chat:** folded work rows, single label per turn, summarized history, ticket cards and links, file chips, wide tables, quick prompts, Ctrl+J.
6. **New ticket dialog.**
7. **Finished view** (with date filter), then remove the Archive page.
8. **Settings window and Insights view.**

For each phase, add or update e2e tests for the changed screens at 1280 x 800 and at a large size, in both themes.

## 12. Open items

- Verdicts on acceptance criteria assume the reviewing role can report per-criterion results; if it cannot yet, show "Not checked" and plan that engine change separately.
- "See what was approved" needs a log of Unattended auto-approvals; confirm one exists.
- Insights is new; its exact layout is not designed yet beyond "the analytics moved out of settings".
