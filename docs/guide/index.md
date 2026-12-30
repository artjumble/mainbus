---
description: Mainbus is a local desktop app that runs Claude Code agents against a ticket board, from your ticket to a reviewed branch.
---

# What Mainbus is

Mainbus is a desktop app that runs Claude Code agents from a ticket board. You write a ticket that says what you want changed. One agent plans the change, a second writes it on its own git branch, and a third reviews it. You answer their questions along the way and decide whether to merge the result.

It's for one person working on their own machine. The board, the agents' folders and the record of what they did are all on your computer, and the agents run through the Claude Code you already have installed and signed in to. Each ticket runs several agents on your own Claude account, so it counts toward your usage there.

![The board of a workspace called acme-web. A question and a permission request wait under Needs you, above the lanes Backlog, Ready, In progress and Review. The orchestrator panel is on the right.](./img/board.webp)

## How a ticket travels

1. **Backlog.** A new ticket lands here. Nothing happens to it until it's started.
2. **Ready.** An optional queue for tickets you want done next.
3. **In progress.** The agents work, one after the other: the Planner, the Implementer, then the Reviewer. If the Reviewer finds a problem, it sends the ticket back to be fixed.
4. **Review.** The agents have finished. The ticket waits here for you to read the result and merge it.
5. **Done.** You've finished with the ticket. It leaves the board, and a link under **Review** opens the finished ones.

When an agent needs an answer or your permission, a card appears in **Needs you**, above the lanes. That agent waits until you respond. Agents on other tickets carry on.

## What stays your decision

- **What gets worked on.** Agents start on a ticket when you start it. If you'd rather have Mainbus start the tickets in Ready for you, turn on **Unattended** at the top of the board. It's off until you do.
- **What you meant.** Agents are told to do what your ticket says and no more, and to ask you about anything beyond it.
- **Commands.** Agents can read, edit, move and delete files in the ticket's own folder without asking. For most other things, such as running your tests, they need your permission, which you can give once or, for many commands, from then on.
- **How much Unattended may do.** With **Unattended** on, Mainbus also approves most requests for you, including installs, scripts and commands it can't check. It still asks when it can see that a command would read a credential file. It also asks when it can see a push or a write outside the ticket's folder, unless you've always allowed that exact command. It can't see what a script does once it runs, and it doesn't recognize every command that does these things, so turn this on only for projects you trust. Read [Permissions and the guard](./safety/permissions.md) first.
- **Merging.** Mainbus merges a branch only when you confirm it. Agents are told not to merge, but Mainbus doesn't block every git command that could change your branches.

## What you need

- A Windows PC (x64), a Mac with Apple silicon, or a Linux PC (x64)
- Node.js 22 or later, Git, and Claude Code, signed in
- A project in a folder on your computer. If it isn't a git repository yet, Mainbus can set that up.

## Where to go next

- [Install](./start/install.md) gets Mainbus running.
- [Your first ticket](./start/first-ticket.md) takes one small change from ticket to merge.
- [Core concepts](./start/concepts.md) explains the words you'll see in the app.
- [Writing a good ticket](./tickets/writing.md), [Answering agents](./tickets/answering.md) and [Reviewing and merging](./tickets/review-and-merge.md) are for when you're up and running.
- [Permissions and the guard](./safety/permissions.md) says what agents can do on your computer, and what to know before you turn on **Unattended**.
- [Troubleshooting](./help/troubleshooting.md) is for when something doesn't work.
