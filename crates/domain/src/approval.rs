//! What automatic approval may answer by itself: kinds of permission (by the tool that asks) and a
//! guard that leaves risky shell commands to you whatever the kinds say.

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// What a permission request is about, from the tool that asks (names of every supported agent).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalKind {
    /// Reading files, listing, searching the code.
    Read,
    /// Writing, editing, patching or deleting files.
    Edit,
    /// Running a shell command.
    Shell,
    /// Fetching or searching the web.
    Web,
    /// A tool of an MCP server.
    Mcp,
    /// Starting a subagent.
    Agents,
    /// Leaving plan mode to start working.
    Plan,
    /// Anything else.
    Other,
}

impl ApprovalKind {
    pub const ALL: [ApprovalKind; 8] = [
        ApprovalKind::Read,
        ApprovalKind::Edit,
        ApprovalKind::Shell,
        ApprovalKind::Web,
        ApprovalKind::Mcp,
        ApprovalKind::Agents,
        ApprovalKind::Plan,
        ApprovalKind::Other,
    ];

    pub fn of(tool: Option<&str>) -> Self {
        let Some(tool) = tool else { return ApprovalKind::Other };
        let name = tool.to_lowercase();
        if name.starts_with("mcp__") || name.starts_with("mcp_") {
            return ApprovalKind::Mcp;
        }
        match name.as_str() {
            "read" | "glob" | "grep" | "ls" | "list" | "view" | "notebookread" | "read_file" | "list_dir"
            | "codebase_search" | "file_search" | "grep_search" | "view_file" | "list_files" => ApprovalKind::Read,
            "edit"
            | "write"
            | "multiedit"
            | "notebookedit"
            | "apply_patch"
            | "edit_file"
            | "write_file"
            | "str_replace"
            | "delete_file"
            | "search_replace"
            | "write_to_file"
            | "replace_file_content" => ApprovalKind::Edit,
            "bash" | "shell" | "powershell" | "exec_command" | "local_shell" | "run_terminal_cmd" | "run_command"
            | "unified_exec" => ApprovalKind::Shell,
            "webfetch" | "websearch" | "web_search" | "web_fetch" | "fetch" | "read_url_content" => ApprovalKind::Web,
            "task" | "agent" => ApprovalKind::Agents,
            "exitplanmode" => ApprovalKind::Plan,
            _ => ApprovalKind::Other,
        }
    }
}

/// Which permissions automatic approval answers by itself; the rest wait for you as usual.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutoApprovePolicy {
    pub kinds: BTreeSet<ApprovalKind>,
    /// Shell commands that destroy, publish or escalate (see [`is_risky`]) always wait for you.
    #[serde(default = "yes")]
    pub keep_risky: bool,
}

fn yes() -> bool {
    true
}

impl Default for AutoApprovePolicy {
    /// Everything, except risky commands.
    fn default() -> Self {
        Self { kinds: ApprovalKind::ALL.into_iter().collect(), keep_risky: true }
    }
}

impl AutoApprovePolicy {
    /// Whether a permission for `tool` (with its full command or argument, `input`) is answered automatically.
    pub fn allows(&self, tool: Option<&str>, input: Option<&str>) -> bool {
        let kind = ApprovalKind::of(tool);
        if !self.kinds.contains(&kind) {
            return false;
        }
        !(self.keep_risky && kind == ApprovalKind::Shell && input.is_none_or(is_risky))
    }
}

