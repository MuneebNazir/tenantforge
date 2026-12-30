'use client';

import { type ReactNode, useRef } from 'react';
import { useFocusReturn } from '@/lib/use-focus-return';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog';
import { Button } from './ui/button';

interface ConfirmDialogProps {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  pending: boolean;
  /** Set if confirming removes the row with the button that opened this, which had the focus. */
  removesTrigger?: boolean;
  /** Resolves to whether it worked. The dialog closes either way: a toast says what went wrong. */
  onConfirm: () => Promise<boolean>;
  onClose: () => void;
}

/** Render it only while there is something to confirm. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { title, description, confirmLabel, destructive, pending, removesTrigger } = props;
  const { onConfirm, onClose } = props;
  const removed = useRef(false);
  const focusReturn = useFocusReturn((opener) => (removed.current ? null : opener));

  async function confirm() {
    const worked = await onConfirm();
    removed.current = worked && removesTrigger === true;
    onClose();
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <AlertDialogContent {...focusReturn}>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">{title}</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            disabled={pending}
            onClick={() => void confirm()}
          >
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
