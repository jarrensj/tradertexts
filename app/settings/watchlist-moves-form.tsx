"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState } from "react";
import { setWatchlistMoves, type WatchlistMovesState } from "./actions";
import styles from "./settings.module.css";

async function save(
  previous: WatchlistMovesState,
  form: FormData,
): Promise<WatchlistMovesState> {
  try {
    return await setWatchlistMoves(previous, form);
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
 * The switch for showing how much each watchlist item moved since the last
 * check. The whole row is the switch, so it's easy to tap. While it saves,
 * it shows where it's going; if saving fails, it goes back.
 */
export function WatchlistMovesForm({ on }: { on: boolean }) {
  const [state, submit, saving] = useActionState(save, { ok: true, message: "" });
  const error = state.ok ? null : state.message;
  const shown = saving ? !on : on;

  return (
    <section aria-labelledby="watchlists-heading" className={styles.section}>
      <h2 id="watchlists-heading" className={styles.heading}>
        Watchlists
      </h2>
      <form action={submit} className={styles.form}>
        <input type="hidden" name="moves" value={on ? "off" : "on"} />
        <button
          type="submit"
          role="switch"
          aria-checked={shown}
          aria-describedby="moves-hint"
          className={styles.toggle}
        >
          <span>Show how much each coin moved since you last checked a watchlist</span>
          <span className={styles.track} aria-hidden="true" />
        </button>
        <p id="moves-hint" className={styles.hint}>
          Texting a watchlist&apos;s name always shows its prices. With this on,
          each line also says how much it moved since you last checked that
          list, like &ldquo;Bitcoin (BTC): $60,000.00, +2.3%&rdquo;.
        </p>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <p role="status" className={styles.saved}>
          {state.ok ? state.message : ""}
        </p>
      </form>
    </section>
  );
}
