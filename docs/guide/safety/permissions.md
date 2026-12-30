---
description: What agents can do on your computer without asking, what makes Mainbus ask, what rules and Unattended let through, and what the guard can't see.
---

# Permissions and the guard

This page helps you decide how far to trust Mainbus with your computer, and whether to turn on **Unattended**.

**Agents run as you.** The programs they start have the same access to your files, network and accounts as programs you start yourself. Mainbus doesn't put them in a sandbox. What stands in between is a check on each request before it runs, called the *guard*, and your answers.

**The guard reads commands. It doesn't watch what they do.** If an agent runs `git push`, the guard recognizes it and can make Mainbus ask you. If an agent runs a script that pushes, the guard sees only the script's name.

So, before you decide:

- **Use Mainbus with projects you trust.** Running a project's tests or installing its packages runs that code as you, whoever approved it.
- **Leave Unattended off to begin with.** You then see most commands before they run, and learn what your agents usually ask for.
- **Turn Unattended on only if you'd accept any command or script running without you seeing it first.** It approves everything except a short list of things that the guard recognizes.
- **If a mistake would be too costly,** such as on a computer that can reach production, run Mainbus in a virtual machine or under a user account without that access.

## What agents do without asking

- **Read, search, edit, move and delete files in the ticket's own folder.** It's a separate copy of your project, so the files you have open don't change. [Core concepts](../start/concepts.md#branch-and-worktree) explains it. Each ticket also has a scratch folder, where the same applies.
- **Run simple commands that only read,** such as `ls`, `grep` and `git log`, in those folders.
- **Read some web pages.** Claude Code has a built-in list of documentation sites that it opens without asking.

A few things in the ticket's folder do make Mainbus ask: reading a credential file by name, changing git's or Claude Code's settings, and git commands that throw away uncommitted work. Claude Code also asks before an agent edits some other configuration files, such as `.npmrc` and those in `.vscode`. **Unattended** approves most of those edits.

The Planner, Reviewer and Investigator don't have the file-editing tools and are told not to change files, but they can still run commands. Agents are also told not to push, merge or delete branches. Those are instructions, not limits that Mainbus enforces.

### What Mainbus runs itself

Mainbus also runs some commands of its own, without a card. The main ones are:

