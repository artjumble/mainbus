---
description: Write a ticket that agents can finish with few questions and the Reviewer can check, using your words, a spec, acceptance criteria, images and run settings.
---

# Writing a good ticket

A good ticket tells the agents what you want, where to stop, and how to tell that it's right. They then have less to guess or ask, and you have less to send back. This page covers what to put in each field, with one weak ticket rewritten.

## What each field does

**New ticket** needs only a **Title** and **In your words**. The rest is under **More options**. Every agent on the ticket sees all of these fields, but doesn't treat them all alike:

| Field | What to put in it | What agents do with it |
|---|---|---|
| **Title** | The one change you want | It names the ticket, and its branch. |
| **In your words** | What's wrong or missing, what you want instead, and what to leave alone | This is the standard for the work. Agents are told not to go beyond it, and to ask you about anything that would. The Reviewer checks the change against it. |
| **Spec** | Background: where the code is, how it works, an approach you prefer | They read it as part of the ticket. The Reviewer isn't told to check against it, so put anything you insist on in your words or the criteria. |
| **Acceptance criteria** | Results you can check, one per line | The Reviewer is told to check each one and record a verdict. |
| **Images** | Screenshots and mockups | They can open them when they need to. |

You can leave **Spec** and **Acceptance criteria** empty. For a small change, a few clear sentences in your words are enough.

## A weak ticket, rewritten

This ticket is for a web shop called acme-web:

> **Title:** Fix discount codes
>
> **In your words:** Discount codes are broken. Please fix them and tidy up the checkout.

The agents have to find out what "broken" means, and nobody can say when the checkout is tidy enough. Here is the same request as a better ticket:

> **Title:** Accept discount codes typed in lowercase
>
> **In your words:** A customer who types a discount code in lowercase, like spring10, gets "This code isn't valid". SPRING10 works. Codes should work in any mix of capitals and lowercase, and with a space before or after. Don't change the codes we have stored, or how the discount is calculated.
>
> **Spec:** The check is in src/checkout/discount.ts. Codes are stored in capitals, and the marketing team's export depends on that. Changing what the customer typed before it's compared would be enough.
>
> **Acceptance criteria:**
> - spring10, Spring10 and SPRING10 with a space after it all give the same discount
> - A code that doesn't exist still shows "This code isn't valid"
> - Automated tests cover both cases

What changed, and why it helps:

- **The title names one result.** You can recognize it on the board, and the branch name says what's in it.
- **Your words say what happens now and what should happen.** The example is something the agents can try before and after the change.
- **They also say what to leave alone.** The Reviewer checks the change against your words, so the limits belong there and not in the spec.
- **The spec has a fact the code doesn't show.** It explains why the stored codes have to stay as they are.
- **Each criterion can be tried.** The second one protects something that works today.
- **The tidying is gone.** It's separate work, so it belongs in its own ticket, with its own branch to review and merge.

## Write criteria someone can check

Write each criterion as something you could try and answer yes or no. "Checkout is faster" can't be checked. "The checkout page makes one request for prices, not one per item" can.

The Reviewer marks each criterion **Met**, **Partly** or **Not met**, with a short reason. An **Investigate** ticket has no Reviewer, so the Investigator marks its own report. You see the marks in the ticket's **Outcome** tab. Mainbus doesn't hold a ticket back because of a verdict, so read them before you merge or use the report.

You can tick a criterion yourself in the **Brief** tab, and the other agents can tick them too. A tick shows as **Met** when nobody has marked the criterion. If you leave the Reviewer out, **Met** may mean only that the agent that did the work said so.

You don't need a criterion for "the tests pass". The Reviewer is told to run the full test suite anyway, unless the change touches only documentation or similar text.

## Choose Change or Investigate

**What kind** decides what you get:

- **Change** ends with a branch to merge. Choose it when you know what you want.
- **Investigate** ends with a report. Choose it when you need an answer first, such as why checkout is slow on Mondays. Write the question in your words, and use the criteria for the points the report must answer.

When the report is in, **Make a ticket from this report** turns it into a **Change** ticket in **Ready**. The new ticket has your words and the report, and a spec drafted from the report that you can edit first. If **Unattended** is on, Mainbus can start it from there. The investigation moves to **Done**.

## Add images

Paste an image anywhere in the **New ticket** dialog. Or, under **More options**, drop it on **Images** or select **Choose images**. A ticket takes up to 20 PNG, JPEG, GIF or WebP images, each up to 10 MB.

Say in your words what to look at: "In the screenshot, the total overlaps the button." Mainbus keeps the images outside your repository, and agents are told not to commit them.

## Choose which agents run

A **Change** ticket normally runs your workspace's whole lineup. For a ticket that needs less, choose a **Preset** under **More options**. Each workspace starts with three:

| Preset | Who works on it | Use it for |
|---|---|---|
| **Full** | Every role | Most changes |
| **Quick fix** | Everyone but the Planner | A small fix your ticket already spells out |
| **Docs** | Only the Implementer, on the Sonnet model at medium effort | Documentation. No Reviewer checks it, so read the change closely yourself. |

For finer control, use **Run settings** before the ticket starts:

1. Select **Create**, not **Create and start**, and open the ticket.
2. Select **Run settings…** in the **Conversation** tab.
3. Untick the roles you don't need. To change a role's model, open **Models and effort per role**.
4. In **Extra instructions for this agent**, add anything about how to work, such as "Use the staging price list". Despite the label, every role gets it.
5. Select **Save**, then **Start**.

The ticket keeps these settings each time it starts. You can't change them while a run is open. Once it has ended, **Run settings…** is on the ticket or in its **More** menu.

## Change a ticket later

Open the ticket's **Brief** tab. Until the ticket is in **Done**, you can:

- add to your words. What you wrote before stays as it is.
- edit the spec
- tick criteria
- change what the ticket is **Blocked by**
- add or remove images

You can't edit the title, the labels or the text of the criteria there. Ask the orchestrator to, while the ticket is in **Backlog**, **Ready** or **Review**.

An agent that's already working isn't told when you change your words or the spec. Agents that start later get the new version. To reach the one at work, [send it a message](./answering.md#answer-with-a-message) as well.

## Next

Once agents are working, they may have questions. [Answering agents](./answering.md) explains each kind of card and what your choices do.
