"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState, useId } from "react";
import type { GroupFormState } from "./actions";
import styles from "./groups.module.css";

type Action = (previous: GroupFormState, form: FormData) => Promise<GroupFormState>;

/** A submit button; its intent is sent as the form's "intent" field. */
type Button = { intent: string; label: string; tone?: "primary" | "danger" };

/** A text field the form asks for, like a group's name. */
type Field = {
  name: string;
  label: string;
  hint?: string;
};

const TONES = { primary: styles.cta, danger: styles.danger };

/**
 * A form on the groups pages: hidden fields saying what it's about (a
 * group's name, never a person's number), maybe one text field, and its
 * buttons. What the action says back shows under it, and a refused entry
 * stays in the field to fix.
 */
export function ActionForm({
  action,
  hidden,
  field,
  buttons,
}: {
  action: Action;
  hidden?: Record<string, string | number>;
  field?: Field;
  buttons: Button[];
}) {
  const [state, submit, pending] = useActionState<GroupFormState, FormData>(
    async (previous, form) => {
      try {
        return await action(previous, form);
      } catch (error) {
        // Logged out: the action redirects to /login. Let Next.js follow it.
        unstable_rethrow(error);
        return {
          ok: false,
          message: "Couldn't reach TraderTexts. Check your connection and try again.",
          typed: field ? String(form.get(field.name) ?? "") : undefined,
        };
      }
    },
    { ok: true, message: "" },
  );
  const id = useId();
  const error = state.ok ? null : state.message;
  const describedBy = [error && `${id}-error`, field?.hint && `${id}-hint`]
    .filter(Boolean)
    .join(" ");

  return (
    <form action={submit} className={styles.form} noValidate>
      {Object.entries(hidden ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {field && (
        <>
          <label htmlFor={`${id}-field`} className={styles.label}>
            {field.label}
          </label>
          <input
            id={`${id}-field`}
            name={field.name}
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            defaultValue={state.typed ?? ""}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy || undefined}
            className={styles.input}
          />
          {field.hint && (
            <p id={`${id}-hint`} className={styles.hint}>
              {field.hint}
            </p>
          )}
        </>
      )}
      <div className={styles.wideButtons}>
        {buttons.map(({ intent, label, tone = "primary" }) => (
          <button
            key={intent}
            type="submit"
            name="intent"
            value={intent}
            disabled={pending}
            className={TONES[tone]}
          >
            {label}
          </button>
        ))}
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <p role="status" className={styles.saved}>
        {state.ok ? state.message : ""}
      </p>
    </form>
  );
}
