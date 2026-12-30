import type { IssuedApiKey } from '@tenantforge/shared';
import { TriangleAlertIcon } from 'lucide-react';
import { CopyButton } from '@/components/copy-button';
import { Button } from '@/components/ui/button';
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

/**
 * Shows a full key, the only time it can be seen. The dialogs keep it in their own state and nowhere
 * else, so closing them forgets it.
 */
export function NewKey({ issued, onClose }: { issued: IssuedApiKey; onClose: () => void }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle className="wrap-anywhere">{issued.name}: your new key</DialogTitle>
        <DialogDescription>Give it to the program that will use it.</DialogDescription>
      </DialogHeader>
      <p className="flex gap-2 rounded-lg border border-amber-700/40 bg-amber-50 px-3 py-2 text-amber-950">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          <strong className="font-semibold">You will not see this key again.</strong> Copy it now and
          keep it somewhere safe. If you lose it, rotate the key.
        </span>
      </p>
      <output
        aria-label="API key"
        className="block rounded-lg bg-muted px-3 py-2.5 font-mono text-sm break-all select-all"
      >
        {issued.key}
      </output>
      <div className="flex justify-end gap-2">
        <CopyButton size="lg" text={issued.key} what="Key">
          Copy key
        </CopyButton>
        <Button size="lg" onClick={onClose}>
          Done
        </Button>
      </div>
    </>
  );
}
