# Mainbus UI redesign: handoff for agents

- `REDESIGN-SPEC.md`: what to build, screen by screen, with a glossary, theme tokens and a build order in eight phases.
- `DESIGN-RULES.md`: rules every future UI change follows, with a PR checklist.
- `mockups/`: one PNG and one static HTML export per screen (sample data, dark theme). Open the HTML in a browser to inspect sizes and colours.
  - `01-board` board with the Needs you inbox
  - `02-needs-you-empty` the inbox when nothing is waiting
  - `03-ticket` ticket page (finished investigation, More menu open)
  - `04-new-ticket` new ticket dialog
  - `05-settings` single settings window
  - `06-finished` Done and Archive in one view

Suggested placement in the mainbus repo: `docs/design/` (this folder as is), with one line in `CLAUDE.md` such as:

> Before any UI change, read `docs/design/DESIGN-RULES.md`; for the redesign, follow `docs/design/REDESIGN-SPEC.md` and its mockups.

The interactive design canvas with review notes: https://claude.ai/artifact/8zMf4QQampdZej4iVfbWh6 (private to the owner; agents should use the files here).
