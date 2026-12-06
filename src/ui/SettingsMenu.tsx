import { useState } from "react";
import type { WarRoomState, WarRoomStore } from "../application/warRoomStore";
import { copy } from "../domain/copy";
import { type NoticeStyle, TOAST_SECONDS } from "../domain/toasts";
import { canTestToast, noticePrefs, saveNoticePrefs, testToast } from "../infrastructure/noticePreference";
import { GearIcon } from "./icons";

type Props = {
  language: string;
  busy: boolean;
  onLanguageChange: (language: string) => Promise<void>;
  update: WarRoomState["update"];
  store: WarRoomStore;
};

/** App preferences. Changing language reloads once so every precomputed string changes together. */
export function SettingsMenu({ language, busy, onLanguageChange, update, store }: Props) {
  const [open, setOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  const [notices, setNotices] = useState(noticePrefs);
  const change = (next: Partial<typeof notices>) => {
    const prefs = { ...notices, ...next };
    setNotices(prefs);
    void saveNoticePrefs(prefs);
  };
  return (
    <div className="settings-menu">
      <button
        className="icon"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title={copy.settings.title}
        aria-label={copy.settings.title}
      >
        <GearIcon />
      </button>
      {open && (
        <div className="popover settings-popover" role="dialog" aria-label={copy.settings.title}>
          <strong>{copy.settings.title}</strong>
          <label>
            <span>{copy.settings.language}</span>
            <select
              value={language}
              disabled={busy || changing}
              onChange={(event) => {
                setChanging(true);
                void onLanguageChange(event.target.value).catch(() => setChanging(false));
              }}
            >
              <option value="en">{copy.settings.english}</option>
              <option value="es">{copy.settings.spanish}</option>
            </select>
          </label>
          <p className="muted small">{copy.settings.languageHint}</p>
          <hr />
          <label>
            <span>{copy.settings.notices}</span>
            <select value={notices.style} onChange={(e) => change({ style: e.target.value as NoticeStyle })}>
              <option value="toasts">{copy.settings.noticeToasts}</option>
              <option value="system">{copy.settings.noticeSystem}</option>
              <option value="off">{copy.settings.noticeOff}</option>
            </select>
          </label>
          {notices.style === "toasts" && (
            <>
              <label>
                <span>{copy.settings.noticeSeconds}</span>
                <select value={notices.seconds} onChange={(e) => change({ seconds: Number(e.target.value) })}>
                  {TOAST_SECONDS.map((n) => (
                    <option key={n} value={n}>
                      {n === 0 ? copy.settings.untilClosed : copy.settings.seconds(n)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted small">{copy.settings.noticeHint}</p>
              {canTestToast() && (
                <button className="ghost" onClick={() => void testToast()}>
                  {copy.settings.test}
                </button>
              )}
            </>
          )}
          {update && (
            <>
              <hr />
              <strong>{copy.update.title}</strong>
              <p className="small">
                {copy.update.version(update.current)} ·{" "}
                {update.available ? copy.update.available(update.available) : copy.update.upToDate}
              </p>
              {update.available ? (
                <button className="primary" disabled={update.installing} onClick={() => store.installUpdate()}>
                  {update.installing ? copy.update.installing : copy.update.install}
                </button>
              ) : (
                <button className="ghost" onClick={() => void store.checkUpdate()}>
                  {copy.update.check}
                </button>
              )}
              <p className="muted small">{copy.update.hint}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
