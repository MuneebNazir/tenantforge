'use client';

import { useRef } from 'react';
import { focusPageTitle } from '@/components/page-header';

/**
 * Gives the focus back to what opened a dialog. Radix does this only for its own trigger components.
 * Spread the result on the dialog's content.
 */
export function useFocusReturn(chooseTarget: (opener: Element | null) => Element | null = (o) => o) {
  const opener = useRef<Element | null>(null);
  return {
    // Called just before the focus moves into the dialog.
    onOpenAutoFocus: () => {
      opener.current = document.activeElement;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      const target = chooseTarget(opener.current);
      if (target instanceof HTMLElement && target.isConnected && target !== document.body) {
        target.focus();
      } else {
        focusPageTitle();
      }
    },
  };
}
