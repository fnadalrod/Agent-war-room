import { useState } from "react";
import { copy } from "../domain/copy";
import { type NoticeStyle, TOAST_SECONDS } from "../domain/toasts";
import { canTestToast, noticePrefs, saveNoticePrefs, testToast } from "../infrastructure/noticePreference";
import { GearIcon } from "./icons";

type Props = {
  language: string;
  busy: boolean;
  onLanguageChange: (language: string) => Promise<void>;
};

/** App preferences. Changing language reloads once so every precomputed string changes together. */
export function SettingsMenu({ language, busy, onLanguageChange }: Props) {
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
        </div>
      )}
    </div>
  );
}
