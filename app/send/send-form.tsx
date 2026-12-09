"use client";

import { useActionState } from "react";
import { sendTextAction, type SendState } from "./actions";

const INITIAL: SendState = { attempt: 0, to: "", text: "" };

export function SendForm() {
  const [state, action, pending] = useActionState(sendTextAction, INITIAL);
  const { result } = state;

  return (
    // Remounting per attempt restores what was typed after an error, since
    // React resets a form's fields once its action finishes.
    <form key={state.attempt} action={action} className="flex w-80 flex-col gap-2">
      <input
        name="to"
        type="text"
        autoComplete="off"
        aria-label="To"
        aria-describedby="to-hint"
        placeholder="(201) 555-0123 or name@icloud.com"
        defaultValue={state.to}
        required
        className="border px-2 py-1"
      />
      <p id="to-hint" className="text-sm opacity-70">
        US numbers in any format. Other countries: start with + and the
        country code.
      </p>
      <textarea
        name="text"
        aria-label="Message"
        placeholder="message"
        defaultValue={state.text}
        required
        rows={4}
        className="border px-2 py-1"
      />
      <button type="submit" disabled={pending} className="border px-2 py-1">
        {pending ? "Sending…" : "Send"}
      </button>
      <p role="status" aria-live="polite">
        {result?.ok === true &&
          `Sent to ${result.to} (${result.status}). Message ${result.messageId}.`}
        {result?.ok === false && result.error}
      </p>
    </form>
  );
}
