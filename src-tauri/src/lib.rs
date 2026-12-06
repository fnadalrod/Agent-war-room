//! Composition root: builds the adapters, wires them into the service and starts Tauri.

mod adapters;
mod commands;
mod locale;
mod toasts;
mod tray;
mod updater;

use awr_application::ports::IntegrationInstaller;
use awr_application::{AgentPorts, Ports, WarRoomService};
use awr_domain::ProviderKind;
use awr_infrastructure::antigravity::{ANTIGRAVITY_HOOKS, AntigravityProvider, AntigravityTranscriptReader};
use awr_infrastructure::claude::{CLAUDE_HOOKS, ClaudeProvider, ClaudeTranscriptReader};
use awr_infrastructure::codex::{CODEX_HOOKS, CodexProvider, CodexTranscriptReader, codex_home};
use awr_infrastructure::cursor::{CURSOR_HOOKS, CursorProvider, CursorTranscriptReader};
use awr_infrastructure::desktop::DesktopNavigator;
use awr_infrastructure::git::{GitCli, GitRepoResolver};
use awr_infrastructure::hook_installer::HookInstaller;
use awr_infrastructure::ingress;
use awr_infrastructure::launch::{DesktopLauncher, TerminalInput};
use awr_infrastructure::pty::PtyManager;
use awr_infrastructure::skills::FsSkillCatalog;
use awr_infrastructure::sqlite::SqliteEventStore;
use awr_infrastructure::system::{ProcProbe, SystemClock};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager};

const TICK_EVERY: Duration = Duration::from_secs(5);
pub const MAIN_WINDOW: &str = "main";
/// Autostart on login: straight to the tray, no window.
const HIDDEN_FLAG: &str = "--hidden";
/// `agent-war-room --next` (bind it to a global shortcut): jump to what has waited longest.
const NEXT_FLAG: &str = "--next";
pub const OPEN_DETAIL_EVENT: &str = "warroom://open-detail";

