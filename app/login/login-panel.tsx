"use client";

import { unstable_rethrow } from "next/navigation";
import {
  startTransition,
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import type { ShownCode } from "@/lib/login-challenges";
import { checkLogin, getLoginCode, type CodeResult } from "./actions";
import account from "../account.module.css";
import styles from "./login.module.css";

// How often the page asks whether its code has been texted in.
const POLL_MS = 2000;

/**
 * The code to text in, a button that opens Messages with it filled in, and
 * a poll that logs this browser in once the text arrives.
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
  const [fetching, startFetching] = useTransition();

  const fetchCode = useCallback(() => {
    startFetching(async () => {
      let result: CodeResult;
      try {
        result = await getLoginCode();
      } catch {
        result = {
          ok: false,
          error: "Couldn't get a login code. Check your connection and try again.",
        };
      }
      if (result.ok) {
        setShown(result.shown);
        setExpired(false);
        setError(null);
      } else {
        setError(result.error);
      }
    });
  }, []);

  // A first visit gets its code straight away. (Once: development runs
  // effects twice.)
  const asked = useRef(false);
  useEffect(() => {
    if (initial || asked.current) return;
    asked.current = true;
    fetchCode();
  }, [initial, fetchCode]);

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

  return (
    <>
      {waiting && (
        <>
          <p className={account.lede}>
            Text this code to TraderTexts from your phone. The number you text
            from is the one you&apos;re logged in as.
          </p>
          <div className={styles.bubbleRow}>
            <p className={styles.bubble}>
              <span aria-hidden="true">{shown.code}</span>
              <span className="sr-only">{[...shown.code].join(" ")}</span>
            </p>
          </div>
          <p className={styles.to}>
            to <strong>{displayNumber}</strong>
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
            Never text a code someone else sent you.
          </p>
        </>
      )}

      {expired && (
        <>
          <p role="status" className={account.lede}>
            That code expired before it was texted in.
          </p>
          <button
            type="button"
            className={account.cta}
            onClick={fetchCode}
            disabled={fetching}
          >
            {fetching ? "Getting a code…" : "Get a new code"}
          </button>
        </>
      )}

      {!shown && !error && (
        <p role="status" className={styles.status}>
          Getting a code…
        </p>
      )}

      {error && (
        <>
          <p role="alert" className={account.error}>
            {error}
          </p>
          {!shown && (
            <button
              type="button"
              className={account.secondary}
              onClick={fetchCode}
              disabled={fetching}
            >
              Try again
            </button>
          )}
        </>
      )}
    </>
  );
}
