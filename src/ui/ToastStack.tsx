import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { copy } from "../domain/copy";
import { providerName } from "../domain/attention";
import { pushToast, type Toast, toastKind } from "../domain/toasts";
import { CheckIcon, XIcon, EyeIcon, GoIcon } from "./icons";

export type ToastGateway = {
  onToast: (listener: (toast: Toast) => void) => Promise<() => void>;
  ready: () => Promise<Toast[]>;
  layout: (height: number) => Promise<unknown>;
  act: (session: string, action: "open" | "focus" | "approve") => Promise<unknown>;
};

type Props = { gateway: ToastGateway; seconds: () => number };

/** The toasts window: a column of cards, newest on top, each fading after a while unless hovered. */
export function ToastStack({ gateway, seconds }: Props) {
  const [stack, setStack] = useState<Toast[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const add = useCallback((toast: Toast) => setStack((s) => pushToast(s, toast)), []);
  const drop = useCallback((id: number) => setStack((s) => s.filter((t) => t.id !== id)), []);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    void gateway.onToast(add).then((un) => {
      if (gone) return un();
      stop = un;
      void gateway.ready().then((queued) => queued.reverse().forEach(add));
    });
    return () => {
      gone = true;
      stop?.();
    };
  }, [gateway, add]);

  // The window is as tall as its cards; with none it hides.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => void gateway.layout(stack.length ? Math.ceil(el.getBoundingClientRect().height) : 0);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [gateway, stack.length]);

  return (
    <div className="toast-stack" ref={box}>
      {stack.map((toast) => (
        <ToastCard key={toast.id} toast={toast} seconds={seconds()} onDone={() => drop(toast.id)} gateway={gateway} />
      ))}
    </div>
  );
}

function ToastCard({ toast, seconds, onDone, gateway }: { toast: Toast; seconds: number; onDone: () => void; gateway: ToastGateway }) {
  const [paused, setPaused] = useState(false);
  const kind = toastKind(toast);
  const act = (action: "open" | "focus" | "approve") => {
    void gateway.act(toast.session, action).finally(onDone);
  };
  const label = { needs_you: copy.toast.needsYou, finished: copy.toast.finished, stuck: copy.toast.stuck }[kind];
  return (
    <article
      className="toast-card"
      data-kind={kind}
      data-provider={toast.provider}
      data-paused={paused}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <header>
        <span className="toast-kind">{label}</span>
        <span className="toast-agent">{providerName(toast.provider)}</span>
        <span className="toast-repo">{toast.repo_name}</span>
        <button className="icon toast-close" onClick={onDone} title={copy.toast.close} aria-label={copy.toast.close}>
          <XIcon size={13} />
        </button>
      </header>
      <strong className="toast-title">{toast.title}</strong>
      <p className="toast-body">{toast.body}</p>
      {toast.session && (
        <footer>
          {toast.approvable && (
            <button className="primary" onClick={() => act("approve")}>
              <CheckIcon size={13} /> {copy.toast.approve}
            </button>
          )}
          <button className={toast.approvable ? "" : "primary"} onClick={() => act("focus")}>
            <GoIcon size={13} /> {copy.toast.go}
          </button>
          <button className="ghost" onClick={() => act("open")}>
            <EyeIcon size={13} /> {copy.toast.view}
          </button>
        </footer>
      )}
      {seconds > 0 && (
        <span className="toast-timer" style={{ animationDuration: `${seconds}s` }} onAnimationEnd={onDone} aria-hidden="true" />
      )}
    </article>
  );
}