/// Payload of [`OPEN_DETAIL_EVENT`]: which session, and whether to focus its message box.
#[derive(Clone, serde::Serialize)]
struct OpenDetail {
    id: String,
    reply: bool,
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _| {
            if argv.iter().any(|a| a == NEXT_FLAG) {
                go_next(app);
            } else {
                show_main(app);
            }
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![HIDDEN_FLAG]),
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updater::PendingUpdate::default())
        .invoke_handler(tauri::generate_handler![
            commands::ui_language,
            commands::set_ui_language,
            commands::get_view,
            commands::session_detail,
            commands::subagent_detail,
            commands::open_external,
            commands::mark_seen,
            commands::mark_all_seen,
            commands::focus,
            commands::focus_next,
            commands::session_changes,
            commands::commit_diff,
            commands::approve,
            commands::deny,
            commands::answer_question,
            commands::auto_approve_enabled,
            commands::set_auto_approve,
            commands::set_auto_approve_policy,
            commands::send_input,
            commands::prompt_suggestion,
            commands::launch,
            commands::resume,
            commands::pty_list,
            commands::pty_snapshot,
            commands::pty_write,
            commands::pty_resize,
            commands::pty_close,
            commands::archive,
            commands::unarchive,
            commands::mute,
            commands::unmute,
            commands::integration_status,
            commands::install_integration,
            commands::uninstall_integration,
            commands::autostart_enabled,
            commands::set_autostart,
            commands::set_notice_style,
            commands::toasts_ready,
            commands::toasts_layout,
            commands::toast_action,
            commands::test_toast,
            updater::update_check,
            updater::update_install,
        ])
        .setup(|app| {
            compose(app.handle())?;
            if std::env::args().any(|a| a == HIDDEN_FLAG || a == NEXT_FLAG)
                && let Some(window) = app.get_webview_window(MAIN_WINDOW)
            {
                let _ = window.hide();
            }
            if std::env::args().any(|a| a == NEXT_FLAG) {
                go_next(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window does not stop monitoring: the app stays in the tray.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("failed to start Agent War Room");
}

fn compose(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let data_dir = dirs::data_dir().ok_or("no data directory")?.join("agent-war-room");
    let tray = tray::create(app)?;
    let (notice_actions, picked) = std::sync::mpsc::channel();
    let pty = PtyManager::new(adapters::pty_sink(app.clone()));
    app.manage(pty.clone());
    let warp_tab_configs = warp_tab_configs().ok_or("no data directory")?;
    let home = dirs::home_dir().ok_or("no HOME directory")?;
    let codex_home = codex_home(&home);
    // Events and the crew share one file.
    let store = Arc::new(SqliteEventStore::open(&data_dir.join("events.db"))?);
    // Notices go to our own toasts, the desktop's notifications or nowhere (the front sets which).
    let style = Arc::new(std::sync::RwLock::new(toasts::NoticeStyle::default()));
    let toast_window = Arc::new(toasts::ToastWindow::new(app.clone()));
    app.manage(toasts::Toasts { style: style.clone(), window: toast_window.clone(), actions: notice_actions.clone() });

    let service = Arc::new(WarRoomService::new(Ports {
        agents: vec![
            AgentPorts {
                provider: Arc::new(ClaudeProvider),
                transcripts: Arc::new(ClaudeTranscriptReader::new()),
                skills: Arc::new(FsSkillCatalog::claude(&home)),
            },
            AgentPorts {
                provider: Arc::new(CodexProvider),
                transcripts: Arc::new(CodexTranscriptReader::new()),
                skills: Arc::new(FsSkillCatalog::codex(&home, codex_home.clone())),
            },
            AgentPorts {
                provider: Arc::new(CursorProvider),
                transcripts: Arc::new(CursorTranscriptReader::new()),
                skills: Arc::new(FsSkillCatalog::cursor(&home)),
            },
            AgentPorts {
                provider: Arc::new(AntigravityProvider::new(home.join(".gemini/antigravity/brain"))),
                transcripts: Arc::new(AntigravityTranscriptReader::new()),
                skills: Arc::new(FsSkillCatalog::antigravity(&home)),
            },
        ],
        resolver: Arc::new(GitRepoResolver::new()),
        store: store.clone(),
        crew: store,
        clock: Arc::new(SystemClock),
        probe: Arc::new(ProcProbe),
        notifier: Arc::new(toasts::RoutedNotifier {
            style,
            toasts: toast_window,
            system: adapters::DesktopNotifier::new(notice_actions),
        }),
        publisher: Arc::new(adapters::TauriPublisher::new(app.clone(), tray)),
        navigator: Arc::new(DesktopNavigator::detect()),
        launcher: Arc::new(DesktopLauncher::new(pty.clone(), warp_tab_configs)),
        input: Arc::new(TerminalInput::new(pty)),
        git: Arc::new(GitCli),
    }));
    service.restore()?;
    app.manage(service.clone());
    // First full transcript reads (token totals) can take a while: off the startup path.
    let reader = service.clone();
    std::thread::spawn(move || reader.refresh_all_summaries());

    // One bridge binary for every agent; each gets our hooks in its own file.
    let bridge = data_dir.join("bin").join(BRIDGE_FILE);
    let installers: commands::Integrations = Arc::new(vec![
        (
            ProviderKind::Claude,
            Arc::new(HookInstaller::new(
                &CLAUDE_HOOKS,
                home.join(".claude/settings.json"),
                built_bridge(),
                bridge.clone(),
            )) as Arc<dyn IntegrationInstaller>,
        ),
        (
            ProviderKind::Codex,
            Arc::new(HookInstaller::new(&CODEX_HOOKS, codex_home.join("hooks.json"), built_bridge(), bridge.clone())),
        ),
        (
            ProviderKind::Cursor,
            Arc::new(HookInstaller::new(
                &CURSOR_HOOKS,
                home.join(".cursor/hooks.json"),
                built_bridge(),
                bridge.clone(),
            )),
        ),
        (
            ProviderKind::Antigravity,
            // Its global customization root.
            Arc::new(HookInstaller::new(
                &ANTIGRAVITY_HOOKS,
                home.join(".gemini/config/hooks.json"),
                built_bridge(),
                bridge,
            )),
        ),
    ]);
    app.manage(installers);

    // Notification buttons.
    let (on_notice, handle) = (service.clone(), app.clone());
    std::thread::spawn(move || {
        use adapters::NoticeAction;
        for action in picked {
            let outcome = match action {
                NoticeAction::Open(id) => open_detail(&handle, id.0, false),
                NoticeAction::Reply(id) => open_detail(&handle, id.0, true),
                NoticeAction::Focus(id) => on_notice.focus(id).map(drop).map_err(|e| e.to_string()),
                NoticeAction::Approve(id) => on_notice.approve(id).map_err(|e| e.to_string()),
            };
            if let Err(e) = outcome {
                eprintln!("[notices] {e}");
            }
        }
    });

    let ingest = service.clone();
    tauri::async_runtime::spawn(async move {
        match ingress::bind(&ingress::default_socket_path()).await {
            Ok(listener) => {
                ingress::serve(
                    listener,
                    Arc::new(move |signal| {
                        if let Err(e) = ingest.ingest(signal) {
                            eprintln!("[ingest] {e}");
                        }
                    }),
                )
                .await
            }
            Err(e) => eprintln!("[ingress] could not open the socket: {e}"),
        }
    });

    // Dead processes without SessionEnd, and transcripts of running sessions.
    let ticker = service;
    tauri::async_runtime::spawn(async move {
        let mut tick = tokio::time::interval(TICK_EVERY);
        loop {
            tick.tick().await;
            let svc = ticker.clone();
            let _ = tokio::task::spawn_blocking(move || svc.tick()).await;
        }
    });

    Ok(())
}

/// Shows the window with a session's preview; `reply` puts the cursor in its message box.
fn open_detail(app: &AppHandle, id: String, reply: bool) -> Result<(), String> {
    use tauri::Emitter;
    show_main(app);
    app.emit(OPEN_DETAIL_EVENT, OpenDetail { id, reply }).map_err(|e| e.to_string())
}

/// Jumps to the session that has waited longest. If its window can't be reached, shows its
/// preview instead; if nothing waits, just shows the war room.
pub fn go_next(app: &AppHandle) {
    let Some(service) = app.try_state::<Arc<WarRoomService>>().map(|s| s.inner().clone()) else { return };
    let app = app.clone();
    std::thread::spawn(move || match service.focus_next() {
        Ok(Some((_, awr_application::ports::FocusOutcome::Focused { .. }))) => {}
        Ok(Some((id, _))) => {
            let _ = open_detail(&app, id.0, false);
        }
        Ok(None) => show_main(&app),
        Err(e) => eprintln!("[next] {e}"),
    });
}

/// `warroom-hook`, `warroom-hook.exe` on Windows.
const BRIDGE_FILE: &str = if cfg!(windows) { "warroom-hook.exe" } else { "warroom-hook" };

/// The bridge is built into the same `target/` as the app (workspace), next to the executable; the
/// bundles put it there too (Tauri's `externalBin`).
fn built_bridge() -> Option<PathBuf> {
    std::env::current_exe().ok()?.parent().map(|dir| dir.join(BRIDGE_FILE))
}

/// Where Warp reads tab configs (same layout as its launch configurations).
fn warp_tab_configs() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        dirs::home_dir().map(|home| home.join(".warp/tab_configs"))
    } else if cfg!(windows) {
        dirs::config_dir().map(|dir| dir.join("warp/Warp/data/tab_configs"))
    } else {
        dirs::data_dir().map(|dir| dir.join("warp-terminal/tab_configs"))
    }
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
