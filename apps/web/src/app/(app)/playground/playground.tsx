'use client';

import { PlayIcon, SquareIcon } from 'lucide-react';
import { type ReactNode, type SubmitEvent, useEffect, useRef, useState } from 'react';
import { describedBy, Field, FieldNotes } from '@/components/form/field';
import { useHydrated } from '@/components/form/use-form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { fieldErrors } from '@/lib/form-errors';
import { type Run, type RunState, startRun } from '@/lib/load-run';
import { ping } from '@/lib/ping';
import { type PlaygroundInput, playgroundSchema } from '@/lib/playground-schema';
import { RunDisplay } from './run-display';

export function Playground({ keyHint }: { keyHint: ReactNode }) {
  // The key stays in this state: not in storage, not in the address, not in a form that is sent.
  const [key, setKey] = useState('');
  const [keyVisible, setKeyVisible] = useState(false);
  const [mode, setMode] = useState<PlaygroundInput['mode']>('burst');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [run, setRun] = useState<RunState | null>(null);
  const runRef = useRef<Run | null>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const hydrated = useHydrated();
  const active = run?.phase === 'running' || run?.phase === 'waiting';

  // Leaving the page stops the run: to another page of the app, or to somewhere else.
  useEffect(() => {
    const stop = () => runRef.current?.stop();
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, []);

  function start(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const parsed = playgroundSchema.safeParse({
      key,
      mode,
      count: data.get('count'),
      // The field is only there for a paced run.
      perSecond: data.get('perSecond') ?? 1,
      waitAndRetry: data.has('waitAndRetry'),
    });
    if (!parsed.success) {
      const found = fieldErrors(parsed.error.issues);
      setErrors(found);
      form.querySelector<HTMLElement>(`#${Object.keys(found)[0]}`)?.focus();
      return;
    }
    setErrors({});
    const { key: validKey, ...options } = parsed.data;
    runRef.current?.stop();
    runRef.current = startRun({
      ...options,
      send: (signal) => ping(validKey, signal),
      onChange: setRun,
    });
    // The fields and Start are disabled now, so the focus would be lost.
    stopRef.current?.focus();
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <form
        method="post"
        noValidate
        autoComplete="off"
        className="grid gap-4 rounded-xl border p-4"
        onSubmit={start}
      >
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="key">API key</Label>
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-xs"
              aria-pressed={keyVisible}
              onClick={() => setKeyVisible(!keyVisible)}
            >
              {keyVisible ? 'Hide key' : 'Show key'}
            </Button>
          </div>
          {/* Not a password field, since browsers offer to save those. Without a name it is never sent. */}
          <Input
            id="key"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            className={`font-mono ${keyVisible ? '' : '[-webkit-text-security:disc]'}`}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            data-1p-ignore
            data-lpignore="true"
            disabled={active}
            aria-invalid={errors.key ? true : undefined}
            aria-describedby={describedBy('key', { error: errors.key, hint: keyHint })}
          />
          <FieldNotes
            id="key"
            error={errors.key}
            hint={<>Kept on this page only, until you leave it. {keyHint}</>}
          />
        </div>
        <Field
          name="count"
          label="Number of requests"
          type="number"
          inputMode="numeric"
          min={1}
          max={200}
          defaultValue={30}
          disabled={active}
          hint="1 to 200"
          error={errors.count}
        />
        <fieldset className="grid gap-2" disabled={active}>
          <legend className="mb-2 text-sm font-medium">How to send them</legend>
          <Choice
            checked={mode === 'burst'}
            onChoose={() => setMode('burst')}
            label="Burst"
            hint="all at once"
          />
          <Choice
            checked={mode === 'paced'}
            onChoose={() => setMode('paced')}
            label="Paced"
            hint="a number per second"
          />
        </fieldset>
        {mode === 'paced' && (
          <Field
            name="perSecond"
            label="Requests per second"
            type="number"
            inputMode="numeric"
            min={1}
            max={50}
            defaultValue={2}
            disabled={active}
            hint="1 to 50"
            error={errors.perSecond}
          />
        )}
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            role="switch"
            name="waitAndRetry"
            disabled={active}
            className="mt-0.5 size-4 shrink-0 accent-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <span>
            <span className="font-medium">Wait and retry after Retry-After</span>
            <span className="block text-xs text-muted-foreground">
              What a well-behaved client does: after a 429 it sends nothing until the time is up, and
              then repeats what was blocked.
            </span>
          </span>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <Button type="submit" size="lg" disabled={active || !hydrated}>
            <PlayIcon aria-hidden />
            Start
          </Button>
          <Button
            ref={stopRef}
            type="button"
            size="lg"
            variant="outline"
            // Not `disabled`, to keep the focus when the run ends.
            aria-disabled={!active}
            onClick={() => runRef.current?.stop()}
          >
            <SquareIcon aria-hidden />
            Stop
          </Button>
        </div>
      </form>
      <RunDisplay run={run} />
    </div>
  );
}

interface ChoiceProps {
  checked: boolean;
  onChoose: () => void;
  label: string;
  hint: string;
}

const Choice = ({ checked, onChoose, label, hint }: ChoiceProps) => (
  <label className="flex items-center gap-2 text-sm">
    <input
      type="radio"
      name="mode"
      checked={checked}
      onChange={onChoose}
      className="size-4 accent-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    />
    {label}
    <span className="text-xs text-muted-foreground">{hint}</span>
  </label>
);
