import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { currentCode, LOGIN_COOKIE, type ShownCode } from "@/lib/login-challenges";
import { describeHandle, getSessionHandle, isSessionConfigured } from "@/lib/session";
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

  const handle = await getSessionHandle();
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

  // A code this browser was already shown, so a reload keeps it.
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
        displayNumber={formatNumber(number)}
        initial={shown}
        returnTo={to}
      />
    </>
  );
}

/** A US number in its usual (xxx) xxx-xxxx form; others as given. */
function formatNumber(e164: string): string {
  const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return us ? `(${us[1]}) ${us[2]}-${us[3]}` : e164;
}
