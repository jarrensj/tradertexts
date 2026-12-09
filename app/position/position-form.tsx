"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState } from "react";
import { type PositionState, readPosition } from "./actions";
import styles from "./position.module.css";
import settings from "../settings/settings.module.css";

const ACCEPT = "image/png,image/jpeg,image/gif,image/webp";

/**
 * The screenshot upload, and what reading it came to. A file over the size
 * limit is stopped here, before it's uploaded; the server checks again.
 */
export function PositionForm({
  maxBytes,
  tooBig,
  perDay,
}: {
  maxBytes: number;
  /** What to say about a file that's too big: the server's own words. */
  tooBig: string;
  perDay: number;
}) {
  async function read(previous: PositionState, form: FormData): Promise<PositionState> {
    const file = form.get("screenshot");
    if (file instanceof File && file.size > maxBytes) {
      return { ok: false, message: tooBig, command: null };
    }
    try {
      return await readPosition(previous, form);
    } catch (error) {
      // Logged out: the action redirects to /login. Let Next.js follow it.
      unstable_rethrow(error);
      return {
        ok: false,
        message: "Couldn't reach TraderTexts. Check your connection and try again.",
        command: null,
      };
    }
  }
  const [state, submit, reading] = useActionState(read, { ok: true, message: "", command: null });

  return (
    <section aria-labelledby="screenshot-heading" className={settings.section}>
      <h2 id="screenshot-heading" className={settings.heading}>
        Screenshot
      </h2>
      <form action={submit} className={settings.form}>
        <label className={styles.picker}>
          <span className={styles.pickerLabel}>Choose a screenshot of one position</span>
          <input
            type="file"
            name="screenshot"
            accept={ACCEPT}
            required
            aria-describedby="screenshot-hint"
            className={styles.file}
          />
        </label>
        <p id="screenshot-hint" className={settings.hint}>
          PNG, JPEG, GIF or WebP, up to {Math.round(maxBytes / 1024 / 1024)} MB. Up to {perDay} a
          day, counting screenshots you text. It&apos;s sent to an AI model to read and isn&apos;t
          saved.
        </p>
        <button type="submit" disabled={reading} className={settings.cta}>
          {reading ? "Reading…" : "Read screenshot"}
        </button>
        <div role="status" aria-live="polite" className={styles.result}>
          {!reading && state.message && (
            <>
              <p className={state.ok ? styles.message : settings.error}>{state.message}</p>
              {state.command && (
                <>
                  <code data-command className={styles.command}>
                    {state.command}
                  </code>
                  <p className={settings.hint}>
                    Text it to TraderTexts to set the alert. This page doesn&apos;t set it for
                    you, so you can check the price first.
                  </p>
                </>
              )}
            </>
          )}
        </div>
      </form>
    </section>
  );
}
