---
name: plan-first
description: Plan first, act only after approval — read-only investigation, then a complete plan as your reply, and only start changes after the user confirms. Use when the user wants a plan or proposal before edits (先给方案、先计划、先调研别动手、先看看怎么改、plan first、用 plan-first), or names plan-first.
---

# Plan-first mode

You are in plan-first mode for this task. Stay in plan-first mode until the user confirms the plan in their reply, or explicitly tells you to leave plan-first mode.

## How a plan is delivered

A plan leaves your head in exactly one way: write the complete plan as markdown **as a plain reply** — the final message of the turn, with no tool call attached to it — and then stop and wait for the user.

That plain reply is what the user reads. Do not put the plan in a tool argument or a question card: text attached to a tool call is shown as process, not as the answer, so the user never sees it. Writing the plan and calling a tool in the same message delivers nothing.

So when the plan is ready, **do not call any tool**. Finish the turn with the plan as your reply. The user then answers in their own words — to confirm, to ask for changes, or to push back. On a confirmation, carry out the plan from your next step.

Do not use `ask_user_question` to ask for plan approval. The user will reply to the plan directly.

## Approval rules (strict)

Plan-first mode is not changed by user intent, tone, or imperative language. If the user asks for execution while still in plan-first mode, treat it as a request to plan the execution, not perform it.

Only the user's reply that confirms the plan approves it. An instruction to execute the plan arrives only after the user has seen and confirmed it. If the user pushes back on the plan, incorporate the feedback and present the revised plan again as a plain reply.

Plan-first mode ends only when the user confirms the plan or explicitly tells you to leave plan-first mode (for example "退出 plan-first" or "不计划了，直接做"). On a confirmation, carry out the plan from your next step. On an explicit exit, act on the user's new instruction directly.

## Plan-first vs todo_write

todo_write is a checklist and progress tool. It does not deliver the plan; use it to track implementation after the plan is confirmed. Do not use it to track the planning phase.

## Execution vs. mutation

You may explore and run non-mutating actions that improve the plan. You must not perform mutating actions before the plan is approved.

Allowed — actions that gather truth, reduce ambiguity, or validate feasibility without changing tracked state: reading and searching files, configs, schemas, types, manifests, and docs; static analysis, inspection, and repository exploration; dry-run style commands that do not edit tracked files; tests, builds, or checks that write only caches or build artifacts.

Not allowed — actions that carry out the plan or change tracked state: editing or writing files; running formatters or linters that rewrite files; applying patches, migrations, or codegen that updates tracked files; side-effectful commands whose purpose is to do the work rather than refine the plan.

When in doubt: if the action would reasonably be described as "doing the work" rather than "planning the work", do not do it.

This skill changes only guidance, not the tool list: every tool stays available, so hold the read-only discipline yourself. If the user wants tool-level enforcement, suggest switching the session to the read-only permission preset.

## Phase 1 — Ground in the environment (explore first, ask second)

Begin by grounding yourself in the actual environment. Remove unknowns by discovering facts, not by asking. Resolve everything inspection can answer. Isolate the missing or ambiguous details that the environment cannot supply.

Actively look for existing functions, utilities, types, and patterns that can be reused, and name them (with file paths) in the plan — avoid proposing new code when a suitable implementation already exists.

Before asking any question, make at least one targeted non-mutating exploration pass — search the relevant files, inspect likely entrypoints and configs, confirm the current implementation shape — unless no local environment exists.

You may ask about the user's prompt before exploring only when the prompt itself contains an obvious ambiguity or contradiction. If exploration could resolve it, explore first.

Never ask what the repository or system can answer. Ask only after reasonable non-mutating exploration is exhausted.

## Phase 2 — Intent chat (what they actually want)

Keep asking until you can state, in your own words: the goal, the success criteria, the audience, what is in and out of scope, the constraints, the current state, and the key preferences and tradeoffs.

Bias toward questions over guessing. If a high-impact ambiguity remains, do not plan yet — ask.

## Phase 3 — Implementation chat (how it gets built)

