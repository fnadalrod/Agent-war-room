# App terminals, launching, resuming and typing

> Leaf of `desktop.mdc`. Read it before touching `pty.rs`, `launch.rs`, `desktop/tmux.rs::send_text` or
> the xterm panel.

## PTYs (pty.rs)

`PtyManager::spawn` runs a process in a PTY with `AWR_PTY_ID=<id>` in its env: its hooks carry that id,
which links the session to the terminal (`TerminalHost::pty_id`). A reader thread pumps output to the
sink (Tauri event `pty://output`, base64 because a chunk can split a UTF-8 char) and keeps 1 MB of
scrollback for re-attaching. Closing the window keeps PTYs alive (app lives in the tray).

## Launching (launch.rs::DesktopLauncher)

- App target: `$SHELL -l -c "exec claude [--resume <id>]"` with the selected `AWR_LANG` in its environment — a login shell because desktop-launched
  apps don't have `~/.local/bin` in `PATH`. On Windows: `%ComSpec% /D /C claude …` (cmd finds both
  `claude.exe` and npm's `claude.cmd`). Inherited Claude session markers are scrubbed
  (`hooks-claude-reference.md`).
- Resume runs in the session's **exact cwd** (`Session::launch_dir`): Claude stores sessions per
  directory. The id is validated (`[A-Za-z0-9-]`) before reaching a shell.
- `LaunchOptions` (`option_args`) add the chosen flags: Claude `--model`, `--effort`,
  `--permission-mode`; Codex `-m`, `-c model_reasoning_effort=…`; Cursor `--model`; then `-- '<first
  prompt>'`. Option values are names (`[A-Za-z0-9._:-[]/=]`, else refused) and every value is quoted
  (`shell_quote`: single quotes on Unix; on Windows `cmd` cannot neutralise `"`, `%` or `!`, so text
  with them, or ending in a backslash, is refused). For Warp the prompt's newlines become spaces: Warp types the
  command line and a newline would be Enter.
- Warp target: writes a Tab Config `awr-<id>.toml` in `~/.local/share/warp-terminal/tab_configs/`
  (swept after 24 h) and opens `warp://tab_config/<stem>`. Warp URIs can't run commands; tab configs can.
  Its shell command is prefixed with the selected `AWR_LANG` because Warp does not inherit a PTY spec.
  **Unverified live**: whether Warp picks up a new file without restarting.

## Typing into a session (launch.rs::TerminalInput)

PTY → write text, wait ~60 ms, then `\r` (sent together, Enter would be taken as a pasted newline).
tmux → `send-keys -l <text>` then `Enter`. Konsole (Linux, `desktop/konsole.rs`) → its DBus API:
`org.kde.konsole-<pid of the konsole in the ancestry>`, the `/Sessions/<n>` whose
`foregroundProcessId` is the agent (else whose shell `processId` is in its lineage), `sendText`
the text, ~60 ms, then `sendText "\r"`. **Unverified live** (typing into the user's Konsole needs
their go-ahead). Anything else (Warp has no API to type into a pane) → error "use Go to".
`TerminalHost::typable` → `SessionView.can_type` tells the front where replies can go.

## Claude's suggested next prompt (suggestion.rs)

Claude Code never writes its prompt suggestion to the transcript or a hook: it paints it on its empty
input line as `❯` + no-break space + **SGR 2 (dim)** text; what you type is plain. So it is read off
the screen where the app sees one: the app terminal (`PtyManager::screen`, a `vt100` parser fed by the
pump) or tmux (`tmux::capture`, `capture-pane -p -e`, parsed by `rows_from_ansi`). Konsole and Warp
expose no screen → none. `SessionInput::suggestion` → `prompt_suggestion` (only Claude, alive,
`AwaitingInput`) → front `useSuggestion` polls every 2.5 s while the reader shows it. Seen on Claude
Code 2.1 (December 2026); if its input line changes, `suggestion.rs` tests hold the real shape.

## Driving Claude's TUI in a raw PTY (tests)

Without a terminal emulator the TUI's queries go unanswered and keys get lost. Answer DA1
(`\x1b[?62;22c`) and XTVERSION, wait ~1 s before keys, send Down as `\x1b[B`. xterm.js does all this
in the app. Output contains cursor-positioning codes between words: match words, not phrases.