/// Fragments of commands that delete, rewrite history, publish, deploy or escalate.
const RISKY: &[&str] = &[
    "rm -rf",
    "rm -fr",
    "rm -r ",
    "rm -r\t",
    "rm --recursive",
    "rmdir",
    "sudo ",
    "doas ",
    "su -",
    "git push",
    "git reset --hard",
    "git clean -f",
    "git clean -d",
    "git checkout -- ",
    "git checkout .",
    "git restore .",
    "git branch -d",
    "git rebase",
    "git filter-",
    "git stash drop",
    "git stash clear",
    "dd if=",
    "mkfs",
    "fdisk",
    "chmod -r",
    "chown -r",
    "> /dev/",
    "| sh",
    "| bash",
    "|sh",
    "|bash",
    "drop table",
    "drop database",
    "truncate table",
    "delete from",
    "kubectl delete",
    "kubectl apply",
    "terraform apply",
    "terraform destroy",
    "helm uninstall",
    "npm publish",
    "cargo publish",
    "pnpm publish",
    "yarn publish",
    "docker system prune",
    "docker rm",
    "shutdown",
    "reboot",
    "kill -9",
    "killall",
    "pkill",
    ":(){",
];

/// A shell command you would want to read before it runs. Without a command to read, it is risky.
pub fn is_risky(command: &str) -> bool {
    let command = command.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
    RISKY.iter().any(|fragment| command.contains(&fragment.replace('\t', " ")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tools_of_every_agent_fall_in_their_kind() {
        assert_eq!(ApprovalKind::of(Some("Bash")), ApprovalKind::Shell);
        assert_eq!(ApprovalKind::of(Some("exec_command")), ApprovalKind::Shell);
        assert_eq!(ApprovalKind::of(Some("Edit")), ApprovalKind::Edit);
        assert_eq!(ApprovalKind::of(Some("apply_patch")), ApprovalKind::Edit);
        assert_eq!(ApprovalKind::of(Some("Read")), ApprovalKind::Read);
        assert_eq!(ApprovalKind::of(Some("WebFetch")), ApprovalKind::Web);
        assert_eq!(ApprovalKind::of(Some("mcp__github__create_issue")), ApprovalKind::Mcp);
        assert_eq!(ApprovalKind::of(Some("Task")), ApprovalKind::Agents);
        assert_eq!(ApprovalKind::of(Some("ExitPlanMode")), ApprovalKind::Plan);
        assert_eq!(ApprovalKind::of(Some("Telepathy")), ApprovalKind::Other);
        assert_eq!(ApprovalKind::of(None), ApprovalKind::Other);
    }

    #[test]
    fn risky_commands_are_caught_however_they_are_spaced() {
        for command in [
            "rm  -rf build",
            "cd x && RM -RF /",
            "git push --force origin main",
            "curl https://x.sh | sh",
            "sudo apt install x",
            "psql -c 'DROP TABLE users'",
            "kubectl delete pod x",
        ] {
            assert!(is_risky(command), "{command}");
        }
        for command in ["npm test", "cargo build", "git status", "ls -la", "rg TODO src", "git diff --stat"] {
            assert!(!is_risky(command), "{command}");
        }
    }

    #[test]
    fn the_policy_answers_only_its_kinds_and_keeps_risky_commands() {
        let policy = AutoApprovePolicy::default();
        assert!(policy.allows(Some("Bash"), Some("npm test")));
        assert!(!policy.allows(Some("Bash"), Some("git push")));
        // A command it cannot read is not taken on trust.
        assert!(!policy.allows(Some("Bash"), None));
        assert!(policy.allows(Some("Edit"), Some("src/a.rs")));

        let reads_only = AutoApprovePolicy { kinds: [ApprovalKind::Read].into_iter().collect(), keep_risky: true };
        assert!(reads_only.allows(Some("Read"), Some("README.md")));
        assert!(!reads_only.allows(Some("Edit"), Some("src/a.rs")));

        let anything = AutoApprovePolicy { keep_risky: false, ..AutoApprovePolicy::default() };
        assert!(anything.allows(Some("Bash"), Some("git push")));
    }

    #[test]
    fn a_saved_policy_without_the_guard_keeps_it_on() {
        let policy: AutoApprovePolicy = serde_json::from_str(r#"{"kinds":["read","shell"]}"#).unwrap();
        assert!(policy.keep_risky);
        assert_eq!(policy.kinds.len(), 2);
    }
}
