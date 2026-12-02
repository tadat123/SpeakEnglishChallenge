import { useEffect } from 'react';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tagName = target.tagName.toUpperCase();
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return true;
  }
  return target.isContentEditable;
}

export function useQuizAntiCheat(
  enabled: boolean,
  onBlockedAttempt?: (reason: string) => void,
): void {
  useEffect(() => {
    if (!enabled) return;

    const notify = (reason: string) => {
      if (onBlockedAttempt) {
        onBlockedAttempt(reason);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toUpperCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      const isDevToolsShortcut =
        e.key === 'F12' ||
        (ctrlOrMeta && e.shiftKey && (key === 'I' || key === 'J' || key === 'C')) ||
        (ctrlOrMeta && key === 'U');

      if (isDevToolsShortcut) {
        e.preventDefault();
        e.stopPropagation();
        notify('devtools_shortcut');
        return;
      }

      if (ctrlOrMeta && (key === 'C' || key === 'X') && !isEditableTarget(e.target)) {
        e.preventDefault();
        notify('copy_shortcut');
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      if (!isEditableTarget(e.target)) {
        e.preventDefault();
        notify('context_menu');
      }
    };

    const handleCopyOrCut = (e: ClipboardEvent) => {
      if (!isEditableTarget(e.target)) {
        e.preventDefault();
        notify('clipboard');
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('contextmenu', handleContextMenu, true);
    document.addEventListener('copy', handleCopyOrCut, true);
    document.addEventListener('cut', handleCopyOrCut, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('contextmenu', handleContextMenu, true);
      document.removeEventListener('copy', handleCopyOrCut, true);
      document.removeEventListener('cut', handleCopyOrCut, true);
    };
  }, [enabled, onBlockedAttempt]);
}
