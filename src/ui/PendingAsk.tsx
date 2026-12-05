import type { WarRoomStore } from "../application/warRoomStore";
import {
  answersOnlyInTerminal,
  isWritable,
  type SessionView,
} from "../domain/attention";
import { copy } from "../domain/copy";
import { CheckIcon, GoIcon } from "./icons";
import { QuestionForm } from "./QuestionForm";

/** What the session waits on you for, answerable right here: a permission, or a question. */
export function PendingAsk({ session: s, store }: { session: SessionView; store: WarRoomStore }) {
  return (
    <>
      {s.can_approve && (
        <section className="approval-banner">
          <strong>{s.status_label}</strong>
          <div>
            <button className="primary danger" onClick={() => store.approve(s)}>
              <CheckIcon size={14} /> {copy.actions.approve}
            </button>
            <button onClick={() => store.deny(s)}>{copy.actions.deny}</button>
          </div>
          <span className="muted">{copy.detail.answerInTerminal}</span>
        </section>
      )}

      {answersOnlyInTerminal(s) && (
        <section className="approval-banner terminal-only">
          <strong>{s.status_label}</strong>
          <div>
            <button className="primary" onClick={() => store.goTo(s)}>
              <GoIcon size={14} /> {copy.detail.terminalOnly}
            </button>
          </div>
          <span className="muted">
            {copy.detail.terminalOnlyWhy(s.provider)}
          </span>
        </section>
      )}

      {s.awaiting_question && (
        <section className="question-banner">
          <strong>{s.status_label}</strong>
          {s.can_answer_question ? (
            <QuestionForm
              key={`${s.id}:${s.status_since}`}
              session={s}
              store={store}
            />
          ) : (
            <>
              {s.pending_question && <p>{s.pending_question}</p>}
              <span className="muted">
                {isWritable(s)
                  ? copy.detail.questionInTerminal
                  : copy.detail.openToAnswer}
              </span>
            </>
          )}
        </section>
      )}
    </>
  );
}
