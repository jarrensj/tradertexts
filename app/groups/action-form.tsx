"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState, useId } from "react";
import type { GroupFormState } from "./actions";
import styles from "./groups.module.css";

type Action = (previous: GroupFormState, form: FormData) => Promise<GroupFormState>;

/** A submit button; its intent is sent as the form's "intent" field. */
type Button = { intent: string; label: string; tone?: "primary" | "plain" | "danger" };

/** A text field the form asks for, like a username. */
type Field = {
  name: string;
  label: string;
  hint?: string;
  /** Shown in front of the field, like "@". */
  prefix?: string;
};

const BUTTON_TONES = { primary: styles.small, plain: styles.smallPlain, danger: styles.smallDanger };
const WIDE_TONES = { primary: styles.cta, plain: styles.secondary, danger: styles.danger };

/**
 * A form on the groups pages: hidden fields saying what it's about (a
 * group's name, a member row's id, never a person's number), maybe one text
 * field, and its buttons. What the action says back shows under it, and a
 * refused entry stays in the field to fix. `wide` lays it out as a full
 * form with big buttons rather than a row's small ones.
 */
export function ActionForm({
  action,
  hidden,
  field,
  buttons,
  wide = false,
}: {
  action: Action;
  hidden?: Record<string, string | number>;
  field?: Field;
  buttons: Button[];
  wide?: boolean;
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
    <form action={submit} className={wide ? styles.form : styles.rowForm} noValidate>
      {Object.entries(hidden ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {field && (
        <>
          <label htmlFor={`${id}-field`} className={styles.label}>
            {field.label}
          </label>
          <div className={styles.inputWrap}>
            {field.prefix && (
              <span className={styles.prefix} aria-hidden="true">
                {field.prefix}
              </span>
            )}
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
              className={field.prefix ? `${styles.input} ${styles.prefixed}` : styles.input}
            />
          </div>
          {field.hint && (
            <p id={`${id}-hint`} className={styles.hint}>
              {field.hint}
            </p>
          )}
        </>
      )}
      <div className={wide ? styles.wideButtons : styles.rowButtons}>
        {buttons.map(({ intent, label, tone = "plain" }) => (
          <button
            key={intent}
            type="submit"
            name="intent"
            value={intent}
            disabled={pending}
            className={(wide ? WIDE_TONES : BUTTON_TONES)[tone]}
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
