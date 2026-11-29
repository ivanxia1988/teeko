'use client';

import { useEffect, useRef } from 'react';

export type AdminConfirmation = {title: string; message: string; label: string; action: () => Promise<boolean> | boolean};

export function AdminConfirmDialog({value, busy, error, onClose}: {value: AdminConfirmation; busy: boolean; error: string; onClose: () => void}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    cancel.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  return <div className="ta-scrim"><section className="ta-dialog" role="dialog" aria-modal="true" aria-label={value.title} onKeyDown={event => {
    if (event.key === 'Escape' && !busy) { event.preventDefault(); onClose(); }
    if (event.key === 'Tab') {
      const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }}><h2>{value.title}</h2><p>{value.message}</p>{error && <p role="alert" className="ta-error">{error}</p>}<footer><button type="button" ref={cancel} disabled={busy} onClick={onClose}>取消</button><button type="button" className="ta-primary" disabled={busy} onClick={() => { void value.action(); }}>{busy ? '正在处理…' : value.label}</button></footer></section></div>;
}
