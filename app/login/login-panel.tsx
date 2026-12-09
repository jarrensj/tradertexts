"use client";

import { unstable_rethrow } from "next/navigation";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import type { ShownCode } from "@/lib/login-challenges";
import { formatPhone } from "@/lib/phone";
import { cancelLogin, checkLogin, startLogin, type CodeResult } from "./actions";
import account from "../account.module.css";
import styles from "./login.module.css";

// How often the page asks whether its code has been texted in.
const POLL_MS = 2000;

async function requestCode(phone: string): Promise<CodeResult> {
  try {
    return await startLogin(phone);
  } catch {
    return {
      ok: false,
      error: "Couldn't get a login code. Check your connection and try again.",
    };
  }
}

/** The phone number form after a try: what was typed, and what was wrong. */
type PhoneEntry = { typed: string; error: string | null };

/**
 * Logging in, in two steps. First the person types their phone number. Then
 * they see a code to text in from it, a button that opens Messages with it
 * filled in, and a poll logs this browser in once the text arrives.
 */
export function LoginPanel({
  number,
  displayNumber,
  initial,
  returnTo,
}: {
  number: string;
  displayNumber: string;
  initial: ShownCode | null;
  returnTo: string;
}) {
  const [shown, setShown] = useState(initial);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renewing, startRenewing] = useTransition();
  // The number to start from when going back to change it.
  const [draft, setDraft] = useState("");

  // Where focus goes when the step changes, as the old step's controls go.
  const focusNext = useRef<"code" | "phone" | null>(null);
  const instructions = useRef<HTMLParagraphElement>(null);
  const phoneField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const target = focusNext.current;
    focusNext.current = null;
    if (target === "code") instructions.current?.focus();
    if (target === "phone") phoneField.current?.focus();
  }, [shown]);

  const [entry, submitPhone, submitting] = useActionState(
    async (_previous: PhoneEntry, form: FormData): Promise<PhoneEntry> => {
      const typed = String(form.get("phone") ?? "");
      const result = await requestCode(typed);
      if (!result.ok) return { typed, error: result.error };
      focusNext.current = "code";
      setShown(result.shown);
      setExpired(false);
      setError(null);
      return { typed, error: null };
    },
    { typed: "", error: null },
  );

  // A new code for the same number, once the last one expired or a newer
  // one was asked for somewhere else.
  const renew = (phone: string) => {
    startRenewing(async () => {
      const result = await requestCode(phone);
      if (result.ok) {
        setShown(result.shown);
        setExpired(false);
        setError(null);
      } else {
        setError(result.error);
      }
    });
  };

  // Back to the first step. The code is dropped so it can't be used.
  const changeNumber = (phone: string) => {
    setDraft(formatPhone(phone));
    focusNext.current = "phone";
    setShown(null);
    setExpired(false);
    setError(null);
    startTransition(async () => {
      try {
        await cancelLogin();
      } catch {
        // Left alone, the code expires on its own.
      }
    });
  };

  // While a code is up, check for the text every couple of seconds, and
  // right away on coming back to the tab (from Messages, say).
  const waiting = shown !== null && !expired;
  useEffect(() => {
    if (!waiting) return;
    let inFlight = false;
    const poll = () => {
      if (inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      startTransition(async () => {
        try {
          const { state } = await checkLogin(returnTo);
          if (state === "expired") setExpired(true);
        } catch (pollError) {
          // A redirect means it worked: let Next.js follow it. Anything
          // else, like a dropped connection, the next poll retries.
          unstable_rethrow(pollError);
        } finally {
          inFlight = false;
        }
      });
    };
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [waiting, returnTo]);

  if (!shown) {
    const describedBy = entry.error ? "login-phone-error login-phone-hint" : "login-phone-hint";
    return (
      <>
        <p className={account.lede}>
          Enter your phone number and we&apos;ll show you a code to text us
          from it. We don&apos;t text you anything.
        </p>
        <form action={submitPhone} className={styles.form} noValidate>
          <label htmlFor="login-phone" className={styles.label}>
            Your phone number
          </label>
          <input
            ref={phoneField}
            id="login-phone"
            name="phone"
            type="tel"
            autoComplete="tel"
            defaultValue={entry.error ? entry.typed : draft}
            aria-invalid={entry.error ? true : undefined}
            aria-describedby={describedBy}
            className={styles.input}
          />
          <p id="login-phone-hint" className={styles.hint}>
            A US number as you&apos;d dial it, or + and the country code.
          </p>
          {entry.error && (
            <p
              id="login-phone-error"
              role="alert"
              className={`${account.error} ${styles.fieldError}`}
            >
              {entry.error}
            </p>
          )}
          <button type="submit" className={account.cta} disabled={submitting}>
            {submitting ? "Getting a code…" : "Get a code"}
          </button>
        </form>
      </>
    );
  }

  const from = formatPhone(shown.phone);
  return (
    <>
      {waiting ? (
        <>
          <p ref={instructions} tabIndex={-1} className={account.lede}>
            Text this code to TraderTexts from your phone.
          </p>
          <div className={styles.bubbleRow}>
            <p className={styles.bubble}>
              <span aria-hidden="true">{shown.code}</span>
              <span className="sr-only">{[...shown.code].join(" ")}</span>
            </p>
          </div>
          <p className={styles.to}>
            to <strong>{displayNumber}</strong> from <strong>{from}</strong>
          </p>
          <a className={account.cta} href={`sms:${number}?&body=${shown.code}`}>
            Text the code
          </a>
          <p role="status" className={styles.status}>
            <span className={styles.pulse} aria-hidden="true" />
            Waiting for your text…
          </p>
          <p className={account.note}>
            The code works once, for 10 minutes, and logs in only this browser.
            Send it from {from}, not from an email address in iMessage. Never
            text a code someone else sent you.
          </p>
        </>
      ) : (
        <>
          <p role="status" className={account.lede}>
            That code expired or a newer one was requested.
          </p>
          <button
            type="button"
            className={account.cta}
            onClick={() => renew(shown.phone)}
            disabled={renewing}
          >
            {renewing ? "Getting a code…" : "Get a new code"}
          </button>
        </>
      )}

      {error && (
        <p role="alert" className={account.error}>
          {error}
        </p>
      )}

      <button
        type="button"
        className={styles.link}
        onClick={() => changeNumber(shown.phone)}
      >
        Use a different number
      </button>
    </>
  );
}