- The setup command, if you've entered one under **Setup** in **Settings**. It runs in each new ticket's folder.
- `git fetch`, to see whether your base branch has moved on.
- A push of the ticket's branch, if you've turned on [pull requests](../tickets/review-and-merge.md#merge-with-a-pull-request).

### Your repository's own Claude settings

Agents use the Claude Code settings in your repository's `.claude` folder, but not your personal ones. Permission rules and hooks there can let commands run without a card. Read that folder before you add a repository that someone else wrote.

## What makes Mainbus ask

Most other things, starting with ordinary work such as running tests, installing packages and committing. With **Unattended** off, everything in this table asks, unless one of your rules allows it.

**The table describes the usual commands. The guard may not recognize another way of doing the same thing, and then Unattended, or a broad rule of yours, lets it through.**

| The agent wants to | With Unattended on | Can you always allow it? |
|---|---|---|
| Run tests, installs, scripts or most other commands, or open other web pages | Approved | Yes |
| Run a command the guard can't check | **Approved** | No |
| Read files outside the ticket's folder | Approved | Only an exact command |
| Throw away uncommitted work with git, as `git reset --hard` does | Approved | Only an exact command |
| Push | Asks | Only an exact command |
| Write outside the ticket's folder with a file tool or a common file command, or change to a folder outside it | Asks | Only an exact command |
| Change settings with `git config` or `npm config`, or write to the `.git`, `.claude` or `.husky` folder | Asks | Only an exact command |
| Rename a branch, force-delete another one, or drop stashed work | Asks | Only an exact command |
| Force push, or delete a branch on the remote | Asks | No |
| Read a credential file by name, or list all environment variables with a command such as `env` | Asks | No |

*Asks* means a card in **Needs you**. The agent waits until you answer it. [Answering agents](../tickets/answering.md#answer-a-permission-request) explains the choices.

*Only an exact command* means that **Always allow here** saves a rule for that command exactly as written. After that, **the same command goes through without asking, even a push,** on every ticket in the workspace and whether **Unattended** is on or off. When an agent uses one of its file tools for these, rather than a command, you can't always allow it.

Credential files are recognized by name and place: `.env`, private keys, and folders such as `.ssh` and `.aws`, among others. A secret in a file with an ordinary name isn't recognized.

**The guard has to see the file's name in the request.** It doesn't notice when a search or an archive of a whole folder includes a `.env`. Simple searches don't need your permission, so one can show an agent what's in a `.env` even with **Unattended** off.

## What the guard can't see

- **What a script does.** `npm test`, `npm install` and `node build.js` look the same to the guard whatever is inside them. A script can push, read your credentials or change files anywhere you can.
- **Secrets in environment variables.** Agents' commands and scripts can read most of the variables that Mainbus was started with. The guard notices some commands that list them all, but not every way of printing one.
- **Some changes outside the ticket's folder.** The guard knows the common commands that write files. It takes others, including some commands that unpack an archive or run git on another folder, for a read or for work in the ticket's folder. **Unattended approves those, even when they change or discard files in your own copy of the project.**
- **Commands it can't read.** Some commands, including many ordinary-looking ones, are written in a way the guard can't take apart. The card says **Runs a command Mainbus can't check**. For these, the guard still looks for a force push, but not for an ordinary push, a write outside the folder or a credential file. **Unattended approves them.** With it off, read them closely before you allow them.
- **Risks that aren't in the table.** The guard looks for a fixed list of things. These aren't on it:
  - publishing a package, or merging a pull request with `gh`
  - sending data over the network, or changing a remote server
  - moving or resetting another of your local branches, such as `main`, or deleting one that's already merged
  - editing `.npmrc` in the ticket's folder, or changing a git remote

  They count as ordinary commands: you're asked with **Unattended** off, and they're approved with it on.

## Before you turn on Unattended

The switch is at the top of the board. It covers one workspace, and does two things: it starts tickets from **Ready**, and it answers permission requests as the table shows. That includes requests from tickets you started yourself. It stays on when you restart Mainbus.

It turns itself off after three of its tickets fail in a row. If it works on one ticket at a time, stopping or pausing that ticket turns it off too.

It doesn't answer agents' questions, and Mainbus itself still merges a ticket only when you confirm it. An agent's own git commands are different: only the table and the limits above apply to them.

The app calls what it approves "low-risk". Don't rely on that: it includes scripts, and commands the guard couldn't check.

First check that:

- you trust the project, its scripts and the packages it installs
- your own work is pushed or backed up
- the workspace has no **Always allow** rules you'd rather not have. They apply here too.

Turning it on doesn't answer cards that are already open. Turning it off applies from the next request, and doesn't stop a command that's running.

### See what it approved

Each approval is recorded in the ticket's **Conversation** tab. For the whole workspace, select **See what was approved** on the board. It's there when nothing is waiting in **Needs you** and Unattended has approved something. The list has the command or file and the reason the guard flagged it, if it did. It shows what was asked for, not what a script went on to do.

## See and remove rules

**Always allow here** saves a rule. To see them all, open **Settings** and select **Permissions**, under **This workspace**.

![The Permissions page of Settings for the acme-web workspace. Under Bash are three rules: an exact git push command, commands starting with pnpm build, and an exact pnpm exec playwright test command. Under WebFetch, one rule matches any use. Each rule has a cross to remove it.](../img/guide-permissions.webp)

The **Matches** column says how wide each rule is:

| Matches | What it allows |
|---|---|
| **This exact command** | That command only, exactly as written. The push in the picture no longer asks. |
| **Commands starting with this** | Anything that begins with those words. |
| **Any use** | Every use of that tool. For **WebFetch**, that's any web page. |

A rule can be wider than it looks: [What Always allow covers](../tickets/answering.md#what-always-allow-covers) has examples. Look out for rules such as `npm run *`, which allow every script in the project, including ones added later.

To remove a rule, select **×** beside it. The next request it would have covered asks again, or is approved if **Unattended** is on.

Rules belong to one workspace and apply to all its tickets. They stay until you remove them. Bash and PowerShell have separate rules.
