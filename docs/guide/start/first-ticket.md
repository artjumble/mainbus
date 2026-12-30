---
description: Take one small change from a ticket to a merged branch, with what to expect at each step.
---

# Your first ticket

You'll add a project to Mainbus, ask for one small change, and merge the result. You need Mainbus [installed and running](./install.md) and a project to try it on.

Pick a change you can describe in a sentence or two and check quickly: a clearer error message, a missing validation, a small bug you know how to reproduce.

## 1. Add your project

1. On the **Welcome to Mainbus** screen, select **+&nbsp;Add workspace**. If you already have a workspace, select **Add** in the bar on the left, then **Choose folder…** in the dialog.
2. Pick your project's folder. Choose one you trust: agents will read it and run its code.

What happens next depends on the folder:

- **A git repository with its main branch checked out** opens straight away.
- **A repository on another branch** shows the base branch Mainbus will use. This is the branch that new work starts from and merges into. Check it, then select **Add workspace**.
- **A folder without git, or without any commits,** shows **Set up git here**. Keep **Commit the folder's current files** selected, because agents only see committed files. Then select **Set up and add workspace**. Git needs to know your name and email for this; if it doesn't, Mainbus shows the commands to run.

If Mainbus says the project isn't on a branch, switch to one with `git switch` and add the folder again. If it asks you to confirm a base branch that isn't `main`, and that's the branch you want, select **Add anyway**.

You now have an empty board. The project on it is called a *workspace*.

## 2. Write the ticket

1. Select **New ticket**.
2. Give it a **Title**.
3. Under **In your words**, say what you want and how you'll know it's right. Every agent on the ticket reads this, and the last one reviews the work against it.
4. Leave the rest as it is. [Writing a good ticket](../tickets/writing.md) covers it when you need it.

![The New ticket dialog. The title is Show when a product is out of stock. In your words says that people only find out at checkout that something is sold out, and asks for the product page to say so.](../img/guide-new-ticket.webp)

## 3. Start it

Select **Create and start**. The dialog closes and the ticket appears in **In progress**. Select its card to open it.

If you chose **Create** instead, the ticket is in **Backlog**. Open it and select **Start**.

Mainbus makes a new branch for the ticket and a separate folder to work in, so the files you have open don't change. Three agents then work in turn:

1. The **Planner** reads your code and writes a plan. It's told not to change files, and doesn't have the editing tools.
2. The **Implementer** makes the change, runs the related tests and commits.
3. The **Reviewer** checks the change against what you asked for and runs the full test suite. It can send the ticket back to the Implementer.

The strip at the top of the ticket shows whose turn it is. **Conversation** shows what they're doing as they do it.

![A ticket about retrying failed payment webhooks. The strip shows that the Planner and Implementer have handed off and the Reviewer is working. Below it, the conversation shows the Reviewer sending the work back once, and the Implementer handing it over again.](../img/ticket-lineup.webp)

You don't have to watch: go back to the board if you like. For your first ticket, keep the window open so you see when an agent needs you. If you do close it, Mainbus normally keeps running while an agent is working or queued. Once the only agents left are waiting for you, it quits, and the work picks up when you next open it.

## 4. Answer when an agent asks

When an agent needs you, a card appears in **Needs you** at the top of the board. The agent waits until you respond. On a small ticket you may get no questions at all, but you'll probably get a permission request.

- **A question** comes with answers to choose from. Select one, or select **Reply…** to write your own and then **Send**.
- **A permission request** shows the command the agent wants to run. **Allow once** allows it this time. **Always allow here** also allows commands like it in this workspace from now on, which suits things such as your test command. It isn't offered for every request. **Deny** refuses it.

The agent carries on as soon as you respond. [Answering agents](../tickets/answering.md) says more about each choice, including how much **Always allow here** covers.

The ticket's folder starts with only the files in git, so installed packages aren't in it. If your project needs an install step, expect the Implementer to ask to run it.

## 5. Read the result

When the Reviewer is satisfied, the ticket moves to **Review**. Open it. The **Outcome** tab has the Reviewer's summary of what was done and checked.

Then look at the change itself. The branch is in your own repository, and its name is under **Branch** on the ticket. In a terminal in your project, with your names in place of these:

```sh
git diff main...mainbus/1-out-of-stock
```

If something isn't right:

1. Under **Your words** on the ticket, select **Add to your words**. Write what to change, then select **Add**. All three roles work to what's written there.
2. In the **Conversation** tab, write a short message in the box at the bottom, such as "See what I added", and select **Send**.

This starts a new run on the same branch, from the Planner on. The ticket comes back to **Review** when it's finished.

## 6. Merge it

1. Commit or stash any changes of your own in the project. New files count too, and `git stash -u` includes them. While your base branch is checked out, Mainbus won't merge over uncommitted changes.
2. On the ticket, select **Merge into main**. The button names your base branch, so yours may differ.
3. Read what the dialog says it will do, and leave **Move to Done afterwards** ticked.
4. Select **Merge**.

The change is now in your local branch. Mainbus doesn't push it, so push when you're ready. The ticket moves to **Done**, and its folder is removed. The ticket's branch is kept.

If the ticket's folder still has uncommitted changes, the merge happens but the ticket stays in **Review**. Commit them in that folder (`git worktree list` shows where it is), then merge again. That brings them into your base branch and moves the ticket to **Done**.

A few minutes later, you may see a suggestion for a follow-up ticket in the panel on the right. Nothing comes of it unless you confirm it.

If your base branch has changed since the ticket started, the dialog may say that the ticket's branch has to be updated first. Close it and select **Update from main**, which is on the ticket or in its **More** menu, then confirm. The Implementer brings the branch up to date, and then you can merge. [Reviewing and merging](../tickets/review-and-merge.md) covers this, pull requests and what else can get in the way.

## Next

[Core concepts](./concepts.md) explains the words you've met here, and a few you haven't. For your next ticket, read [Writing a good ticket](../tickets/writing.md). If a ticket stops moving, see [Troubleshooting](../help/troubleshooting.md#agents-that-wait-stop-or-fail).
