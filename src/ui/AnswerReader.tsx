import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { copy } from "../domain/copy";
import { rankOf } from "../domain/crew";
import type { OperatorView } from "../domain/generated/OperatorView";
import { hash } from "./pixel/sim";
import { blink, body, bust, drawSprite, palette, type Sprite, talking } from "./pixel/sprites";
import { XIcon } from "./icons";
import { Markdown } from "./Markdown";
import { CopyButton } from "./CopyButton";

type Props = {
  /** What it is ("Final answer", "Result") and whose. */
  heading: string;
  title: string;
  text: string;
  /** Where it comes from (repo · branch · agent), under the title. */
  meta?: string;
  /** Who worked on it: they stand beside the answer as if telling it. */
  narrator?: { operator: OperatorView; provider: string; working: boolean } | null;
  /** What the session is about, and what you asked it (behind a button). */
  brief?: { about: string | null; asked: string | null } | null;
  /** What it waits on you for (a permission, a question), above the answer. */
  ask?: ReactNode;
  /** Under the answer: a reply box, the way to the session's terminal, more details. */
  footer?: ReactNode;
  onLink: (url: string) => void;
  onClose: () => void;
};

/** An agent's answer at reading size, over the whole window. Esc or a click outside closes it. */
export function AnswerReader({ heading, title, text, meta, narrator, brief, ask, footer, onLink, onClose }: Props) {
  // Focused on open, so arrows, PageDown and Space scroll the answer right away.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => body.current?.focus(), []);

  useEffect(() => {
    // Capture: closes the reader before the panel's own Esc (which would close the panel).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return createPortal(
    <div className="reader-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="reader-stage" data-narrated={narrator != null} onClick={(e) => e.target === e.currentTarget && onClose()}>
      {narrator && <Narrator {...narrator} />}
      <article className="reader" role="dialog" aria-modal="true" aria-label={`${heading}: ${title}`}>
        <header>
          <div>
            <span className="reader-kind">{heading}</span>
            <strong>{title}</strong>
            {meta && <span className="reader-meta">{meta}</span>}
          </div>
          <span className="spacer" />
          {text && <CopyButton text={text} />}
          <button className="icon" onClick={onClose} aria-label={copy.detail.closeShort} title={copy.detail.closeEsc}>
            <XIcon />
          </button>
        </header>
        {brief && (brief.about || brief.asked) && <Brief {...brief} />}
        {ask && <div className="reader-ask">{ask}</div>}
        {text && (
          <div className="reader-body" ref={body} tabIndex={-1}>
            <Markdown text={text} onLink={onLink} />
          </div>
        )}
        {footer && <footer className="reader-reply">{footer}</footer>}
      </article>
      </div>
    </div>,
    document.body,
  );
}

/** What the session is about in a line, and what you asked it, unfolded on demand. */
function Brief({ about, asked }: { about: string | null; asked: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="reader-brief" data-open={open}>
      <div className="reader-brief-line">
        <span className="reader-brief-label">{copy.reader.about}</span>
        <span className="reader-brief-about">{about}</span>
        {asked && (
          <button className="linkish" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? copy.reader.hideAsked : copy.reader.showAsked}
          </button>
        )}
      </div>
      {open && asked && (
        <blockquote className="reader-asked">
          <span className="reader-brief-label">{copy.reader.asked}</span>
          <p>{asked}</p>
        </blockquote>
      )}
    </section>
  );
}

/** Frames of the narrator's loop (ms), how long they talk on opening, and how often they blink. */
const FRAME_MS = 140;
const TALK_FRAMES = 18;
const BLINK_EVERY = 30;
/** The narrator's canvas, in art pixels (blown up by CSS). */
const NW = 26;
const NH = 27;

/**
 * The operator beside the answer, talking as it opens, then blinking now and then: still at their
 * laptop while the session works, holding up the report once it is done.
 */
function Narrator({ operator, provider, working }: { operator: OperatorView; provider: string; working: boolean }) {
  const [frame, setFrame] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const tick = setInterval(() => setFrame((f) => f + 1), FRAME_MS);
    return () => clearInterval(tick);
  }, []);
  const speaking = frame < TALK_FRAMES && frame % 3 !== 2;
  const blinking = frame >= TALK_FRAMES && frame % BLINK_EVERY < 1;
  const pal = useMemo(() => palette(provider, hash(`op:${operator.id}`)), [provider, operator.id]);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, NW, NH);
    const face = (sprite: Sprite) => (speaking ? talking(sprite) : blinking ? blink(sprite) : sprite);
    if (working) atLaptop(ctx, face(bust), pal, frame);
    else withReport(ctx, face(body("down", false, 0)), pal);
  }, [frame, speaking, blinking, working, pal]);
  const rank = rankOf(operator.level);
  return (
    <figure className="reader-narrator" data-rank={rank} data-provider={provider} data-speaking={speaking} data-working={working}>
      <canvas ref={canvas} className="narrator-portrait" width={NW} height={NH} aria-hidden />
      <figcaption>
        <strong>{operator.name}</strong>
        <span>
          {copy.operator.rank[rank]} · {copy.operator.level(operator.level)}
        </span>
      </figcaption>
    </figure>
  );
}

function px(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

/** Behind a laptop (its lid towards us), hands busy on the keys and the screen lighting the face. */
function atLaptop(ctx: CanvasRenderingContext2D, sprite: Sprite, pal: Record<string, string>, frame: number) {
  drawSprite(ctx, sprite, 5, 3, pal);
  // The screen's light on the face.
  ctx.globalAlpha = 0.14 + (frame % 4 < 2 ? 0.04 : 0);
  px(ctx, 6, 9, 14, 6, "#22d3ee");
  ctx.globalAlpha = 1;
  // Hands on the keys, taking turns.
  const left = frame % 2 === 0;
  px(ctx, 8, left ? 16 : 17, 2, 1, pal.s);
  px(ctx, 16, left ? 17 : 16, 2, 1, pal.s);
  // The lid: dark metal, a lit edge and a glowing mark.
  px(ctx, 3, 17, 20, 8, "#140f1c");
  px(ctx, 4, 18, 18, 6, "#2a3448");
  px(ctx, 4, 18, 18, 1, "#46546f");
  px(ctx, 12, 20, 2, 2, frame % 6 < 3 ? "#67e8f9" : "#22d3ee");
  // The desk.
  px(ctx, 0, 25, NW, 2, "#1c2436");
  px(ctx, 0, 25, NW, 1, "#3a4868");
}

/** Standing, holding up the finished report: a sheet with lines and a green check. */
function withReport(ctx: CanvasRenderingContext2D, sprite: Sprite, pal: Record<string, string>) {
  drawSprite(ctx, sprite, 3, 3, pal);
  const x = 15;
  const y = 11;
  px(ctx, x, y, 9, 11, "#140f1c");
  px(ctx, x + 1, y + 1, 7, 9, "#f1f5f9");
  px(ctx, x + 6, y + 1, 2, 2, "#cbd5e1");
  px(ctx, x + 2, y + 2, 1, 1, "#22c55e");
  px(ctx, x + 3, y + 3, 1, 1, "#22c55e");
  px(ctx, x + 4, y + 2, 1, 1, "#22c55e");
  for (let i = 0; i < 3; i++) px(ctx, x + 2, y + 5 + i * 2, i === 2 ? 3 : 5, 1, "#94a3b8");
  // The hand holding it.
  px(ctx, x - 1, y + 7, 2, 2, pal.s);
  px(ctx, x - 1, y + 9, 2, 1, pal.S);
}
