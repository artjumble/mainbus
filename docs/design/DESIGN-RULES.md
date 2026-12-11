# Mainbus UI design rules

Read this before adding or changing any screen, control, label or setting. Each rule has a short reason so you can apply it to cases not listed. For the screens themselves see `REDESIGN-SPEC.md`; for the meaning of terms see its glossary.

When a change cannot follow a rule, say so in the ticket's hand-off and in the PR, with the reason.

## Decisions (2026-12-09)

These owner decisions amend the rules below:

- **Rule 1:** a human-owned ticket that would be in Needs you shows in In progress; the inbox holds agent requests only.
- **Rule 11:** the orchestrator panel is shown by default and never hidden automatically, and the user can collapse it.
- **Rule 12:** the workspace rail keeps expanding on hover, with the spec's tiles, badges and tooltips.
- **Rule 16:** the minimum window is 1280 x 800, limited to the screen's usable area on a smaller screen.
- **Rule 27:** a short description shows under the label; a longer one goes in a tooltip on a labeled info button. This is the one allowed hover-help exception; rule 20 is about choices and is unchanged.

## A. Attention

1. **Needs you means an agent is blocked on the user.** Only permission prompts, questions and stuck-agent suggestions go there. Review, failures and notices do not, and neither does a human-owned ticket (it shows in In progress; decision, 2026-12-09). _Waiting on the user is the largest share of ticket time._
2. **Orange is reserved for Needs you.** Do not use the attention colour for warnings, errors, highlights or decoration. _If orange can mean anything else, the user stops trusting it._
3. **Answer where you see it.** Anything that asks the user for a decision shows its full content (the full command, the full question, the suggested message) and its answer buttons on the card itself. Never truncate the thing being decided behind an "Answer" click.
4. **One request, at most two places:** the board's Needs you inbox and the ticket's conversation. Other surfaces (orchestrator panel, rail, OS notifications) point to it with a count or a link; they do not repeat the card.
5. **Every count of waiting items is the same number everywhere** (inbox heading, rail badge, panel pointer, tray, dock badge).

## B. Actions

6. **One primary button per area.** A screen region has at most one filled-blue button: the most likely next step for the current state. A second, outlined button is allowed when there are two common next steps. Everything else goes in a **More** menu.
7. **Actions depend on state.** Show only actions that are valid now. Hide, rather than disable, actions that cannot apply in this state; disable (with a reason on hover) only when the action is valid but temporarily blocked.
8. **Destructive actions go last**, in red, below a divider, and confirm with a dialog that names what will happen.
9. **Labels say what happens.** Use a verb plus object: "Make a ticket from this report", not "Promote". If a short label is still ambiguous, add a one-line muted explanation under it in menus, or put the concrete value in it: "Re-run setup (pnpm install)".
10. **Name who receives a message.** Every message box says who gets it and what it triggers: "Reply to the Investigator (starts run 3)". The orchestrator box sits only in the orchestrator panel.

## C. Layout

11. **The orchestrator panel is shown by default** on every main screen, and is never hidden automatically. The user can collapse it (decision, 2026-12-09). Make room elsewhere; never move it into a drawer.
12. **Frame:** workspace rail (64 px), main area, orchestrator panel. New screens use this frame. The rail keeps expanding on hover to show full names (decision, 2026-12-09).
13. **Filter row:** every list or board has a filter row directly under the page title, in this order: search, All / Mine / Agents', then other filters as dropdown chips, then the date filter last. A label that describes a range (dates, counts) must have a matching filter.
14. **Views are tabs, filters are chips.** Switching between different sets of things (On the board / Archived / All; Outcome / Conversation) uses tabs under the title. Narrowing a set uses the filter row.
15. **Space follows content.** Empty sections shrink to a one-line state with a hint; they do not keep full size. Board lanes are the exception for height: all lanes are the same height and scroll on their own (2026-12-11), so an empty lane stays a narrow 120 px track with its hint at the top but runs the board's full height as a drop target.
16. **Works at 1280 x 800** (the app's minimum window, or the screen's usable area if smaller) with the panel open: no clipped text, no overlapping controls, no horizontal page scroll (board lanes excepted). Check at that size and at a large size.

## D. Information

17. **Don't repeat what the container says.** No status chip that restates the lane or tab ("Not started" in Backlog).
18. **Card meta line:** `#id · Kind` plus at most one state phrase, in that order. Use colour for the state phrase only when it is Needs you (orange), human-owned (purple) or a positive result (green).
19. **Progressive disclosure:** a form shows the required fields and the most common choice; everything optional sits under "More options", with chips that show which options have values.
20. **Help text describes the selected option**, never an unselected one, and stays visible (no hover-only help for choices).
21. **Analytics live in Insights**, not in settings or on work screens. Work screens may show one summary number that links there (e.g. "Usage and time $3.43 · 6 min").
22. **Fold machine detail.** Tool calls, raw JSON, logs and per-call approvals are folded into one summary row per turn ("Worked 9s · read 2 files, searched code") with details on expand. The answer or result comes first.
23. **References are links.** `#numbers`, PRs, branches and file paths are always clickable; created tickets render as cards.
24. **Sample text in mockups is sample.** Never ship placeholder numbers or copy from the mockups.

## E. Settings

25. **Save on change.** No per-field Save buttons. Text fields save on blur; show a small "Saved" note.
26. **Put a setting where its scope is:** app-wide under Mainbus, per-workspace under This workspace. A setting that affects all workspaces never lives on a workspace page.
27. **Each setting has a one-line description of its effect** under the label, not only behind a "?". A description longer than about one line at the settings width goes in a tooltip on a labeled info button (accessible name; keyboard focus shows it) (decision, 2026-12-09).

## F. Visual

28. **Use semantic tokens** (bg, surface, border, text, text-muted, primary, link, attention, success, human, danger). No raw hex in components. Every token has a dark and a light value; check both themes.
29. **Contrast:** body and meta text at least 4.5:1 against its background, including muted 12 px text and text on dimmed (blocked) cards.
30. **Type scale:** page title 22 px bold; section heading 15 px bold; body 14 px; meta and help 12-13 px. Uppercase only for short labels inside cards (e.g. `PERMISSION · #241`), never for headings of lanes or sections.
31. **Targets:** buttons and clickable rows are at least 32 px tall, 44 px for primary actions and anything in Needs you.
32. **Icons** are simple stroke icons with a text label or an accessible name; no emoji.

## G. Accessibility and input

33. Real buttons, links and inputs; icon-only controls have an accessible name. A removed visible label keeps an accessible name (e.g. the orchestrator input is named "Message the orchestrator").
34. Everything works by keyboard. Shortcuts: Ctrl+K search, Ctrl+J orchestrator input. Shortcuts are shown in a placeholder or tooltip, not in a separate label.
35. Status is never shown by colour alone: pair it with text or an icon (lock for blocked, check for done).

## Checklist for a UI change

- [ ] Which rule(s) above does this touch? Any broken? Say why in the PR.
- [ ] Only one primary button per area; other actions in More.
- [ ] New labels say what happens; glossary terms used as defined.
- [ ] No new place where a Needs you request is repeated; counts consistent.
- [ ] Empty, loading, error and many-items states designed.
- [ ] Works at 1280 x 800 with the orchestrator panel open, in dark and light themes.
- [ ] Keyboard and screen-reader names checked.
