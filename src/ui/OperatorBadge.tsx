import type { OperatorView } from "../domain/generated/OperatorView";
import { copy } from "../domain/copy";

/** Who on the crew took the session: their level and name, and in full how far to the next level. */
export function OperatorBadge({ operator, full = false }: { operator: OperatorView | null; full?: boolean }) {
  if (!operator) return null;
  const { name, level, xp, level_xp, next_xp, sessions } = operator;
  const progress = next_xp > level_xp ? (xp - level_xp) / (next_xp - level_xp) : 1;
  const title = `${copy.operator.title(name, level, xp, next_xp)} · ${copy.operator.sessions(sessions)}`;
  return (
    <span className="operator" title={title} data-full={full}>
      <b className="operator-level">{copy.operator.level(level)}</b>
      <span className="operator-name">{name}</span>
      {full && (
        <span className="operator-xp" aria-hidden>
          <span style={{ width: `${Math.round(progress * 100)}%` }} />
        </span>
      )}
    </span>
  );
}
