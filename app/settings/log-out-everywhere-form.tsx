"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState } from "react";
import { logOutEverywhere, type LogOutEverywhereState } from "./actions";
import styles from "./settings.module.css";

async function submit(): Promise<LogOutEverywhereState> {
  try {
    return await logOutEverywhere();
  } catch (error) {
    // Done, or logged out already: the action redirects to /login. Let
    // Next.js follow it.
    unstable_rethrow(error);
    return {
      ok: false,
      message: "Couldn't reach TraderTexts. Check your connection and try again.",
    };
  }
}

/**
 * A button that logs this number out of every browser, this one included.
 * Once it has, the page goes to /login; if it can't, it says so here.
 */
export function LogOutEverywhereForm() {
  const [state, run, pending] = useActionState(submit, { ok: true, message: "" });
  const error = state.ok ? null : state.message;

  return (
    <section aria-labelledby="sessions-heading" className={styles.section}>
      <h2 id="sessions-heading" className={styles.heading}>
        Logged-in devices
      </h2>
      <form action={run} className={styles.form}>
        <p id="sessions-hint" className={styles.hint}>
          Logs this number out on every phone and computer, this one included.
          Use it if you lost a device, logged in on one that isn&apos;t yours,
          or this number used to be someone else&apos;s.
        </p>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <button
          type="submit"
          className={styles.secondary}
          disabled={pending}
          aria-describedby="sessions-hint"
        >
          {pending ? "Logging out everywhere…" : "Log out everywhere"}
        </button>
      </form>
    </section>
  );
}
