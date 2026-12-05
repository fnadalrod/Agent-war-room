import { useState } from "react";
import type { WarRoomStore } from "../application/warRoomStore";
import {
  effortName,
  type Filter,
  filterOptions,
  isFiltering,
  SKILL_SOURCES,
  shortModel,
  type WarRoomView,
} from "../domain/attention";
import { copy } from "../domain/copy";
import { FilterIcon, RobotIcon, UserIcon, XIcon, ZapIcon } from "./icons";

type Props = { view: WarRoomView; shown: WarRoomView; filter: Filter; store: WarRoomStore };

const count = (v: WarRoomView) => v.rooms.reduce((n, r) => n + r.sessions.length, 0);
/** Repos are picked in the sidebar; this menu counts the rest. */
const menuCount = (f: Filter) => f.skills.length + f.sources.length + f.models.length + f.efforts.length;

/**
 * The top bar's filters: a button with model/effort and skill choices in a popover, and while any
 * filter (repos included) is on, how many sessions show and a way to clear them.
 */
export function FilterMenu({ view, shown, filter, store }: Props) {
  const { skills, models, efforts } = filterOptions(view);
  const [open, setOpen] = useState(false);
  // Repos are rooms (picked in the sidebar): only the other filters earn the "n of m" summary.
  const active = isFiltering({ ...filter, repos: [] });
  const modelsWorthIt = models.length > 1 || efforts.length > 1 || filter.models.length > 0 || filter.efforts.length > 0;
  const hasMenu = modelsWorthIt || skills.length > 0;
  const n = menuCount(filter);
  return (
    <div className="filter-menu">
      {active && (
        <span className="filter-summary">
          {copy.filters.sessionsShown(count(shown), count(view))}
          <button className="icon" onClick={() => store.clearFilter()} title={copy.filters.clear} aria-label={copy.filters.clear}>
            <XIcon size={13} />
          </button>
        </span>
      )}
      {hasMenu && (
        <button className="filter-toggle" data-active={n > 0} onClick={() => setOpen(!open)} aria-expanded={open}>
          <FilterIcon size={14} /> {copy.filters.show}
          {n > 0 && <span className="filter-count">{n}</span>}
        </button>
      )}
      {open && hasMenu && (
        <div className="popover filters-popover" role="dialog" aria-label={copy.filters.label}>
          {modelsWorthIt && (
            <div className="filter-group">
              <span className="side-label">
                <RobotIcon size={12} /> {copy.filters.model}
              </span>
              <div className="filter-row">
                {models.map((m) => (
                  <button
                    key={m.value}
                    className="filter-chip mono"
                    aria-pressed={filter.models.includes(m.value)}
                    onClick={() => store.toggleModelFilter(m.value)}
                  >
                    {shortModel(m.value)} <span className="muted">{m.sessions}</span>
                  </button>
                ))}
              </div>
              {efforts.length > 0 && (
                <div className="filter-row">
                  {efforts.map((e) => (
                    <button
                      key={e.value}
                      className="filter-chip"
                      aria-pressed={filter.efforts.includes(e.value)}
                      onClick={() => store.toggleEffortFilter(e.value)}
                      title={copy.filters.effortTitle(e.value)}
                    >
                      {copy.session.effort(effortName(e.value)!)} <span className="muted">{e.sessions}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {skills.length > 0 && (
            <div className="filter-group">
              <span className="side-label">
                <ZapIcon size={12} /> {copy.filters.skills}
              </span>
              <div className="filter-row">
                {SKILL_SOURCES.filter((src) => skills.some((k) => k.source === src)).map((src) => (
                  <button
                    key={src}
                    className="filter-chip source"
                    data-source={src}
                    aria-pressed={filter.sources.includes(src)}
                    onClick={() => store.toggleSourceFilter(src)}
                  >
                    {copy.skillSource[src]}
                  </button>
                ))}
              </div>
              <div className="filter-row">
                {skills.map((k) => (
                  <button
                    key={k.name}
                    className="filter-chip skill"
                    data-source={k.source}
                    aria-pressed={filter.skills.includes(k.name)}
                    onClick={() => store.toggleSkillFilter(k.name)}
                    title={copy.filters.skillTitle(copy.skillSource[k.source], k.byUser, k.byAgent)}
                  >
                    {k.byUser && <UserIcon size={11} />}
                    {k.byAgent && <ZapIcon size={11} />}
                    {k.name} <span className="muted">{k.sessions}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
