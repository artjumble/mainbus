---
description: Install Mainbus on Windows, macOS or Linux, start it, and get through the checks it makes the first time.
---

# Install

By the end of this page, Mainbus is running and ready for a project.

## Before you start

You need:

- [Node.js](https://nodejs.org/) 22 or later, which includes npm.
- [Git](https://git-scm.com/downloads).
- [Claude Code](https://code.claude.com/docs/en/setup), installed. Sign in with `claude auth login`, even if you normally use an API key, Amazon Bedrock, Google Vertex AI or Microsoft Foundry. Agents don't get those from your environment variables or your personal Claude Code settings.

And one of these:

| System | Good to know |
|---|---|
| Windows, x64 | The app isn't code-signed, so antivirus software may flag `Mainbus.exe`. |
| macOS, Apple silicon | The app is signed and notarized. Intel Macs aren't supported. |
| Linux, x64 | Needs a graphical desktop. Alpine and other musl-based distributions aren't supported. On Ubuntu, read [the Ubuntu setting](#the-ubuntu-setting) first. |

## Install and start

In a terminal, run:

```sh
npm install -g @artjumble/mainbus@next
mainbus
```

Keep the `@next`. Until the first full release, the package without it is an empty placeholder.

The first start unpacks the app, then opens its window. Later starts skip the unpacking. To open Mainbus again, run `mainbus`.

To run it without installing the command, use `npx @artjumble/mainbus@next`. This still unpacks the app into the Mainbus data folder, and your board is kept there too:

| System | Data folder |
|---|---|
| Windows | `%LOCALAPPDATA%\Mainbus` |
| macOS | `~/Library/Application Support/Mainbus` |
| Linux | `~/.local/share/mainbus`, or `$XDG_DATA_HOME/mainbus` if you set that variable |

## The first-run checks

Mainbus checks for three things when it starts. If one is missing, you see **Set up Mainbus** with a line for each:

| Check | If it isn't ticked |
|---|---|
| **Claude Code installed** | [Install Claude Code](https://code.claude.com/docs/en/setup). In a new terminal, `claude --version` should print a version. |
| **Signed in to Claude Code** | Run `claude auth login` in a terminal. Mainbus never signs in for you. |
| **Git installed** | [Install Git](https://git-scm.com/downloads), then restart Mainbus. |

Fix what's missing, then quit Mainbus, open a new terminal and run `mainbus` there. **Check again** repeats the checks, but Mainbus has to restart before it can use Claude Code. If a check still fails, or the app doesn't open at all, see [Troubleshooting](../help/troubleshooting.md#installing-and-starting).

On Windows, Mainbus needs `claude.exe`. If your Claude Code came from npm and the first check fails, install it with the Windows installer on its setup page.

When all three pass, you see **Welcome to Mainbus**. Go on to [Your first ticket](./first-ticket.md).

## The Ubuntu setting

Ubuntu 24.04 restricts a kernel feature, unprivileged user namespaces, that the app's sandbox needs. Other releases may restrict it too. With the restriction on, Mainbus doesn't start. To see whether your system has it, run:

```sh
sysctl kernel.apparmor_restrict_unprivileged_userns
```

If the answer ends in `1`, this turns the restriction off:

```sh
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
```

**This affects the whole computer, not only Mainbus.** The restriction is a security measure: it makes it harder for any program to use flaws in the kernel. With it off, every program loses that protection.

The change lasts until you restart the computer, so you need to run the command again before you next start Mainbus. To put the restriction back sooner, run the same command with `=1`.
