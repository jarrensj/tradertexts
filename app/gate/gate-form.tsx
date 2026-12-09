"use client";

import { useActionState } from "react";
import { enterPassword, type GateState } from "./actions";

const INITIAL: GateState = { attempt: 0, error: null };

/** The site password form. `from` is where to go once it's unlocked. */
export function GateForm({ from }: { from: string }) {
  const [state, action, pending] = useActionState(enterPassword, INITIAL);

  return (
    <form action={action} className="flex w-64 flex-col gap-2">
      <h1>TraderTexts</h1>
      <input type="hidden" name="from" value={from} />
      <input
        type="password"
        name="password"
        aria-label="Password"
        aria-invalid={state.error ? true : undefined}
        aria-describedby={state.error ? "gate-error" : undefined}
        placeholder="password"
        autoComplete="current-password"
        autoFocus
        required
        className="border px-2 py-1"
      />
      <button type="submit" disabled={pending} className="border px-2 py-1">
        {pending ? "Checking…" : "Enter"}
      </button>
      {/* Two lines kept free, so an error doesn't move the form. Keyed by
          attempt, so the same error twice is announced twice. */}
      <p key={state.attempt} id="gate-error" role="alert" className="min-h-12">
        {state.error}
      </p>
    </form>
  );
}
