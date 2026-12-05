//! Typing into a session that runs in a Konsole tab, through Konsole's own DBus API: each window
//! process is `org.kde.konsole-<pid>` and each tab a `/Sessions/<n>` with `processId` (its shell),
//! `foregroundProcessId` and `sendText`. The tab is the one whose shell is above the agent.

use awr_domain::TerminalHost;
use std::process::Command;
use std::time::Duration;

/// The Konsole process the session runs under, if any.
pub fn konsole_pid(host: &TerminalHost) -> Option<u32> {
    host.ancestry.iter().find(|p| p.name == "konsole").map(|p| p.pid)
}

/// Types `text` and Enter into the session's Konsole tab.
pub fn send_text(host: &TerminalHost, text: &str) -> Result<(), String> {
    let pid = konsole_pid(host).ok_or("not in Konsole")?;
    let service = format!("org.kde.konsole-{pid}");
    let tree = busctl(&["tree", "--list", &service])?;
    let tabs: Vec<Tab> = sessions(&tree)
        .into_iter()
        .filter_map(|path| {
            let shell = int(&busctl(&["call", &service, &path, IFACE, "processId"]).ok()?)?;
            let foreground =
                busctl(&["call", &service, &path, IFACE, "foregroundProcessId"]).ok().and_then(|o| int(&o));
            Some(Tab { path, shell, foreground })
        })
        .collect();
    let lineage: Vec<u32> = host.agent_pid.into_iter().chain(host.ancestry.iter().map(|p| p.pid)).collect();
    let tab = pick(&tabs, host.agent_pid, &lineage).ok_or("no Konsole tab runs this session")?;
    busctl(&["call", &service, &tab.path, IFACE, "sendText", "s", text])?;
    // Sent separately: together with the text, Enter would be taken as a pasted line break.
    std::thread::sleep(Duration::from_millis(60));
    busctl(&["call", &service, &tab.path, IFACE, "sendText", "s", "\r"])?;
    Ok(())
}

const IFACE: &str = "org.kde.konsole.Session";

#[derive(Debug, Clone, PartialEq)]
struct Tab {
    path: String,
    shell: u32,
    foreground: Option<u32>,
}

/// `/Sessions/<n>` paths out of `busctl tree --list`.
fn sessions(tree: &str) -> Vec<String> {
    tree.lines()
        .map(str::trim)
        .filter(|l| {
            l.strip_prefix("/Sessions/").is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()))
        })
        .map(str::to_owned)
        .collect()
}

/// The number in a `busctl call` reply such as `i 343995`.
fn int(reply: &str) -> Option<u32> {
    reply.split_whitespace().nth(1)?.parse().ok()
}

/// The tab whose foreground process is the agent, else whose shell is in the agent's lineage.
fn pick<'a>(tabs: &'a [Tab], agent: Option<u32>, lineage: &[u32]) -> Option<&'a Tab> {
    tabs.iter()
        .find(|t| agent.is_some() && t.foreground == agent)
        .or_else(|| tabs.iter().find(|t| lineage.contains(&t.shell)))
}

fn busctl(args: &[&str]) -> Result<String, String> {
    let out = Command::new("busctl").arg("--user").args(args).output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_owned());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use awr_domain::ProcessInfo;

    #[test]
    fn finds_the_konsole_above_the_agent() {
        let host = TerminalHost {
            agent_pid: Some(50),
            ancestry: vec![ProcessInfo { pid: 40, name: "zsh".into() }, ProcessInfo { pid: 9, name: "konsole".into() }],
            ..TerminalHost::default()
        };
        assert_eq!(konsole_pid(&host), Some(9));
        assert_eq!(konsole_pid(&TerminalHost::default()), None);
    }

    #[test]
    fn reads_the_tabs_and_numbers_busctl_prints() {
        let tree = "/\n/MainApplication\n/Sessions\n/Sessions/1\n/Sessions/12\n/Windows/1\n";
        assert_eq!(sessions(tree), vec!["/Sessions/1", "/Sessions/12"]);
        assert_eq!(int("i 343995"), Some(343995));
        assert_eq!(int("garbage"), None);
    }

    #[test]
    fn picks_the_tab_running_the_agent() {
        let tabs = vec![
            Tab { path: "/Sessions/1".into(), shell: 10, foreground: Some(11) },
            Tab { path: "/Sessions/2".into(), shell: 40, foreground: Some(77) },
            Tab { path: "/Sessions/3".into(), shell: 60, foreground: Some(50) },
        ];
        // The agent in the foreground wins; else the shell above it.
        assert_eq!(pick(&tabs, Some(50), &[50, 40, 9]).unwrap().path, "/Sessions/3");
        assert_eq!(pick(&tabs[..2], Some(50), &[50, 40, 9]).unwrap().path, "/Sessions/2");
        assert!(pick(&tabs[..1], Some(50), &[50, 40, 9]).is_none());
    }
}
