"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState } from "react";
import { MAX_DIGITS } from "@/lib/usernames";
import { saveUsername, type UsernameState } from "./actions";
import styles from "./settings.module.css";

async function save(previous: UsernameState, form: FormData): Promise<UsernameState> {
  try {
    return await saveUsername(previous, form);
  } catch (error) {
    // Logged out: the action redirects to /login. Let Next.js follow it.
    unstable_rethrow(error);
    return {
      ok: false,
      message: "Couldn't reach TraderTexts. Check your connection and try again.",
      typed: String(form.get("username") ?? ""),
    };
  }
}

/**
 * The person's username, if they have one, and the form to set or change
 * it. A refused name stays in the field with the reason under it.
 */
export function UsernameForm({ current }: { current: string | null }) {
  const [state, submit, saving] = useActionState(save, {
    ok: true,
    message: "",
    typed: current ?? "",
  });
  const error = state.ok ? null : state.message;

  return (
    <section aria-labelledby="username-heading" className={styles.section}>
      <h2 id="username-heading" className={styles.heading}>
        Username
      </h2>
      <p className={styles.current}>
        {current ? (
          <>
            Your username is <strong>@{current}</strong>.
          </>
        ) : (
          "You haven't picked a username yet."
        )}
      </p>
      <p className={styles.note}>
        Friends will be able to add you to groups by your username, to share
        alerts by text. It never shows your phone number.
      </p>
      <form action={submit} className={styles.form} noValidate>
        <label htmlFor="username" className={styles.label}>
          Username
        </label>
        <input
          id="username"
          name="username"
          type="text"
          // Not "username": browsers would offer saved logins, which can be
          // phone numbers or email addresses.
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          defaultValue={state.typed}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "username-error username-hint" : "username-hint"}
          className={styles.input}
        />
        <p id="username-hint" className={styles.hint}>
          3 to 20 letters, numbers or underscores, starting with a letter, with
          at most {MAX_DIGITS} digits. Never a phone number or email address:
          it&apos;s how friends find you without either.
        </p>
        {error && (
          <p id="username-error" role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <p role="status" className={styles.saved}>
          {state.ok ? state.message : ""}
        </p>
        <button type="submit" className={styles.cta} disabled={saving}>
          {saving ? "Saving…" : "Save username"}
        </button>
      </form>
    </section>
  );
}
