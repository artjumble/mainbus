---
description: Judge a finished ticket, ask for changes, merge it with or without a pull request, and deal with a branch that is behind or conflicts.
---

# Reviewing and merging

A ticket in **Review** has a finished branch waiting for you. This page takes you from judging it to merging it. [Your first ticket](../start/first-ticket.md) has the shortest version.

## Judge the result

1. **Read the Outcome tab.** It has the last agent's summary and, if the ticket has acceptance criteria, a mark for each: **Met**, **Partly** or **Not met**. The marks are an agent's opinion, and Mainbus lets you merge whatever they say.
2. **Read the change.** The branch is in your own repository, and its name is under **Branch** on the ticket. In your project's folder, with your names in place of these:

   ```sh
   git diff main...mainbus/12-fix-login-error
   ```

3. **Try it.** The ticket's folder has the branch checked out. `git worktree list` shows where it is. Run your project from there, so your own files stay as they are.

If the ticket's run settings left out the Reviewer, no second agent has checked the work. Read it more closely.

## Ask for changes

1. Under **Your words**, select **Add to your words**, write what to change, then select **Add**.
2. In the box at the bottom of the ticket, write a short message such as "See what I added", and select **Send**.

This starts a new run on the same branch, with the ticket's usual agents, and the ticket comes back to **Review** when they finish. The message alone reaches only the first agent, which is why the change belongs in your words.

