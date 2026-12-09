"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState } from "react";
import { setTexts, type TextsState } from "./actions";
import styles from "./settings.module.css";

async function save(previous: TextsState, form: FormData): Promise<TextsState> {
  try {
    return await setTexts(previous, form);
  } catch (error) {
    // Logged out: the action redirects to /login. Let Next.js follow it.
    unstable_rethrow(error);
    return {
      ok: false,
      message: "Couldn't reach TraderTexts. Check your connection and try again.",
    };
  }
}

/**
 * Whether the person's texts are on, what that means, and a button to turn
 * them off or back on.
 */
export function TextsForm({ off }: { off: boolean }) {
  const [state, submit, saving] = useActionState(save, { ok: true, message: "" });
  const error = state.ok ? null : state.message;

  return (
    <section aria-labelledby="texts-heading" className={styles.section}>
      <h2 id="texts-heading" className={styles.heading}>
        Texts
      </h2>
      <p className={styles.state} data-state={off ? "off" : "on"}>
        Texts are {off ? "off" : "on"}.
      </p>
      {off ? (
        <p className={styles.callout}>
          TraderTexts isn&apos;t sending you price alerts or replying to your
          texts. The only texts you&apos;ll get are answers to HELP and
          confirmations of login codes.
        </p>
      ) : (
        <p className={styles.note}>
          You get the price alerts you set and replies to what you text.
        </p>
      )}
      <form action={submit} className={styles.form}>
        <input type="hidden" name="texts" value={off ? "on" : "off"} />
        <p id="texts-hint" className={styles.hint}>
          {off
            ? "We'll text you once to confirm. Texting START works too."
            : "Like texting STOP: no alerts or replies until you turn texts back on. Nothing is texted to confirm."}
        </p>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <p role="status" className={styles.saved}>
          {state.ok ? state.message : ""}
        </p>
        <button
          type="submit"
          className={off ? styles.cta : styles.secondary}
          disabled={saving}
          aria-describedby="texts-hint"
        >
          {saving
            ? off
              ? "Turning on…"
              : "Turning off…"
            : off
              ? "Turn texts on"
              : "Turn texts off"}
        </button>
      </form>
    </section>
  );
}
