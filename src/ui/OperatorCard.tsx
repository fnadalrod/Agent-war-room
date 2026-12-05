import { useEffect, useRef } from "react";
import type { OperatorView } from "../domain/generated/OperatorView";
import { copy } from "../domain/copy";
import { levelProgress, rankOf } from "../domain/crew";
import { body, drawSprite, palette, type Sprite, SPRITE_W, STAND_TOP } from "./pixel/sprites";
import { hash } from "./pixel/sim";

/** Logical size of the portrait: the standing agent with a margin, blown up by CSS. */
const W = SPRITE_W + 4;
const H = STAND_TOP + 4;

/** An operator's pixel self, as in the War Room (see `agent` in paint.ts), blown up by CSS. `pose`
 *  draws another frame of them (blinking, talking). */
export function Portrait({ id, provider, className, pose }: { id: number; provider: string; className?: string; pose?: Sprite }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    drawSprite(ctx, pose ?? body("down", false, 0), 2, 2, palette(provider, hash(`op:${id}`)));
  }, [id, provider, pose]);
  return <canvas ref={canvas} className={className ?? "portrait"} width={W} height={H} aria-hidden />;
}

/** The operator on a session, as a card beside its title: their pixel self, name, rank and level. */
export function OperatorCard({ operator, provider }: { operator: OperatorView | null; provider: string }) {
  if (!operator) return null;
  const { name, level, xp, level_xp, next_xp, sessions } = operator;
  const rank = rankOf(level);
  return (
    <figure
      className="operator-card"
      data-rank={rank}
      data-provider={provider}
      aria-label={copy.operator.cardLabel}
      title={`${copy.operator.title(name, level, xp, next_xp)} · ${copy.operator.sessions(sessions)}`}
    >
      <Portrait id={operator.id} provider={provider} />
      <figcaption>
        <strong className="operator-card-name">{name}</strong>
        <span className="operator-card-rank">
          {copy.operator.rank[rank]} · {copy.operator.level(level)}
        </span>
        <span className="operator-xp" aria-hidden>
          <span style={{ width: `${Math.round(levelProgress(xp, level_xp, next_xp) * 100)}%` }} />
        </span>
      </figcaption>
    </figure>
  );
}
