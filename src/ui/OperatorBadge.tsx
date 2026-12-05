import type { OperatorView } from "../domain/generated/OperatorView";
import { copy } from "../domain/copy";
import { levelProgress, rankOf } from "../domain/crew";

/** Who on the crew took the session: their level and name, and in full how far to the next level. */
export function OperatorBadge({ operator, full = false }: { operator: OperatorView | null; full?: boolean }) {
  if (!operator) return null;
  const { name, level, xp, level_xp, next_xp, sessions } = operator;
  const progress = levelProgress(xp, level_xp, next_xp);
  const title = `${copy.operator.rank[rankOf(level)]} · ${copy.operator.title(name, level, xp, next_xp)} · ${copy.operator.sessions(sessions)}`;
  return (
    <span className="operator" title={title} data-full={full} data-rank={rankOf(level)}>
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