For a small correction, you can leave out the Planner first: see [Choose which agents run](./writing.md#choose-which-agents-run). The ticket keeps that setting for later runs.

## Merge without a pull request

This is what happens unless you turn pull requests on. The merge is made in your own repository, and nothing is pushed.

1. If your base branch is checked out in your project, commit or stash your own changes there. New files count too.
2. On the ticket, select **Merge into main**. The button names your base branch.
3. Read what the dialog says it will do, then select **Merge**.

![The dialog Merge #1 Show delivery estimates at checkout. It says that it fast-forwards main to the ticket's branch, one commit, with no merge commit. Move to Done afterwards is ticked, with the note that this removes the ticket's folder and keeps the branch. Below are Cancel and Merge.](../img/merge.webp)

What the merge does depends on your repository:

| Your base branch | What Mainbus does |
|---|---|
| Has nothing new since the ticket's branch | Moves it forward to the ticket's branch, with no merge commit. |
| Has new commits, and is checked out in your project | Makes a merge commit, if nothing conflicts. |
| Has new commits, and isn't checked out | Refuses. [Update the ticket's branch](#update-a-branch-that-is-behind) first, or check out the base branch. |

Push your base branch yourself when you're ready.

## Merge with a pull request

Mainbus can open a pull request on GitHub for each ticket that reaches **Review**. You need a GitHub remote called `origin`, and the [GitHub CLI](https://cli.github.com/), `gh`, installed and signed in.

### Turn it on

1. Open **Settings** and select **General**, under **This workspace**.
2. Under **Pull requests**, turn on **Open a PR when a ticket reaches Review**.
3. Under **Merge pull requests with**, choose **Merge commit**, **Squash** or **Rebase**. This applies only to pull requests.

From then on, when the last agent finishes, Mainbus pushes the ticket's branch and opens the pull request. If the ticket goes back for changes, the next push updates the same one. Tickets already in **Review** don't get one until they've had another run.

**The description includes your words, the last agent's summary and the acceptance criteria.** Anyone who can see the repository can read them.

If it doesn't work, the ticket says **Couldn't open a PR** and why. Fix the cause, then select **Retry**.

### Merge it

1. Review the pull request on GitHub if you like. **PR #** and its number, on the ticket's card on the board, opens it.
2. On the ticket, select **Merge PR**, which takes the place of **Merge into main**.
3. To remove the branch from GitHub too, tick **Delete the branch on GitHub afterwards**.
4. Select **Merge**.

The merge happens on GitHub, so your own base branch doesn't have it yet. Run `git pull` on that branch to get it.

If GitHub refuses, for example because a check failed, the dialog says **The merge didn't happen** and gives GitHub's reason. The ticket stays in **Review**. It also stays there if GitHub has only queued the merge.

If the pull request is merged on GitHub instead, Mainbus doesn't move the ticket. Select **More**, then **Move to…** and **Done**.

## Update a branch that is behind

While a ticket is open, its base branch can move on. Mainbus checks every few minutes, including for new commits on `origin`, and marks the ticket:

- **Behind main:** the base branch has commits that this one doesn't. You can often merge anyway.
- **Conflicts with main:** git can't combine the two by itself. Update the branch before you merge.

To update it:

1. Select **Update from main**, on the ticket or in its **More** menu. The button names your base branch, and appears once Mainbus has seen that the ticket is behind.
2. Read the dialog, then confirm with **Update from main**. This button always says **main**.

The Implementer merges the base branch into the ticket's branch, resolves any conflicts, runs the related tests and commits. It may ask you for permission on the way. The ticket then comes back to **Review**, and its pull request is updated if you use them.

**Only the Implementer works on an update, so no Reviewer checks how it resolved the conflicts.** Look at the change again before you merge.

You can't update a ticket while an agent is working on it. If its run is paused or waiting for you, the update ends that run, and the rest of its roles don't run. The ticket then goes to **Review** even though its work isn't finished. To finish it, select **Start again**, which runs the ticket's usual agents from the start.

## What moving to Done does

**Move to Done afterwards** is ticked when the dialog opens. With it on, a successful merge also moves the ticket to **Done**:

- The ticket's folder is removed, along with the scratch folder its agents used.
- **Files that git ignores go with it,** such as a `.env` or a local database you made there. Copy out anything you want to keep.
- The branch stays in your repository. Delete it with `git branch -d` when you no longer need it. Git refuses if it can't see that the branch was merged, as after a squash merge. `git branch -D` deletes it anyway, along with any commits that are only there.

Untick it to keep the folder for now. When you've finished, select **More**, then **Move to…** and **Done**.

Moving a ticket to **Done** this way counts as finishing it, so tickets that were blocked by it can start. **To close a ticket that you don't want to merge,** select **More**, then **Delete…** and **Move to Done as Won't do**. Despite the menu's name, this keeps the ticket and its branch. Tickets that are blocked by it stay blocked, unless you choose otherwise in the dialog. The ticket's folder is removed here too, and changes that aren't committed have to be committed or discarded first.

### If the ticket stays in Review

If the folder has changes that aren't committed, the merge happens without them and the ticket stays in **Review**. Look at them in the ticket's folder:

- **If you don't need them,** [discard them](#discard-the-leftover-changes), then move the ticket to **Done**.
- **If you need them and merged without a pull request,** commit them there, then merge again.
- **If you need them and merged a pull request,** copy them somewhere else first, then discard them and move the ticket to **Done**.

The app suggests asking the Implementer to commit them and then moving the ticket to **Done**. That keeps them on the ticket's branch, but **they don't reach your base branch**.

#### Discard the leftover changes

**This can't be undone.** `git worktree list`, run in your project, shows where the ticket's folder is. The first folder in the list is your own project, so don't use that one. Put the ticket folder's full path in place of `<ticket folder>`, and check the list that the first command prints before you run the others. The first command should name the ticket's branch. If it doesn't, stop.

```sh
git -C "<ticket folder>" status
git -C "<ticket folder>" reset --hard
git -C "<ticket folder>" clean -fd
```

The second command undoes changes to files that git tracks, and the third deletes new files.

## When Mainbus won't merge

The dialog says why, and **Merge** stays unavailable. Nothing has changed at that point.

| The dialog says | What to do |
|---|---|
| Your checkout **has uncommitted changes** | Commit or stash them in your project. `git stash -u` includes new files. |
| Merging **would conflict in** some files | Close the dialog and [update the branch](#update-a-branch-that-is-behind). |
| The base branch **has commits** the ticket's branch **doesn't have** | Update the branch, or check out the base branch in your project. |
| The branch **has nothing** the base branch **doesn't have** | There's nothing to merge. Move the ticket to **Done**. |
| The base branch **is checked out in** another folder | Switch that folder to another branch. |

## Investigate tickets

An **Investigate** ticket ends with a report, not a change. Read it in the **Outcome** tab. Unless you've turned that off, Mainbus also saves the report as a file on the ticket's branch, and **Merge report PR** brings the file into your base branch. The button has that name even without a pull request.

## Next

[Permissions and the guard](../safety/permissions.md) explains what agents may do on your computer, and what to know before you turn on **Unattended**.
