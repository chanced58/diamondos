import { useEffect, useRef } from 'react';

function addBackEntry(): void {
  window.history.pushState(window.history.state, '', window.location.href);
}

/**
 * Asks before unsaved work is lost: closing the tab (the browser's own prompt),
 * following a link in the app, and Back. Next's router has no navigation guard,
 * so links are caught at the window before its handlers, and Back first lands
 * on an extra history entry for this same page. Once nothing is unsaved, Back
 * passes over that entry.
 */
export function useUnsavedGuard(unsaved: boolean, message: string): void {
  const hasBackEntry = useRef(false);
  const state = useRef({ unsaved, message, leaving: false });
  state.current.unsaved = unsaved;
  state.current.message = message;

  useEffect(() => {
    if (!unsaved) return undefined;
    state.current.leaving = false;
    if (!hasBackEntry.current) {
      addBackEntry();
      hasBackEntry.current = true;
    }

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (state.current.leaving) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (!link || !link.href || link.hasAttribute('download')) return;
      if (link.target && link.target !== '_self') return;
      if (link.origin === window.location.origin && link.pathname === window.location.pathname && link.hash) return;
      if (window.confirm(message)) {
        state.current.leaving = true;
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('click', onClick, true);
    };
  }, [unsaved, message]);

  // Always on, so the extra entry is accounted for even when it is left while nothing is unsaved.
  useEffect(() => {
    const onPopState = () => {
      if (!hasBackEntry.current) return;
      hasBackEntry.current = false;
      if (state.current.leaving) return;
      if (state.current.unsaved && !window.confirm(state.current.message)) {
        addBackEntry();
        hasBackEntry.current = true;
        return;
      }
      state.current.leaving = true;
      window.history.back();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
}
