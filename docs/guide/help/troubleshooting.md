---
description: What to do when Mainbus won't start, an agent is queued, paused, stuck or failed, a merge is refused or notifications don't appear.
outline: [2, 3]
---

# Troubleshooting

Find the heading that matches what you see. If nothing here fits, [report the problem](#report-a-problem).

Some fixes ask you to quit Mainbus. Closing the window isn't always enough, because Mainbus can keep running without it. Select **Quit** in the menu of its tray icon. On a Mac, you can also quit from the Dock.

## Installing and starting

### The terminal says `mainbus` isn't found

The message may be "command not found" or "is not recognized". Check these in order:

1. **Was it installed with `@next`?** The package without it is an empty placeholder with no `mainbus` command. Install it again with the command in [Install and start](../start/install.md#install-and-start). `mainbus update` suggests a command that ends in `@latest`. Until the first full release, don't use that one: it installs the placeholder.
2. **Did you use `npx`?** That runs Mainbus without adding the command. Use the same `npx` command each time, or install it.
3. **Can your terminal see npm's folder?** Run `npm prefix -g`. On Windows, the folder it prints must be on your `PATH`. On macOS and Linux, it's the `bin` folder inside that one. Add it if it's missing, then open a new terminal.

### **Claude Code installed** isn't ticked

Mainbus can't find Claude Code, or can't run it.

1. In a new terminal, run `claude --version`. If that fails, [install Claude Code](https://code.claude.com/docs/en/setup).
2. On Windows, if the version prints but Mainbus says "only non-.exe launchers were found", your Claude Code came from npm. Mainbus needs `claude.exe`, so install it with the Windows installer on the same setup page.
3. Quit Mainbus, open a new terminal and run `mainbus`. Mainbus connects to Claude Code only when it starts.

### **Signed in to Claude Code** isn't ticked

1. Run `claude auth login` in a terminal and finish signing in.
2. Run `claude auth status`. It should say `"loggedIn": true`.
3. Quit Mainbus and run `mainbus` again.

### "Restart Mainbus to use Claude Code."

Claude Code is ready now, but it wasn't when Mainbus started. Quit Mainbus and run `mainbus` again. **Check again** can't do this for you.

### Antivirus software flags `Mainbus.exe`

The Windows app isn't code-signed, so antivirus software may take it for a virus and block or remove it. Before it unpacks the app, the `mainbus` command checks that it's the one that was published.

1. Check that the flagged file is `%LOCALAPPDATA%\Mainbus\app\<version>\Mainbus.exe`. If it's anywhere else, don't allow it.
2. In your antivirus software, restore or allow that one file. Your computer then runs it without that check, so do this only if you trust Mainbus. Leave the antivirus software on, and don't exclude the whole folder.
3. Run `mainbus` again. It puts back any files that were removed.

The path includes the version, so you may have to do this again after an update.

### The app won't open on Linux

The `mainbus` command can finish without an error even though the app didn't start.

- **On Ubuntu 24.04, and some other releases,** the likely cause is a system restriction that stops the app's sandbox. [The Ubuntu setting](../start/install.md#the-ubuntu-setting) says how to check for it, and what turning it off means for the rest of your computer. If you've turned it off before, a restart turned it back on.
- **"there is no display"** means the terminal isn't part of a graphical session, as over SSH. Run `mainbus` from a terminal on the desktop.
- **"isn't available for linux-x64 with musl"** means your distribution, such as Alpine, isn't supported.

If it's none of these, start the app directly to see its error:

```sh
cd ~/.local/share/mainbus/app
"./$(cat current.txt)/mainbus-app"
```

If you set `XDG_DATA_HOME`, the first folder is `$XDG_DATA_HOME/mainbus/app`. Don't add `--no-sandbox`, which some advice suggests: it removes a protection from the app.

### "Mainbus could not start"

The text under this title gives the reason. If it says your data "was upgraded by" a newer Mainbus, you've started an older version than the one you used last. Your board is untouched. Install the version it names, or a newer one, as in [Install](../start/install.md#install-and-start). Don't delete the database: it is your board.

For any other reason, [report it](#report-a-problem) with the text.

## Agents that wait, stop or fail

### A ticket stays **Queued**

It's waiting for a free place. Mainbus runs three agents at once, across all your workspaces, unless you've changed that.

- **Answer what's waiting.** An agent that's waiting for your answer keeps its place. Check **Needs you** in every workspace, because it shows only the one you have open. Selecting **Later** on a card frees the place too.
- **Allow more agents.** Open **Settings**, select **Agents** and raise **Agents running at once**. More agents use up your Claude usage faster.
- **Look for a banner at the top.** Near or at the [usage limit](#usage-limit-reached), or when [your login has expired](#your-claude-login-has-expired), new agents wait whatever the number is.

A ticket in **Ready** isn't queued. Open it and select **Start**, or turn on **Unattended** after reading [what it approves](../safety/permissions.md).

### "Usage limit reached"

Your Claude account has reached its usage limit, so Mainbus paused every working agent.

Leave Mainbus open. The banner says when the agents resume, and they do it by themselves, in order. If Mainbus doesn't know when the limit resets, it tries again every 15 minutes. If your limit has already been raised or reset, select **Resume now**.

With the default setting, closing the window now quits Mainbus, because no agent is working. The agents then resume when you next open it after the reset.

"Close to the usage limit" means that agents already working carry on, and new ones wait for the reset.

### "Your Claude login has expired"

Claude Code can't sign in any more, so Mainbus paused the working agents.

1. Run `claude auth login` in a terminal and finish signing in.
2. In Mainbus, select **I've signed in**. The banner goes, and the agents carry on.

The banner also suggests `claude setup-token`. That command only prints a token and doesn't sign you in, so use `claude auth login`.

**If the banner comes straight back,** you may be using an API key or token set in an environment variable, such as `ANTHROPIC_API_KEY`. Claude Code counts that as signed in, but Mainbus doesn't pass it to agents. They need the sign-in that `claude auth login` saves.

### A ticket says **Looks stuck**

Mainbus has seen a sign of trouble, such as the same command failing five times in a row or no progress for 15 minutes. The ticket shows which. It can be a false alarm: a slow build can look the same.

1. Open the ticket and read the end of the **Conversation** tab. If the agent is getting somewhere, leave it alone.
2. If there's a **LOOKS STUCK** card in **Needs you**, [answer it](../tickets/answering.md#answer-a-stuck-card).
3. If there's no card, write to the agent in the box at the bottom. It reads your message when its current turn ends.
4. If that doesn't help, select **More**, then **Replace…**, and confirm the suggestion that appears in the panel on the right. A new agent takes over the same role, in the same folder and on the same branch.

If the ticket says the agent's process ended, select **Continue**.

### A ticket says **Failed**

Mainbus gave up on the run. The ticket stays in **In progress**, and its branch and folder are kept.

1. Open the ticket. The reason is an error near the end of the **Conversation** tab.
2. Fix the cause. If the agent misunderstood or lacked something, select **Add to your words** and say so.
3. Select **Start again**. The ticket's usual agents run from the start, on the same branch.

| The reason | What it means |
|---|---|
| "Ended two turns in a row without asking the user or handing off" | The agent stopped without finishing. Say more clearly in your words when the work is done. |
| "got stuck again after being replaced 2 times" | Three agents got stuck on the same work. Try a smaller ticket, or fix what blocked them. |
| "no longer exists, so the folder can't be recreated" | The ticket's branch was deleted. Restore it if you can before you start again. |

### A ticket's folder "is missing"

The folder was moved or deleted, or it's on a drive that isn't connected. Mainbus asks what to do in **Needs you** when it starts.

**If you can get the folder back,** do that first, because it may hold changes that were never committed. Connect the drive or put the folder back, then select **Stop the run**, open the ticket and select **Start again**. Mainbus uses the folder that's there. Don't choose to recreate it, which fails when the folder exists.

**If it's gone,** select **Recreate the folder from** the ticket's branch **and continue**. Everything committed on the branch comes back. **Changes that weren't committed are lost,** along with files that git ignores.

## Finishing a ticket

### Mainbus won't merge

The dialog gives the reason, and nothing has been merged. The two most common:

- **Your checkout "has uncommitted changes".** Commit or stash your own changes in your project, new files included, then open the dialog again.
- **Merging "would conflict in" some files.** Close the dialog and select **Update from main**, on the ticket or in its **More** menu.

[When Mainbus won't merge](../tickets/review-and-merge.md#when-mainbus-won-t-merge) has the rest. If the merge worked but the ticket didn't move to **Done**, see [If the ticket stays in Review](../tickets/review-and-merge.md#if-the-ticket-stays-in-review).

### "Windows wouldn't delete the ticket's folder"

A program still has the folder open. Close any terminal, editor or development server that's using it, then move the ticket to **Done** again: select **More**, then **Move to…** and **Done**.

## Notifications don't appear

Mainbus sends one when a ticket starts to need you or reaches **Review**, and only while its window is hidden or behind another. Another question on a ticket that already needs you doesn't send a second one, and neither does a **LOOKS STUCK** card.

If you should have had one:

1. **Check that Mainbus was still running.** With the default setting, once the window is closed, Mainbus quits when no agent is working. That includes when they're all waiting for you. To change that, open **Settings**, select **Window and tray**, and under **When I close the window** choose the first option, which keeps Mainbus running.
2. **Check your system's notification settings.** Notifications have to be allowed for Mainbus, and Do Not Disturb or Focus has to be off. On a Mac, allow them when macOS first asks, or later in **System Settings** under **Notifications**. On Linux, your desktop needs to support notifications.

## Report a problem

Open an issue at [github.com/artjumble/mainbus/issues](https://github.com/artjumble/mainbus/issues). Search the open ones first. Include:

- what you did, what you expected and what happened instead
- the exact text of any message
- your Mainbus version: the `mainbus` line that `npm list -g` prints, or, if you use `npx`, the contents of `app/current.txt` in the [data folder](../start/install.md#install-and-start)
- your operating system and its version
- what `claude --version` prints

**Issues are public.** Before you post text or a screenshot, remove project names, folder paths, code, tokens and keys, and anything private in your tickets.

**Don't attach the Mainbus data folder or its database.** They hold your tickets and the agents' whole conversations, including the commands they ran and what those printed. Mainbus doesn't write a log file, so there isn't one to attach.
