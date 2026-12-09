import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect, unstable_rethrow } from "next/navigation";
import { Suspense } from "react";
import { currentCode, LOGIN_COOKIE, type ShownCode } from "@/lib/login-challenges";
import { formatPhone } from "@/lib/phone";
import {
  describeHandle,
  getVerifiedSessionHandle,
  isSessionConfigured,
} from "@/lib/session";
import { logOut } from "./actions";
import styles from "./login.module.css";
import { LoginPanel } from "./login-panel";
import { DEFAULT_RETURN_PATH, returnPath } from "./return-path";

export const metadata: Metadata = {
  title: "Log in · TraderTexts",
  robots: { index: false },
};

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className={styles.page}>
      <header className={styles.top}>
        <Link href="/" className={styles.wordmark}>
          TraderTexts
        </Link>
      </header>
      <section className={styles.card}>
        <Suspense
          fallback={
            <>
              <h1 className={styles.title}>Log in</h1>
              <p className={styles.status}>Loading…</p>
            </>
          }
        >
          <LoginState searchParams={searchParams} />
        </Suspense>
      </section>
    </main>
  );
}

async function LoginState({
  searchParams,
}: {
  searchParams: PageProps<"/login">["searchParams"];
}) {
  const { from } = await searchParams;
  const to = returnPath(from);

  let handle;
  try {
    handle = await getVerifiedSessionHandle();
  } catch (error) {
    // Reading the cookie throws on purpose while prerendering: let Next.js
    // have that.
    unstable_rethrow(error);
    console.error("Checking the session failed", error);
    return (
      <>
        <h1 className={styles.title}>Log in</h1>
        <p role="alert" className={styles.error}>
          Couldn&apos;t check whether you&apos;re logged in. Reload the page to try again.
        </p>
      </>
    );
  }
  // A session logged out everywhere counts as logged out, so its browser
  // can log in again here.
  if (handle) {
    // Already logged in: carry on to where they were headed.
    if (to !== DEFAULT_RETURN_PATH) redirect(to);
    return (
      <>
        <h1 className={styles.title}>You&apos;re logged in</h1>
        <p className={styles.lede}>As {describeHandle(handle)}.</p>
        <form action={logOut}>
          <button type="submit" className={styles.secondary}>
            Log out
          </button>
        </form>
      </>
    );
  }

  const number = process.env.MSGBUBBLES_PHONE_NUMBER;
  if (!number || !isSessionConfigured()) {
    return (
      <>
        <h1 className={styles.title}>Log in</h1>
        <p className={styles.lede}>Logging in isn&apos;t available right now.</p>
      </>
    );
  }

  // A code this browser was already shown, so a reload keeps it. Without
  // one, the panel asks for a phone number first.
  let shown: ShownCode | null = null;
  try {
    shown = await currentCode((await cookies()).get(LOGIN_COOKIE)?.value);
  } catch (error) {
    console.error("Loading a login challenge failed", error);
  }

  return (
    <>
      <h1 className={styles.title}>Log in</h1>
      <LoginPanel
        number={number}
        displayNumber={formatPhone(number)}
        initial={shown}
        returnTo={to}
      />
    </>
  );
}
