'use client';

import { CheckIcon, CopyIcon } from 'lucide-react';
import { type ComponentProps, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from './ui/button';

interface CopyButtonProps extends Omit<ComponentProps<typeof Button>, 'onClick'> {
  text: string;
  /** What is copied, such as "Link", for the message. */
  what: string;
}

export function CopyButton({ text, what, children, ...props }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (copied) {
      const timer = setTimeout(() => setCopied(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success(`${what} copied.`);
    } catch {
      toast.error(`${what} could not be copied. Select the text and copy it yourself.`);
    }
  }
  return (
    <Button variant="outline" {...props} onClick={() => void copy()}>
      {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      {children}
    </Button>
  );
}
