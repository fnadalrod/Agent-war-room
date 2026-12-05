import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { copy } from "../domain/copy";
import { rankOf } from "../domain/crew";
import type { OperatorView } from "../domain/generated/OperatorView";
import { Portrait } from "./OperatorCard";
import { blink, body, talking } from "./pixel/sprites";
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
  narrator?: { operator: OperatorView; provider: string } | null;
  onLink: (url: string) => void;
  onClose: () => void;
};

/** An agent's answer at reading size, over the whole window. Esc or a click outside closes it. */
export function AnswerReader({ heading, title, text, meta, narrator, onLink, onClose }: Props) {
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
      {narrator && <Narrator operator={narrator.operator} provider={narrator.provider} />}
      <article className="reader" role="dialog" aria-modal="true" aria-label={`${heading}: ${title}`}>
        <header>
          <div>
            <span className="reader-kind">{heading}</span>
            <strong>{title}</strong>
            {meta && <span className="reader-meta">{meta}</span>}
          </div>
          <span className="spacer" />
          <CopyButton text={text} />
          <button className="icon" onClick={onClose} aria-label={copy.detail.closeShort} title={copy.detail.closeEsc}>
            <XIcon />
          </button>
        </header>
        <div className="reader-body" ref={body} tabIndex={-1}>
          <Markdown text={text} onLink={onLink} />
        </div>
      </article>
      </div>
    </div>,
    document.body,
  );
}

/** Frames of the narrator's loop (ms), how long they talk on opening, and how often they blink. */
const FRAME_MS = 140;
const TALK_FRAMES = 18;
const BLINK_EVERY = 30;

/** The operator, standing beside the answer: talking as it opens, then blinking now and then. */
function Narrator({ operator, provider }: { operator: OperatorView; provider: string }) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const tick = setInterval(() => setFrame((f) => f + 1), FRAME_MS);
    return () => clearInterval(tick);
  }, []);
  const still = useMemo(() => body("down", false, 0), []);
  const speaking = frame < TALK_FRAMES && frame % 3 !== 2;
  const blinking = frame >= TALK_FRAMES && frame % BLINK_EVERY < 1;
  const pose = useMemo(() => (speaking ? talking(still) : blinking ? blink(still) : still), [speaking, blinking, still]);
  const rank = rankOf(operator.level);
  return (
    <figure className="reader-narrator" data-rank={rank} data-provider={provider} data-speaking={speaking}>
      <Portrait id={operator.id} provider={provider} pose={pose} className="narrator-portrait" />
      <figcaption>
        <strong>{operator.name}</strong>
        <span>
          {copy.operator.rank[rank]} · {copy.operator.level(operator.level)}
        </span>
      </figcaption>
    </figure>
  );
}
