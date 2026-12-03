import { useEffect, useRef } from 'react';

/**
 * Asks before unsaved work is lost: closing the tab (the browser's own prompt),
 * following a link in the app, and Back. Next's router has no navigation guard,
 * so links are caught at the window before its handlers, and Back first lands
 * on an extra history entry for this same page.
 */
export function useUnsavedGuard(unsaved: boolean, message: string): void {
  const hasBackEntry = useRef(false);

  useEffect(() => {
    if (!unsaved) return undefined;
    let leaving = false;

    const addBackEntry = () => {
      window.history.pushState(window.history.state, '', window.location.href);
      hasBackEntry.current = true;
    };
    if (!hasBackEntry.current) addBackEntry();

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (leaving) return;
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
        leaving = true;
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    const onPopState = () => {
      hasBackEntry.current = false;
      if (leaving) return;
      if (window.confirm(message)) {
        leaving = true;
        window.history.back();
        return;
      }
      addBackEntry();
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', onPopState);
    };
  }, [unsaved, message]);
}
