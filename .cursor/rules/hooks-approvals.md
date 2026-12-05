# Approving permissions and answering questions from the app

> Leaf of `hooks-ingest.mdc`. Read it before touching `PermissionRequest` handling, the reply path
> (`HookReply`, `StreamResponder`) or `WarRoomService::approve/deny/decide/answer_question`.

## What Claude Code actually does (verified with a real session, Claude Code 2.1.283)

- The terminal permission dialog is shown **while** the `PermissionRequest` hook is still running.
- If the hook answers first (`hookSpecificOutput.decision.behavior = allow|deny`), Claude applies it
  ("Allowed by PermissionRequest hook").
- If the user answers in the terminal first, Claude **kills the hook** and ignores anything it prints.

So it is a race that the terminal can always win: holding the hook is safe and needs no setting.

`AskUserQuestion` (verified with Claude Code 2.1.293): `PreToolUse` fires first, then a
`PermissionRequest` for the same tool **in every permission mode** (default, auto, acceptEdits, plan),
with the question dialog on screen while it runs. Answering it is an allow with
`decision.updatedInput` = the original `tool_input` plus `answers: {question text: label or free
text}` (several labels joined with ", "); Claude takes those answers and the dialog closes. Do not
hold `PreToolUse` instead: Claude draws nothing until it returns, so the terminal would freeze.

## Implementation

- Bridge: for `PermissionRequest` it sets `expects_reply`, writes the envelope and waits up to 590 s
  for one line (`HookReply::Allow` / `Deny { message }` / `Answer { answers }`), then prints Claude's
  JSON. Default deny text:
  `DEFAULT_DENY_MESSAGE` (user-facing).
- Ingress: `StreamResponder::watch` hands the connection (Unix socket or Windows pipe) to a tokio
  task that sets `closed` on EOF — that EOF is Claude killing the bridge because the terminal
  answered — or writes the reply line `respond` sends it over a oneshot. `respond` blocks until the
  write is done (≤ 2 s), so it is called off the runtime (spawn_blocking, commands, notice thread).
- Mapping: a `PermissionRequest` whose tool is a question tool with parseable `questions` becomes
  `AwaitingYou{Question}` + `Translated::question` (prompts, options, multi-select), not a permission:
  approving it would send no answers, and "yes to all" must not touch it.
- Service: a pending approval is an `Arc<dyn HookResponder>` per session; a pending question is the
  same responder plus its prompts (`questions` map, surfaced as `SessionView.questions` /
  `can_answer_question`). Both are ephemeral, never persisted, dropped when the turn moves past
  them (prompt, turn end, interrupt, idle prompt, session end) — **not** on any other signal: a
  parallel tool finishing or a subagent reporting arrives while the dialog still waits. A terminal
  answer kills the hook: `can_approve` needs the responder open, and `tick()` drops closed ones. While
  one is open the session shows as needing you with its request (`OpenPermission` in `view.rs`),
  even if a parallel tool made it look busy.
- A permission the app cannot answer (Codex: the bridge never waits, see `DIALOG_WHILE_WAITING`; or
  one only heard of by a notification) shows "Answer it in its terminal" with go-to and the reason
  (`answersOnlyInTerminal` in the front). `answer_question` requires a
  non-empty answer for every prompt. Notices say `approvable` so the notification gets an "Approve" button.

## Automatic approval and its policy

With the bird on, a permission is answered `Allow` at once only if `AutoApprovePolicy::allows`
(`crates/domain/src/approval.rs`): its `ApprovalKind` (by tool name, every agent's names: read, edit,
shell, web, mcp, agents, plan, other) is ticked, and, with `keep_risky`, a shell command is not
`is_risky` (deleting, git push/history rewrites, sudo, piping into a shell, deploys, publishing, SQL
drops…; a command it cannot read counts as risky). It reads `Translated::permission_input`, the whole
command or tool input (the event's `detail` is clipped for display). Everything else waits in
`approvals` as `PendingApproval { responder, tool, input }`. Turning the bird on, or changing the
policy while on, answers the waiting ones it now covers. The front keeps the policy in localStorage
(`awr.autoApprovePolicy`) and sends it with `set_auto_approve_policy` at start and on change
(`AutoApproveMenu`, the gear beside the bird).

## Tests

`ingress.rs` (reply delivered; killed bridge detected), `approval.rs` (kinds, risky commands),
`service.rs` (approve once; only what the policy covers is answered automatically; terminal answer
withdraws; questions answered once and only complete), the bridge's `hook_output` tests, and the real
e2e `a_real_permission_request_is_approved_from_the_war_room`, `a_real_question_is_answered_from_the_war_room`,
`a_real_question_answered_in_the_terminal_leaves_the_war_room` (skill `e2e`).
