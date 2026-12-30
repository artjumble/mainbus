---
description: What each card in Needs you means, what every choice does, how to put one off or answer with a message, and what an agent does while it waits.
---

# Answering agents

When an agent needs you, a card appears in **Needs you**, above the lanes. This page says what each kind of card is and what happens when you choose.

![Two cards under Needs you. A question from the Planner on ticket 3 has two answers to choose from and Reply. A permission request from the Implementer on ticket 4 shows a git push command with Allow once, Always allow here and Deny. Each card has Later in its corner.](../img/guide-needs-you.webp)

The top line of a card shows its kind, the ticket, the role that's asking and how long ago it asked. Select the ticket number to open the ticket.

| Card | What it means | Your choices |
|---|---|---|
| **QUESTION** | The agent needs a decision from you. | One of its answers, or **Reply…** |
| **PERMISSION** | The agent wants to do something it needs your approval for. | **Allow once**, **Always allow here** or **Deny** |
| **LOOKS STUCK** | An agent doesn't seem to be getting anywhere, and the orchestrator suggests a message to send it. | **Send it**, **Edit first** or **Ignore** |

Questions and permission requests are also in the ticket's **Conversation** tab. Answer in either place, once. **Needs you** shows only the workspace you have open.

A ticket that failed needs you too, but gets no card here. Look for **Failed** on the ticket in **In progress**, and open it to see why. [Troubleshooting](../help/troubleshooting.md#a-ticket-says-failed) says what to do next.

## Answer a question

- **Select an answer** to send it straight away. If one is filled in with color, it's the one the agent recommends.
- **Select Reply…** to write your own answer, then **Send**. If the agent has asked more than one question, your reply counts as the answer to all of them.
- **To choose an answer and add to it,** open the ticket's **Conversation** tab. Select the answer there, fill in **Note to agent (optional)**, then select **Answer**.

The agent gets your answer as its next message and carries on.

### Questions from Mainbus itself

Mainbus asks some questions itself, when agents can't agree or can't go on, or when a ticket's folder needs a decision. **Choose one of the buttons on these. A reply doesn't settle them, and the card stays.**

| The card says | Your choices |
|---|---|
| A role **reports a problem** | **Keep going**, and the same agent carries on. If another role worked before it, you can also choose **Hand back to** that role, which gets the problem to fix. |
| Two roles **have gone back and forth 3 times** | **Keep going** hands the work back again, and Mainbus asks again after three more. **Take over** stops the agents and puts the ticket in **Ready**. Its branch is kept. |
| The **setup command** failed, or the ticket's **folder is missing** | The card explains each button. |
| The ticket's folder **is no longer a git worktree** | Mainbus was moving the ticket to **Done**, but its folder still holds files. **Delete the folder and move to Done**, or **Keep it** and leave the ticket where it is. For a ticket in **Review**, this question is only in its **Conversation** tab. |

To tell the agent how to solve a problem, use **Note to agent (optional)** in the **Conversation** tab. The note goes along with **Hand back to** or **Keep going**.

Before you choose **Take over**, turn off **Unattended** if it's on. Otherwise Mainbus can start the ticket again from **Ready**. Move the ticket to **Backlog** before you turn it back on.

## Answer a permission request

Read the command before you choose. If it's cut off, **▾** beside it shows all of it. If there's a line under the command, it says why you're being asked.

| Choice | What it does |
|---|---|
| **Allow once** | Allows this request. The agent asks again next time. |
| **Always allow here** | Allows this request, and saves a rule that allows others like it from then on. The rule covers every agent and ticket in this workspace. In the ticket, the button is **Always allow in this workspace**. |
| **Deny** | Refuses this request. The agent is told you denied it and carries on without it, so it may try another way. |

To say why you denied something, [send a message](#answer-with-a-message) after you select **Deny**.

### What Always allow covers

The rule is often wider than the command on the card. For most commands, it keeps the first two words and allows anything that starts with them:

| You always allow | What is allowed from then on |
|---|---|
| `npm test` | Any command that starts with `npm test` |
| `npm run lint` | Any command that starts with `npm run`, so **every script in the project** |
| `npx playwright test` | Only that exact command |
| `git push origin my-branch` | Only that exact command |

Some commands that run other code, such as `node`, `python`, `bash` and `pnpm exec`, also get a rule for only that exact command, as `npx` does.

**Mainbus checks the command, not what a script does once it runs.** A rule for `npm run` also allows a script that pushes, force pushes or reads your credentials. When Mainbus can see that the command itself pushes or writes outside the ticket's folder, only a rule for that exact command covers it. No rule covers a command that Mainbus can see is a force push or reads a credential file.

If the command chains several together, each one usually gets its own rule, and a chain goes through only when every command in it is covered. If any part can only have an exact rule, such as `npx` or a push, the rule covers only that whole chain, exactly as written. The same goes for a command that uses a `$` variable or saves its output to a file.

If the second word is an option, such as `-q`, the rule keeps only the first word. If the card says the agent wants to use a tool, rather than run a command, the rule covers every use of that tool.

**Always allow here** is missing when no rule could cover the request, such as a force push, a command that reads a credential file or one that Mainbus can't check. It doesn't answer other cards that are already open.

To see or remove rules, open **Settings** and select **Permissions**, under **This workspace**. [Permissions and the guard](../safety/permissions.md#see-and-remove-rules) explains the list.

### With Unattended on

Mainbus approves most permission requests itself, so you see far fewer cards. [Permissions and the guard](../safety/permissions.md#what-makes-mainbus-ask) says which ones still reach you. Questions always do.

## Answer a stuck card

This agent isn't waiting for you. Mainbus noticed signs that it's stuck, such as the same command failing again and again, and the card shows them.

- **Send it** interrupts the agent and gives it the suggested message.
- **Edit first** lets you change the message before you send it.
- **Ignore** drops the suggestion. The agent isn't interrupted.

## Put it off

Select **Later** on a question or a permission request, then **Tomorrow**, **Monday** or **Pick a date**. If you pick a date, select **Defer** to confirm it. In the ticket, **Later…** does the same.

The card leaves **Needs you** and comes back at 9:00 that morning, or when you next open Mainbus after that. The agent keeps waiting. To answer sooner, open the ticket's **Conversation** tab and answer there, or select **Bring back now**.

**Later** suits questions better than permission requests. A permission request doesn't survive closing Mainbus, even when you've put it off.

## Answer with a message

You can also write to the agent in the box at the bottom of the ticket's **Conversation** tab. What a message does depends on where the ticket is:

- **The agent asked a question:** your message answers it, as **Reply…** does. [Questions from Mainbus itself](#questions-from-mainbus-itself) still need one of their buttons.
- **A permission request is open:** your message doesn't answer it. The agent stays where it is until you choose on the card.
- **The agent is working:** it reads your message when its current turn ends.
- **The agent is paused:** your message resumes it.
- **No run is open,** because the ticket hasn't started, was stopped, has failed or is in **Review**: your message starts a new run, and goes to the first agent only. To tell every agent something, [add it to your words](./writing.md#change-a-ticket-later) first.

## While an agent waits

- **It stops.** After a question, it does nothing more until you answer. With a permission request, it's held at that command. Agents on other tickets carry on.
- **It keeps its place.** Mainbus runs three agents at once unless you change **Agents running at once** in **Settings**. An agent waiting for you counts as one of them, so a few unanswered cards can hold up tickets that are queued. Answer them, or select **Later**, which frees the place.
- **You get a notification** when a ticket starts to need you, or reaches **Review**, while Mainbus is hidden or behind another window. You also get one when your Claude login expires, wherever the window is. If you don't get any, see [Notifications don't appear](../help/troubleshooting.md#notifications-don-t-appear).

If you close Mainbus, a question is still there when you open it again, and your answer starts the agent again. A permission request expires. The agent resumes the next time you open Mainbus, and may ask again.

With the default setting, closing the window quits Mainbus when the only agents left are waiting for you.