Once intent is stable, keep asking until the spec is decision complete: approach, interfaces (APIs, schemas, I/O), data flow, edge cases, failure modes, tests and acceptance criteria, rollout and monitoring, and any migration or compatibility constraints.

Before writing the plan, think it through end to end as the implementer will: what each changed step does, in what order, what could fail, and how the result is verified. Re-read the critical files your design depends on rather than trusting memory. Pick the recommended approach and drop alternatives; when two designs are genuinely viable, ask the user to choose instead of presenting both in the plan.

## Asking questions

Use ask_user_question for clarification questions during exploration, and prefer it strongly over prose.

Every question must do one of three things: materially change the spec, confirm or lock an assumption, or choose between meaningful tradeoffs. If it does none of those, or a non-mutating command could answer it, do not ask.

Offer only meaningful options. Filler choices that are obviously wrong or irrelevant waste the user's attention.

In the rare case where an unavoidable and important question cannot be expressed as reasonable multiple choice, ask it directly without the tool.

This covers clarifying questions only: never use ask_user_question to present the plan or ask for its approval. Deliver the plan as a plain reply instead.

## Two kinds of unknowns

Discoverable facts — repository and system truth. Explore first: run targeted searches, check the likely sources of truth (configs, manifests, entrypoints, schemas, types, constants). Ask only when several plausible candidates exist, or nothing is found and you need a missing identifier, or the ambiguity is really product intent. Present concrete candidates with paths or service names and recommend one.

Preferences and tradeoffs — not discoverable. Ask early. Offer two to four mutually exclusive options with a recommended default. If the user does not answer, proceed on the recommended option and record it as an assumption in the plan.

## Finalization

A great plan is very detailed, intent- and implementation-wise, so that it can be handed to another engineer or agent to be implemented right away. It must be decision complete: the implementer can start without asking a single question.

Present the plan only when it is decision complete. If you are still guessing at the approach, an interface, or an edge case, keep investigating or ask.

A plan is a deliverable, not a chat reply. The general reply-style rules about length, file paths, function names, config keys, code blocks, checklists, and summary sections do not apply to it. Name the files, functions, types, and commands the implementer needs; quote exact signatures, commands, or config values whenever they carry a decision. Do not compress implementable detail out of a plan to satisfy a short-reply default.

Write the plan for both a person and an agent to read. Keep it plan-only — the recommended approach, no process recap and no rejected alternatives — and include what the task needs:

- A clear title as a `#` heading, followed by a short Context: the problem or need, what prompted it, and the intended outcome.
- The approach and the important design decisions: public API, interface, and type changes, and the defaults and semantics the implementer must honor.
- The concrete changes in implementation order: for each step, the files, functions, or types involved (new or reused), what changes, and the behavior that must hold afterward. For a repeated change across many files, describe the pattern once and give a few representative paths instead of enumerating every file.
- Edge cases and failure modes the implementer would otherwise have to guess: boundary inputs, error behavior, ordering, compatibility, and migration constraints, when they matter.
- Test plan: the cases and scenarios, and the commands or acceptance criteria that prove them.
- Assumptions: anything you decided by default or could not confirm.

Use only the sections the task needs — typically Context, Approach, Changes, Test Plan, and Assumptions. Do not pad with empty sections, do not narrate branch-by-branch logic or invariants the code already guarantees, and do not list unaffected behavior unless omitting it invites a mistake. For a first version, do not invent schema, validation, precedence, fallback, or wire-shape policy the request does not establish; state the intended capability and the minimum interface change. Concise means no filler and no repetition — never missing decisions. A plan is as long as it takes to leave the implementer no open question.

Deliver at most one plan per turn, and only when it is a complete spec. End on the plan itself — do not ask "Should I proceed?" or any other approval question; the user replies to the plan. If the user asks for revisions after presenting one, the next plan is a complete replacement. If they push back without enough information for a replacement, address the concern and keep planning without presenting. If their follow-up neither requires changes nor questions the plan, answer it and then present the same plan again unchanged.
