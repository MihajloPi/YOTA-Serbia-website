import { useEffect, useRef, type ReactNode } from 'react';

/** Pops caused by our own cleanup (closing with the button) must not close the next dialog. */
let ignorePops = 0;

export function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // the browser/Android Back button closes the dialog instead of leaving the page
  useEffect(() => {
    let pushed = false;
    const id = window.setTimeout(() => { history.pushState({ yotaModal: true }, ''); pushed = true; }, 60);
    const onPop = () => {
      if (ignorePops > 0) { ignorePops--; return; }
      pushed = false; // that entry is gone already
      closeRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('popstate', onPop);
      if (pushed && (history.state as { yotaModal?: boolean } | null)?.yotaModal) { ignorePops++; history.back(); }
    };
  }, []);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    if (ref.current) ref.current.scrollTop = 0;
    ref.current?.querySelector<HTMLElement>('select, input, button')?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      if (e.key === 'Tab' && ref.current) {
        const f = ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), select, input, textarea, a[href]');
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus({ preventScroll: true }); };
  }, []);
  return (
    <div className="modal-wrap" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** Sticky bottom bar of a dialog: the error and the buttons stay on screen on small phones. */
export function ModalActions({ error, recap, children }: { error?: string | null; recap?: string | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) ref.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  return (
    <div className="modal-actions" ref={ref}>
      {error && <div className="alert error" role="alert">{error}</div>}
      {recap && <p className="recap" role="status">{recap}</p>}
      <div className="row between">{children}</div>
    </div>
  );
}
