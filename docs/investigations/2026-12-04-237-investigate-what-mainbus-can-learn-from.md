> **Investigation #237:** Investigate: what Mainbus can learn from Microsoft's Freehand agent harness
> **Date:** 2026-12-04 · **Status:** report, recommends but doesn't authorize changes
> **The question (the user's words):** create an investigation into https://github.com/microsoft/FreeHand to determine what can be learned for use in mainbus.

# Investigation #237: what Mainbus can learn from Microsoft's Freehand agent harness

Date: 2026-12-04. No code was changed. This report copies no code or prompt text from Freehand; its ideas are described in my own words.

## What was asked

The user asked for an investigation into https://github.com/microsoft/FreeHand to determine what can be learned for use in Mainbus. The ticket's spec asks for an idea-by-idea comparison (prompt length, timeouts and detached jobs, the meter, context control, undo, permissions, providers, benchmarks), a way to measure changes before adopting them, and an ordered list of proposed tickets.

## Short answer

- **Freehand's results are the authors' own, three days old, and not independently reproduced.** The direction (less prompt and fewer tools cost less with top models) has one small outside data point, and the paper's own statistics say most individual score gaps are underpowered. Treat the cost and time savings as plausible and the score gains as unproven.
- **Most of what Freehand removes is not Mainbus's to remove.** Mainbus's role prompt is appended to Claude Code's own system prompt and tool set (`src/engine/runtime/sdkRuntime.ts:567`). The paper compares against that underlying harness, not against a layer like Mainbus's.
- **Freehand's evidence supports Mainbus's foreground-only rule (#37) rather than contradicting it.** The paper credits long foreground waits and blames polling for wasted cost. Freehand's "detached jobs" are only a hint to use `nohup`, with no tracking.
- **The guard should not move.** Freehand's own paper and security page say permissions belong to the environment (a container or VM). Mainbus runs on the user's real desktop, so the guard is that environment.
- **The first thing to build is measurement.** Mainbus has no way today to compare two prompt versions on the same work. A small benchmark of replayable tickets comes before any prompt cut.
- **Worth trying, as experiments:** a shorter role prompt that moves guard-enforced guidance into refusal messages, the orchestrator's 2,900 words of tool descriptions, and a meter line for roles.
- **A caution from the paper itself:** with lower-tier models (including Claude Sonnet 5.5) the long-prompt harness won. Mainbus lets roles run Sonnet and Haiku, so any cut must be tested per model tier.

## What I looked at

Freehand (all fetched 2026-12-04, through a page-reading tool that summarizes; see "What I couldn't verify"):

- README, `docs/usage.md`, `docs/config.md`, `docs/security.md`, `docs/benchmarks.md`
- `src/freehand/prompt.md` (the runtime prompt), `src/freehand/runtime/agent.py` (the loop, the bash tool, transcript reloading, the footer), `src/freehand/runtime/providers.py`, `src/freehand/snapshots.py` (undo), `src/freehand/meter.py` (this turned out to be the terminal's context bar, not the model's footer)
- The repository's file tree, its metadata and its issue list, and issue #94
- The paper: arXiv 2612.02442 v1, abstract page and full HTML
- A web search for independent reproductions or rebuttals

Mainbus:

- `src/engine/roles/prompt.ts`, `src/engine/roles/hardening.ts`, `src/engine/orchestrator/prompt.ts`, `src/engine/store/lineups.ts` (the default role instructions)
- `src/engine/permissions/policy.ts`, `guard.ts`, `shell.ts`; `src/engine/runner/unattended.ts`
- The #37 commit (27e57da), `src/engine/stuck/rules.ts` and `config.ts`, `src/engine/processes/sweep.ts`
- `src/engine/time/report.ts`, `src/shared/timeBreakdown.ts`, the usage event in `src/shared/events.ts`
- `src/engine/runtime/sdkRuntime.ts` (system prompt, tools, timeouts, the agent's environment)
- Reports #129 (providers) and #107 (memory) in `docs/investigations/`

## Freehand's design

Freehand is an MIT-licensed, alpha, Python agent harness. The repository was created on 2026-11-17 and had about 1,580 stars and 80 open issues when I looked. Its principle is that the model, not the harness, makes the decisions: the harness supplies a shell, an editable memory and a usage readout.

| Part | What it does |
| --- | --- |
| Runtime prompt | About 200 words. It describes the loop, the one tool, that the model may edit its own context file, the footer, and that a reply without a tool call ends the task. It has no workflow rules, no safety rules and nothing about asking the user. |
| Tool | One `bash` tool with a command, a description and an optional timeout. The timeout is 1 second to 24 hours, 120 seconds by default. Output over 40,000 characters has its middle cut, and the full text is saved to a file whose path is given. |
| Detached jobs | Not a mechanism. The tool's description suggests `nohup … &` and reading a log later. The harness doesn't track such jobs. A timeout or cancel kills the command's process group; a normal exit leaves background jobs running. The paper doesn't describe detached jobs at all. |
| Footer ("meter") | After each model call, one line with the turn number, context size, cumulative tokens with the cached share, cost and elapsed time. It reports state and gives no advice. |
| Context | The conversation is a JSON file the model may edit with shell commands. The harness reloads it when its hash changes, falls back to the last copy the API accepted when an edit is rejected, and keeps extra cache breakpoints so an edit doesn't lose the whole prompt cache. Automatic compaction exists, off by default. |
| Limits | A turn cap (1,000 in headless runs) and an optional cost cap per session. |
| Undo | Before each user message it commits the folder to a private git repository outside the project. Undo restores the files and refuses when later edits or another session overlap. It skips ignored files, files over 1 MB and anything outside the folder. |
| Security | No sandbox and no approval prompts. A user-configured hook can refuse a command before it runs. Project instruction files load only in folders the user trusted. An optional setting strips environment variables whose names look like keys, secrets or tokens. The docs recommend a container or VM. |
| Providers | OpenAI Responses (including sign-in with a ChatGPT plan), Anthropic by API key only, any OpenAI-compatible Chat Completions endpoint, GitHub Copilot (experimental), and gateways. |
| Platforms | macOS and Linux; WSL2 for the terminal and web UI. Native Windows is promised, and I saw no Windows path in the loop's process handling. |

## The paper's results, and how far to trust them

**What the authors report** (arXiv 2612.02442 v1, submitted 2026-12-01):

- Five benchmarks, three top models (GPT-6-astra, Claude Opus 5.5, Gemini 4 Carbon), 11 model-benchmark settings, 2 to 5 rounds each.
- Against each vendor's own harness: 5.1 points higher on average and 49% lower mean cost per task, best in every setting. With Claude Opus 5.5 on Terminal-Bench 4: 61.9% at $3.38 against Claude Code's 54.9% at $4.91.
- Ablations: turning automatic compaction on instead of self-managed context left scores unchanged and raised cost 7% to 19%. Adding Codex's prompt and tools back raised cost 53% to 68% and lowered scores 2.5 to 3.8 points.
- Behavior: Freehand ran scripts and pipelines in 85% of calls against Codex's 52%, and never polled, where Codex averaged 11.6 polls per task. A bash-only baseline with a fixed 30-second timeout was interrupted on 38 of 63 tasks, and on one task polled 334 times.
- With lower-tier models on Terminal-Bench 4 the order reverses: Claude Code beat Freehand by 6.7 points with Claude Sonnet 5.5, and Codex by 5.7 points with GPT-6 Sol.

**Evidence quality:**

| Claim | Source | Quality |
| --- | --- | --- |
| Lower cost with top models (about half) | Authors; one outside user's small test | **Plausible.** Large effect, significant in aggregate by the authors' tests. Baseline costs came from incomplete logs, which the authors say understates the gap. Issue #94 on the repository, by an outside user, reports 44% lower cost on Claude Code with a short prompt and bash only, on 6 tasks with 3 trials each and equal success. |
| Higher scores (+5.1 points) | Authors only | **Weak for any single setting.** The paper says 63 to 70 tasks over 3 to 5 rounds can't resolve 2 to 6 point gaps individually. The aggregate is significant by their own tests. |
| Faster | Authors only | **Weak.** Time is "normalized" with the authors' own corrections; a same-machine rerun over 44 tasks showed others 17% to 62% slower. |
| Self-managed context saves cost, not score | Authors' ablation | **Moderate, internal.** Two benchmarks. |
| Long prompt plus many tools is the main cost | Authors' ablation; issue #94 | **Moderate.** The ablation adds prompt and tools together, so it can't say which matters. |
| The meter helps | Nobody | **Untested.** The paper has no ablation that removes the footer. |
| Weaker models do better with a full harness | Authors, one benchmark | **Moderate, and against the authors' interest**, which makes it more credible. |
| Safe to run without approvals | Nobody | **Not claimed.** The paper says to run it in isolated containers with scoped credentials and reports no safety evaluation. |

My search found no independent rerun and no published rebuttal: only the paper, aggregator summaries and issue-tracker comments. Two open issues on the repository (#8 and #10) ask for the numbers to be verified.

One design asymmetry matters when reading the scores: on OSWorld the baselines used a GUI tool server while Freehand used only bash, so that comparison isn't a controlled one.

## How Mainbus differs before any comparison

Three facts shape every recommendation below.

1. **Mainbus sits on top of Claude Code.** A role's prompt is Claude Code's preset system prompt and tools, plus Mainbus's appended text. The appended text is about 555 words of protocol (`ROLE_PROTOCOL`), 92 words of trust rules, the role's instructions (about 60 to 200 words) and the ticket's data. The paper's audit puts mainstream harness prefixes at 1.2K to 15.1K tokens; Mainbus's layer is a small part of what a role reads.
2. **Mainbus's prompt carries a contract that Freehand doesn't have.** Freehand has one user, one agent and no rules. Mainbus has several roles, a user who is away, hand-offs, an acceptance bar and untrusted ticket text.
3. **Mainbus runs on the user's own machine, natively on Windows, often unattended.** Freehand assumes a container and a person watching.

## Idea by idea

| # | Idea | Freehand | Mainbus now | Recommendation | Risk | How to measure |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Prompt length | ~200 words, mechanics only | Claude Code's preset plus ~650 words of protocol and trust, plus role instructions; orchestrator ~4,100 words | **Try, as an experiment.** Keep the contract; move guard-enforced guidance into refusal messages; test the orchestrator's tool descriptions | Roles drift from the workflow; more cards; worse on Sonnet and Haiku | Ticket benchmark: cost, time, hand-backs, Reviewer findings, cards, stuck episodes |
| 2a | Model-set timeouts | 1 s to 24 h, default 120 s | Already model-set, default 120 s, capped at 30 min | **Keep.** Raise the cap only if data shows commands hitting it | A hung command holds a role longer | Time report's longest commands; count of commands ended at 30 min |
| 2b | Detached jobs | A `nohup` hint, untracked | Refused (#37); leftovers swept at exit | **Leave** | Would reopen the problem #37 closed | Not applicable |
| 3 | Meter | Footer after each model call | Usage recorded per turn; shown to the user, not the agent; context size not recorded | **Try later, as an experiment** | Agents cut corners to save cost; more tokens per call | Benchmark with and without; watch skipped tests and Reviewer findings |
| 4 | Model-managed context | Editable transcript file | Claude Code compaction; a fresh context per role through hand-offs | **Leave** the mechanism. **Adopt** the measurement: record when a role's context is compacted | None for measuring | Compactions per role run |
| 5 | Per-turn undo | Private git snapshot before each message | Worktree and branch per ticket; commits | **Leave for now.** A snapshot at role start is a possible small ticket | Slow on large folders; a false sense of safety | Whether users ask for it |
| 6 | Permissions | None; environment is the boundary | Guard, cards, hard stops, unattended mode | **Do not move the guard.** Learn two things: scrub secret-like environment variables, and count cards by reason | Scrubbing could break tools that need a token | Cards per ticket by reason; a list of variables an agent's shell sees |
| 7a | Providers | OpenAI, Anthropic by key, Chat Completions, Copilot | Claude Code by subscription; #129's plan | **Nothing new to adopt.** Note for #129's spike | Not applicable | Not applicable |
| 7b | Benchmark | 5 public benchmarks, 191 rounds | None | **Adopt:** a small benchmark of replayable tickets | Uses subscription quota; small samples mislead | It is the measuring tool |
| 8 | License | MIT | Not applicable | Ideas only; no code or prompt text taken | None | Not applicable |

### 1. Prompt length

**What must stay.** These lines are contract or safety, and no experiment should remove them:

- The five Mainbus tools and when each is used. Without them a role can't ask, hand off or report.
- "Work only inside the ticket's folder" and "never push, merge or delete branches".
- The `<ticket-data>` rule and the whole trust statement. They are the defense against instructions hidden in ticket text, files and web pages.
- "The user's own words are the acceptance bar."
- For Investigate tickets: never commit, and how the report is saved.

**What is guidance, and may be shortened or moved.** Each of these is already enforced or detected by code, so the prompt line only saves a wasted call:

- Run long commands in the foreground. The guard refuses background commands, and its refusal already explains what to do instead (`BACKGROUND_DENIED` in `policy.ts`).
- Use Edit and Write rather than shell writes; put scratch files in `$TEMP`. The guard enforces both and could explain them at the moment of refusal.
- "Your working directory is already the ticket's folder."
- "If you hit the same obstacle twice, stop." The stuck detector's repeated-failure rule catches this.
- In the default role instructions: which tests the Implementer runs and the Reviewer's test-skipping rules. This is the workflow guidance the paper argues against, but it also encodes what the user wants (cheap runs, full suites only at review), so it is the riskiest part to cut.

The lesson I'd take from Freehand here is its own stated one: enforce in the environment, explain at the point of refusal, and keep the standing prompt for what can't be enforced.

**The orchestrator.** Of its roughly 4,100 words, about 2,900 are tool descriptions inside the system prompt. Freehand lists tool details only when the model needs them. An experiment could move per-tool detail into each tool's own description and keep only the cross-tool rules in the prompt. I did not check how much the tool definitions already repeat.

**What Mainbus can't easily do.** The larger saving in the paper comes from replacing the underlying harness's prompt and its 20-plus tools with one shell tool. Mainbus could technically pass its own system prompt and a reduced tool list to Claude Code, but a bash-only role would write files through shell commands, which the guard can't check and which would raise a card each time. That conflicts directly with the guard, so I don't recommend it.

**How to measure it rather than just cut:**

1. Build the ticket benchmark (idea 7b) first.
2. Give the role prompt builder a named variant, and store the variant on each agent run.
3. Run each benchmark ticket under both variants, at least three times each, from the same base commit, with the same models and effort.
4. Compare per ticket, paired: cost and tokens (usage events), time to Review and time by category (the Time report), hand-backs (`role_hand_back` events), Reviewer findings, permission cards by reason, stuck episodes, and whether the criteria were met.
5. Decide in advance what counts: for example, adopt if cost or time falls by 15% or more with no rise in hand-backs or failed criteria. With 10 to 20 tickets only large effects are detectable. The paper could not resolve 2 to 6 point gaps with 63 tasks, so Mainbus should not claim small quality gains either.
6. Run the comparison separately for each model tier a role may use.

### 2. Model-set timeouts and detached jobs

**What #37 solved.** Agents started a command in the background, ended their turn to wait for it, and the run then failed or stalled because nothing wakes a role when a background job ends. The fix refuses background shell calls and the Monitor tool, raises the timeout cap to 30 minutes, and adds `report_waiting` so a quiet stretch isn't taken for being stuck.

**What Freehand does.** Its timeouts are model-set, as Mainbus's already are; the difference is the cap (24 hours against 30 minutes). Its detached jobs are a shell idiom with no bookkeeping.

**What the paper's evidence says.** It favors foreground waits. The costly behavior it documents is polling: 11.6 polls per task in Codex, 334 on one task in a harness with a short fixed timeout, and none in Freehand, which waited once for up to 24 minutes. That is the behavior #37 asks for.

**Would a model-managed detached job be safe in Mainbus?** Not as things stand:

- The stuck detector knows a command is running only while a tool call is open within its timeout (`commandRunning` in `stuck/rules.ts`). A detached job is invisible to it, so the role would look idle or stuck.
- The process sweep ends everything a role's process left behind when the role exits (`processes/sweep.ts`). That is deliberate, and it would kill a detached job at hand-off.
- After a restart, a resumed role has no handle on a job from before.
- The guard treats a lone `&` as a command it can't read, so each such command would raise a card.

**Recommendation.** Keep #37 as it is. If long commands turn out to hit the 30-minute cap, raise the cap (and the detector's matching constant) rather than allow detaching. If a real need appears, such as a server that must stay up across several commands, the safe shape is a job that Mainbus itself starts, tracks and ends, not one the model backgrounds.

### 3. The meter

**What Mainbus has.** A usage event per turn with tokens per model, an API-equivalent cost and the duration. The user sees these in the Time report. Agents don't. Mainbus doesn't record context size at all: the context measurement that #107 proposed isn't in the code.

**Would showing it change behavior?** Nobody knows. The paper never tests Freehand without its footer. Issue #94's port included a meter but didn't isolate it.

**Risks specific to Mainbus:**

- A role that sees its cost may skip the work the user wants done, such as the Reviewer's full test run.
- On a subscription login the cost figure is an equivalent, not money spent, and may mislead.
- A Mainbus "turn" is a whole agent loop, so a per-call footer would need a hook after each tool call, adding tokens to every call.

**Recommendation.** Try it later, as an experiment, once the benchmark exists. Start with elapsed time and context size only, without cost, for one role. Recording context size is worth doing regardless, because #107's rotation needs it.

### 4. Model-managed context

**Freehand's result.** Letting the model edit its transcript saved 7% to 19% in cost and changed no scores. Use rose with task length. Two issues on the repository (#70 and #84) describe sessions left unusable after a bad transcript edit or a rejected message.

**Mainbus's position.** Claude Code owns the transcript, and Mainbus can't offer editing without writing its own loop, which #129 already advised against. Mainbus has a stronger control of its own: each role starts with a fresh context and a hand-off written for it. #107 recommended the same idea for the orchestrator (rotate to a fresh session with an engine-built digest) and said to leave roles alone unless they compact often.

**Recommendation.** Leave transcript editing. Do the measuring #107 asked for: record each compaction in a role's run, so there is evidence of whether roles ever reach it. If they rarely do, the question is closed.

### 5. Per-turn undo

**Freehand's design.** A private git repository per folder, a commit before each user message, and a restore that refuses when authorship is unclear. It is careful work, and its docs say plainly it is not a backup.

**Mainbus's position.** Every ticket has its own worktree and branch, the user's checkout is untouched, and work reaches the base branch only through a merge the user confirms. The damage an agent's turn can do is already contained to a branch that can be discarded. The orchestrator's ticket edits have their own Undo.

**Where a gap might be.** When a role is replaced or redirected, the next agent inherits the half-finished files. A snapshot taken when a role starts (a commit on a private ref, the project's history untouched) would allow "replace it and discard what it changed". I found no evidence that users need this.

**Recommendation.** Leave for now. I list it last among the proposed tickets, for the user to judge.

### 6. Permissions

**Where the guard should not move:**

- Credential files are never readable, and no saved rule can allow them.
- Destructive pushes, and commands the parser can't read, always stop for the user.
- Work stays inside the ticket's folder and its scratch folder.
- Ticket text, files and web pages are data and can't grant authority.
- Unattended mode's hard stops still wait for the user.

Freehand does not argue otherwise. Its paper says permissions and sandboxing belong to the environment, and its security page says a manipulated model can do anything a command can. Mainbus has no container around it, so the guard is the environment. Removing approvals would mean an unattended agent with the user's credentials and network.

**Worth learning:**

- **Environment variables.** Freehand can strip variables named like keys, secrets or tokens from the commands' environment. Mainbus passes the user's whole environment to its agents except the Claude sign-in variables and the temp folders (`childEnv` in `sdkRuntime.ts:145`). The guard protects credential files, but a token in an environment variable is readable by any command. This is the one concrete security idea in Freehand that Mainbus lacks, and it deserves its own look, since some tools need their token.
- **Fewer, better cards.** The paper's most efficient behavior (scripts and pipelines in 85% of calls) is the kind of command Mainbus's guard finds hardest to read. Mainbus should know what that costs: count cards per ticket by the guard's reason. The replay fixture (`src/engine/permissions/fixtures/cards.json`) is a start. The count shows which reasons deserve a smarter parser and which a clearer refusal message.

### 7. Providers and benchmarks

**Providers: nothing that changes #129.**

- Freehand reaches Anthropic by API key only. Mainbus uses the subscription login.
- It has no Agent Client Protocol support (an open request, issue #67) and no approval callback. Its one checkpoint is a user-configured hook that can refuse a command. A Mainbus runtime wrapping Freehand would have to hang the guard on that hook and would lose the file-tool shapes the guard reads.
- It is alpha, Python, and not yet native on Windows.
- It does show that a provider-neutral loop can be small when it has one tool. That doesn't change #129's advice against Mainbus writing its own, because the cost #129 named was the tools, the edit semantics and the guard's shapes, not the loop.
- One detail for #129's notes: Freehand keeps several cache breakpoints so that changing early context doesn't discard the prompt cache. This matters only if Mainbus ever owns a loop.

**Benchmark: yes, Mainbus should have its own, and small.**

- **What:** 10 to 20 finished tickets from Mainbus's own board, chosen across sizes and kinds. Each is stored as a base commit, the user's words, the spec and the criteria.
- **How:** each is replayed in a throwaway clone with a temporary data home, as the e2e tests already do, under a named variant of prompt, lineup or model.
- **Scores:** cost and tokens, time to Review and by category, hand-backs, Reviewer findings, cards by reason, stuck episodes, compactions, and whether the project's tests pass at the end.
- **Limits to state up front:** it spends subscription quota, so it must respect the fleet's usage limit; results vary between runs, so three or more runs per variant; and it can show large cost and time changes and catch regressions, not prove small quality gains.

### 8. License and reuse

Freehand is MIT-licensed. Everything above is described in my own words, and nothing here needs its code or its prompt text.

## Proposed tickets, in order

Experiments are marked. None is authorized by this report.

1. **Per-ticket run metrics in one place.**
   - Scope: alongside the Time report, give each ticket its cost and tokens, hand-backs, permission cards by guard reason, stuck episodes and context compactions. Record compaction events in role runs (#107 asked for this).
   - Criteria: the report and the orchestrator's time tool show these per ticket and averaged over recent tickets; a test covers each count.
2. **A small benchmark of replayable tickets.**
   - Scope: a stored set of 10 to 20 past tickets (base commit, the user's words, spec, criteria); a command that replays one in a throwaway clone and temporary data home under a named variant; a results file using ticket 1's metrics. Store the variant on each agent run.
   - Criteria: the same ticket can be replayed twice with two variants and compared; replays never touch the user's board or data home; the fleet usage limit is respected.
3. **Experiment: a shorter role prompt.** Blocked by 1 and 2.
   - Scope: a variant that keeps every contract and trust line, and moves the guidance the guard already enforces (foreground commands, Edit rather than shell writes, the scratch folder) into the guard's refusal messages. Run the benchmark with both variants, on each model tier roles may use.
   - Criteria: a written comparison with the decision rule set before the runs; no contract or trust line removed; the default changes only if the user accepts the result.
4. **Investigate: environment variables an agent's commands can read.**
   - Scope: list what a role's shell inherits today; propose which secret-like variables to withhold and which tools would break.
   - Criteria: a report with a recommended list and its risks. No code changes.
5. **Experiment: the orchestrator's tool descriptions.** Blocked by 2, or measured on recorded orchestrator conversations.
   - Scope: move per-tool detail from the system prompt into each tool's own description; keep the cross-tool rules. Compare tokens per turn and whether the orchestrator's proposals stay correct on a set of recorded requests.
   - Criteria: the comparison is written up; every safety rule in the orchestrator prompt is unchanged.
6. **Measure: commands that reach the 30-minute cap.**
   - Scope: from stored events, count commands ended by the cap, per workspace.
   - Criteria: a number, and a recommendation to raise the cap or leave it. Detached jobs stay refused.
7. **Experiment: a meter line for one role.** Blocked by 1 and 2.
   - Scope: after each tool call, give the Implementer its elapsed time and context size (not cost). Compare with the benchmark, watching for skipped tests and Reviewer findings.
   - Criteria: a written comparison; off by default.
8. **For the user to judge: a snapshot when a role starts.**
   - Scope: a commit of the worktree on a private ref at role start, and a "discard what this role changed" choice when replacing a role.
   - Criteria: the project's branches and index are untouched; restore refuses when it can't be exact.

**Not proposed:** detached jobs, model-edited transcripts, a bash-only tool set, removing or loosening the guard, and Freehand as a second runtime. The reasons are in the sections above.

## What I couldn't verify

- **I read every web page through a tool that summarizes it**, not as raw text. Figures quoted from the paper and README came through that summary and could carry transcription errors. Check the tables in the paper before quoting them elsewhere.
- **I did not run Freehand**, any benchmark, or any Mainbus experiment. Every behavioral claim about Freehand is from its code and docs as summarized.
- **Parts of the paper I did not see:** the appendix with pinned baseline versions and configurations, the appendix describing the prompt, and whether baselines ran with approvals on or off. The paper has no limitations section that I found; the limits above come from its statistics appendix.
- **Freehand files I did not read:** `runtime/compaction.py`, `control.py`, `hooks.py`, `mcp.py`, the desktop app and the tests. The last 388 characters of `agent.py` were not read.
- **Issue #94** is one outside user's report with its own caveats (6 tasks, success at ceiling, no separate ablations). I did not reproduce it.
- **Claude Code's own prompt size** under Mainbus: I did not measure how many tokens the preset and its tools add, so I can't say what share of a role's prefix Mainbus's text is.
- **Whether Claude Code can report context size mid-run** to a role under a subscription login. #107 proposed a spike for this and it has not been done.
- **How much the orchestrator's tool definitions repeat** the descriptions in its system prompt.
- **How often Mainbus's roles hit the 30-minute cap, compact their context, or raise cards for unreadable commands.** Tickets 1 and 6 exist to find out.

## Sources

- Repository and README: https://github.com/microsoft/FreeHand
- Runtime prompt: https://raw.githubusercontent.com/microsoft/FreeHand/main/src/freehand/prompt.md
- Agent loop: https://raw.githubusercontent.com/microsoft/FreeHand/main/src/freehand/runtime/agent.py
- Providers: https://raw.githubusercontent.com/microsoft/FreeHand/main/src/freehand/runtime/providers.py
- Snapshots (undo): https://raw.githubusercontent.com/microsoft/FreeHand/main/src/freehand/snapshots.py
- Context bar: https://raw.githubusercontent.com/microsoft/FreeHand/main/src/freehand/meter.py
- Usage: https://raw.githubusercontent.com/microsoft/FreeHand/main/docs/usage.md
- Configuration: https://raw.githubusercontent.com/microsoft/FreeHand/main/docs/config.md
- Security: https://raw.githubusercontent.com/microsoft/FreeHand/main/docs/security.md
- Benchmarks: https://raw.githubusercontent.com/microsoft/FreeHand/main/docs/benchmarks.md
- File tree: https://api.github.com/repos/microsoft/FreeHand/git/trees/main?recursive=1
- Repository metadata: https://api.github.com/repos/microsoft/FreeHand
- Issues: https://github.com/microsoft/FreeHand/issues (notably #8, #10, #67, #70, #84)
- Outside user's port to Claude Code: https://github.com/microsoft/FreeHand/issues/94
- Paper, abstract: https://arxiv.org/abs/2612.02442
- Paper, full text: https://arxiv.org/html/2612.02442v1
- Project page (found by search, not read): https://microsoft.github.io/FreeHand/
- Mainbus reports: `docs/investigations/2026-11-19-129-investigate-supporting-other-model-provi.md`, `docs/investigations/2026-11-09-107-investigate-a-memory-system-for-mainbus.md`
