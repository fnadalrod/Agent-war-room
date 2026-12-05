//! The app's own toasts: a small frameless window that floats above everything in the corner of the
//! screen (even with the main window hidden or minimised), one card per notice with "Go to" and
//! "View". It is the same front end (`index.html?window=toasts`); this side creates it on demand,
//! queues notices until its page listens, sizes it to the cards and pins it to the corner.

use crate::adapters::{DesktopNotifier, NoticeAction};
use awr_application::ports::{Notice, Notifier};
use awr_domain::{Attention, ProviderKind, SessionId};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, RwLock};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const TOASTS_WINDOW: &str = "toasts";
pub const TOAST_EVENT: &str = "warroom://toast";
/// The toasts window's caption: never shown (no decorations, out of the taskbar), but KWin finds it by it.
const CAPTION: &str = "agent-war-room-toasts";
/// Logical width of the toast column, and its gap to the screen's edges.
pub const WIDTH: f64 = 380.0;
const MARGIN: f64 = 14.0;

/// How notices reach the user: the app's own toasts (default), the desktop's notifications, or not at all.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NoticeStyle {
    #[default]
    Toasts,
    System,
    Off,
}

/// What the toasts page shows for one notice.
#[derive(Debug, Clone, serde::Serialize)]
pub struct Toast {
    /// Unique per toast (a newer one of the same session replaces the older card).
    pub id: u64,
    pub session: String,
    pub attention: Attention,
    pub stalled: bool,
    pub title: String,
    pub body: String,
    pub approvable: bool,
    pub provider: ProviderKind,
    pub repo_id: String,
    pub repo_name: String,
}

/// The toasts window: created the first time it is needed, recreated if it was closed.
pub struct ToastWindow {
    app: AppHandle,
    /// Toasts that arrived before the page listened.
    pending: Mutex<Vec<Toast>>,
    ready: AtomicBool,
    next: AtomicU64,
    #[cfg(target_os = "linux")]
    kwin: Option<awr_infrastructure::desktop::Kwin>,
}

impl ToastWindow {
    pub fn new(app: AppHandle) -> Self {
        Self {
            app,
            pending: Mutex::new(Vec::new()),
            ready: AtomicBool::new(false),
            next: AtomicU64::new(1),
            #[cfg(target_os = "linux")]
            kwin: on_wayland().then(awr_infrastructure::desktop::Kwin::detect).flatten(),
        }
    }

    pub fn show(&self, notice: &Notice) {
        let toast = Toast {
            id: self.next.fetch_add(1, Ordering::Relaxed),
            session: notice.session.0.clone(),
            attention: notice.attention,
            stalled: notice.stalled,
            title: notice.title.clone(),
            body: notice.body.clone(),
            approvable: notice.approvable,
            provider: notice.provider,
            repo_id: notice.repo_id.clone(),
            repo_name: notice.repo_name.clone(),
        };
        if self.app.get_webview_window(TOASTS_WINDOW).is_none() {
            self.ready.store(false, Ordering::SeqCst);
            if let Err(e) = self.create() {
                eprintln!("[toasts] {e}");
            }
        }
        if self.ready.load(Ordering::SeqCst) {
            let _ = self.app.emit_to(TOASTS_WINDOW, TOAST_EVENT, toast);
        } else {
            self.pending.lock().unwrap_or_else(|p| p.into_inner()).push(toast);
        }
    }

    fn create(&self) -> tauri::Result<()> {
        WebviewWindowBuilder::new(&self.app, TOASTS_WINDOW, WebviewUrl::App("index.html?window=toasts".into()))
            .title(CAPTION)
            .inner_size(WIDTH, 120.0)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .skip_taskbar(true)
            .focused(false)
            .focusable(false)
            .visible(false)
            .build()?;
        Ok(())
    }

    /// The page listens now: hand over what queued up meanwhile.
    pub fn ready(&self) -> Vec<Toast> {
        self.ready.store(true, Ordering::SeqCst);
        std::mem::take(&mut *self.pending.lock().unwrap_or_else(|p| p.into_inner()))
    }

    /// Fits the window to its cards (`height` in logical pixels; 0 hides it) in the bottom right
    /// corner of the screen under the pointer.
    pub fn layout(&self, height: f64) -> tauri::Result<()> {
        let Some(window) = self.app.get_webview_window(TOASTS_WINDOW) else { return Ok(()) };
        if height <= 0.0 {
            return window.hide();
        }
        window.set_size(tauri::LogicalSize::new(WIDTH, height))?;
        let monitor = self
            .app
            .cursor_position()
            .ok()
            .and_then(|p| self.app.monitor_from_point(p.x, p.y).ok().flatten())
            .or_else(|| self.app.primary_monitor().ok().flatten());
        if let Some(monitor) = monitor {
            let scale = monitor.scale_factor();
            let area = monitor.work_area();
            let x = area.position.x as f64 + area.size.width as f64 - (WIDTH + MARGIN) * scale;
            let y = area.position.y as f64 + area.size.height as f64 - (height + MARGIN) * scale;
            window.set_position(tauri::PhysicalPosition::new(x, y))?;
        }
        window.show()?;
        window.set_always_on_top(true)?;
        #[cfg(target_os = "linux")]
        if let Some(kwin) = &self.kwin {
            // Wayland ignores the position above: KWin places it (and keeps it above).
            let (w, h, m) = (WIDTH as u32, height.ceil() as u32, MARGIN as u32);
            if let Err(e) = kwin.pin_to_corner(CAPTION, w, h, m) {
                eprintln!("[toasts] {e}");
            }
        }
        Ok(())
    }
}

#[cfg(target_os = "linux")]
fn on_wayland() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some() && std::env::var("GDK_BACKEND").map_or(true, |b| b != "x11")
}

/// The one notifier the service sees: sends each notice the way the user chose.
pub struct RoutedNotifier {
    pub style: Arc<RwLock<NoticeStyle>>,
    pub toasts: Arc<ToastWindow>,
    pub system: DesktopNotifier,
}

impl Notifier for RoutedNotifier {
    fn notify(&self, notice: &Notice) {
        let style = *self.style.read().unwrap_or_else(|p| p.into_inner());
        match style {
            NoticeStyle::Toasts => self.toasts.show(notice),
            NoticeStyle::System => self.system.notify(notice),
            NoticeStyle::Off => {}
        }
    }
}

/// Shared with the commands: the chosen style, the window and where toast buttons send their action.
pub struct Toasts {
    pub style: Arc<RwLock<NoticeStyle>>,
    pub window: Arc<ToastWindow>,
    pub actions: Sender<NoticeAction>,
}

impl Toasts {
    pub fn act(&self, session: String, action: &str) -> Result<(), String> {
        let id = SessionId(session);
        let picked = match action {
            "open" => NoticeAction::Open(id),
            "focus" => NoticeAction::Focus(id),
            "approve" => NoticeAction::Approve(id),
            other => return Err(format!("unknown toast action {other}")),
        };
        self.actions.send(picked).map_err(|e| e.to_string())
    }
}
