---
description: "What the words in Mainbus mean: workspace, ticket, lanes, Needs you, branch and worktree, role, lineup, handoff and orchestrator."
---

# Core concepts

Short definitions of the words Mainbus uses. To see them in action, follow [Your first ticket](./first-ticket.md).

## Workspace

One project: a git repository on your computer, with its own board and settings. The bar on the left lists your workspaces. Removing one from Mainbus doesn't delete the repository.

Each workspace has a *base branch*, usually `main`. New work starts from it and merges back into it.

## Ticket

One piece of work, with a title and a description in your words. Agents treat your words as the measure of whether the work is right, and Mainbus keeps them exactly as you wrote them.

There are two kinds:

- **Change** ends with a branch to merge. This is the usual kind.
- **Investigate** ends with a written report. Use it when you want an answer, not a code change.

[Writing a good ticket](../tickets/writing.md) covers what to put in one.

A ticket can also be yours to do. Choose **Me** under **Who does it**, and no agent works on it.

## Lanes

The columns of the board. They show how far each ticket has come.

| Lane | What's in it |
|---|---|
| **Backlog** | New tickets. |
| **Ready** | Tickets queued to be done next. They start by themselves only when **Unattended** is on. |
| **In progress** | Tickets that agents have started, including any that are waiting for you. |
| **Review** | Tickets the agents have finished, waiting for you to [read and merge](../tickets/review-and-merge.md). |

Finished tickets are in **Done**. It isn't a lane: open it from the link under **Review**.

## Needs you

The list above the lanes of what agents need from you, such as an answer to a question or permission to run a command. You can answer there or in the ticket itself, and you only need to do it once. [Answering agents](../tickets/answering.md) explains each kind of card.

Tickets that failed aren't in the list. They stay in **In progress**, marked [**Failed**](../help/troubleshooting.md#a-ticket-says-failed).

## Branch and worktree

Every ticket that agents work on gets its own git branch, named like `mainbus/12-fix-login-error`.

The agents work on it in a *worktree*, a separate folder where git has checked out that branch. The app calls it the ticket's folder. This lets several tickets be worked on at once without touching the files you have open. The worktree starts with only what's committed in git, so files such as `.env` and installed packages aren't in it.

When a ticket moves to **Done**, Mainbus removes the worktree and keeps the branch. If the worktree has changes that aren't committed, the ticket can't move to **Done** until they're committed or discarded.

## Role

The job an agent does on a ticket. A Change ticket has three to begin with:

| Role | What it does | Has file-editing tools |
|---|---|---|
| **Planner** | Reads the code and writes a plan. | No |
| **Implementer** | Makes the change, runs the related tests and commits. | Yes |
| **Reviewer** | Checks the change against your words and runs the full test suite. | No |

An Investigate ticket has one role, the **Investigator**, which doesn't have the editing tools either.

Roles without them are told not to change files, but they can still run commands. [Permissions and the guard](../safety/permissions.md) covers what agents can do without asking.

## Lineup

The roles that work on a ticket, in order. The strip at the top of a ticket shows its lineup and how far it has got. Each workspace has its own lineup, which you can change in **Settings**.

## Handoff

How one role passes the ticket to the next: it writes a summary of what it did and what the next role should know. The next role is a new agent, and starts from that summary and your words.

A role can also hand the ticket back, as the Reviewer does when it finds a problem. The last role's handoff moves the ticket to **Review**.

## Orchestrator

An assistant in the panel beside the board that sees all your workspaces. Ask it how things are going, or have it turn a rough idea into tickets.

It can add tickets to **Backlog**, edit tickets in **Backlog**, **Ready** or **Review**, and reorder **Backlog** and **Ready**. For anything more, such as starting an agent or merging, it shows you a proposal, and nothing happens until you confirm it. It can't edit your files.
