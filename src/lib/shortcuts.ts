import { useEffect, useRef } from 'react';

export interface HotkeyBinding {
  key: string;
  code?: string;
  ctrlOrMeta?: boolean;
  alt?: boolean;
  shift?: boolean;
  allowInInput?: boolean;
  allowInDialog?: boolean;
  enabled?: boolean;
  when?: (event: KeyboardEvent) => boolean;
  handler: (event: KeyboardEvent) => void;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function hasOpenDialog(): boolean {
  return typeof document !== 'undefined' && Boolean(document.querySelector('[role="dialog"]'));
}

export function isElementVisible(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.getAttribute('aria-hidden') === 'true' || el.closest('[hidden], [aria-hidden="true"]')) {
    return false;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
  }
  return true;
}

export function useHotkeys(bindings: HotkeyBinding[]): void {
  const latestRef = useRef(bindings);
  latestRef.current = bindings;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const inInput = isEditableTarget(e.target);
      const dialogOpen = hasOpenDialog();
      const keyLower = e.key.toLowerCase();

      for (const b of latestRef.current) {
        if (b.enabled === false) continue;
        if (inInput && !b.allowInInput) continue;
        if (dialogOpen && !b.allowInDialog) continue;

        const wantCtrlOrMeta = Boolean(b.ctrlOrMeta);
        const wantAlt = Boolean(b.alt);
        const wantShift = Boolean(b.shift);
        const hasCtrlOrMeta = e.ctrlKey || e.metaKey;

        if (hasCtrlOrMeta !== wantCtrlOrMeta) continue;
        if (e.altKey !== wantAlt) continue;
        if (b.shift !== undefined && e.shiftKey !== wantShift) continue;

        const keyMatches = keyLower === b.key.toLowerCase() || (b.code ? e.code === b.code : false);
        if (keyMatches) {
          if (b.when && !b.when(e)) continue;
          e.preventDefault();
          b.handler(e);
          return;
        }
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
