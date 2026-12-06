# Packaging and startup

> Leaf of `app-shell.mdc`. Read it before touching bundling, the sidecar, autostart or icons.

- `npm run package` = `scripts/sidecar.mjs` (Node, so it runs on every OS: release build of
  `warroom-hook` copied to `src-tauri/binaries/warroom-hook-<target-triple>[.exe]`) + `tauri build
  --config src-tauri/tauri.bundle.conf.json`. `bundle.targets` is `"all"`: deb/rpm/AppImage on
  Linux, app/dmg on macOS, msi/nsis on Windows. Each OS bundles only on itself (CI `bundle` job).
- `externalBin` lives **only** in `tauri.bundle.conf.json`: in `tauri.conf.json` it makes every
  `cargo test`/`tauri dev` require the sidecar to exist.
- Bundles put `warroom-hook` next to the app binary (`/usr/bin/` in the RPM), which is where the
  installer looks (`lib.rs::built_bridge`, `warroom-hook.exe` on Windows). Verified by inspecting the
  RPM (`rpm -qlp`); the installed package was not run. macOS/Windows bundles were not built locally.
- Bundles are unsigned: Gatekeeper (macOS) and SmartScreen (Windows) warn until signing is set up.
- Autostart: `tauri-plugin-autostart` (v2 — v3 is alpha) writes the XDG autostart entry (a
  LaunchAgent on macOS, the Run registry key on Windows) with `--hidden`.
- Self-update (`tauri-plugin-updater`, `updater.rs`): the app reads
  the latest release's update manifest (latest.json) of the public repo (`plugins.updater` in `tauri.conf.json`,
  with the public key). The front checks on start and every 6 h (quietly offline); the user installs
  from the sidebar button or Options → Updates; then `app.restart()` (Windows: the installer, passive,
  restarts it). Updater kinds per bundle: AppImage replaces the file in place; deb/rpm go through
  `pkexec`; macOS needs the `.app.tar.gz`; Windows runs the NSIS/MSI installer.
- Updater signatures (not code signing): `bundle.createUpdaterArtifacts` lives **only** in
  `tauri.release.conf.json`, so a local `npm run package` needs no key. The private key is
  `~/.tauri/agent-war-room.key` on the maintainer's machine (empty password) and the repo secret
  `TAURI_SIGNING_PRIVATE_KEY`; losing it means installed apps can never update again (new key = manual
  reinstall). Never commit it.
- Releasing: bump the version in `tauri.conf.json`, `package.json` and the workspace `Cargo.toml`,
  push a `v<version>` tag. CI bundles with the release config, `scripts/release_assets.mjs collect`
  renames assets (no spaces) and writes per-OS fragments, the `release` job merges them into
  the manifest (latest.json) and drafts the GitHub release. **Publishing the draft is what ships the update.**
- Trying an update locally: build an old and a new AppImage with an extra `--config` whose
  `plugins.updater` has `dangerousInsecureTransportProtocol: true` and an `http://127.0.0.1` endpoint
  (`{{current_version}}` in the URL shows who asks), serve `release_assets.mjs` output with
  `python3 -m http.server`, and run the old one isolated (own `HOME`/`XDG_*`, `XDG_RUNTIME_DIR`, a
  private `dbus-daemon` for single-instance, `--hidden`). Install needs a click, so the old build
  needs a temporary auto-install in `WarRoomStore.start`. Verified this way on Linux (AppImage
  0.1.0 → 0.1.1, signature checked, file replaced, restarted); deb/rpm/macOS/Windows paths were not.
- Icons: `src-tauri/app-icon.png` (generated pixel screen) → `cargo tauri icon`. The tray icon is drawn
  at runtime (`tray.rs::lamp`).
