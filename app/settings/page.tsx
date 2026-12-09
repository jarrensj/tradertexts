import type { Metadata } from "next";
import Link from "next/link";
import { redirect, unstable_rethrow } from "next/navigation";
import { Suspense } from "react";
import { isOptedOut } from "@/lib/opt-outs";
import { describeHandle, getVerifiedSessionHandle } from "@/lib/session";
import { DEFAULT_SETTINGS, getUserSettings } from "@/lib/user-settings";
import { logOut } from "../login/actions";
import { LogOutEverywhereForm } from "./log-out-everywhere-form";
import styles from "./settings.module.css";
import { TextsForm } from "./texts-form";
import { WatchlistMovesForm } from "./watchlist-moves-form";

export const metadata: Metadata = {
  title: "Settings · TraderTexts",
  robots: { index: false },
};

export default function SettingsPage() {
  return (
    <main className={styles.page}>
      <header className={styles.top}>
        <Link href="/" className={styles.wordmark}>
          TraderTexts
        </Link>
      </header>
      <section className={styles.card}>
        <h1 className={styles.title}>Settings</h1>
        <Suspense fallback={<p className={styles.lede}>Loading…</p>}>
          <Settings />
        </Suspense>
      </section>
    </main>
  );
}

async function Settings() {
  let handle;
  try {
    handle = await getVerifiedSessionHandle();
  } catch (error) {
    // Reading the cookie throws on purpose while prerendering: let Next.js
    // have that.
    unstable_rethrow(error);
    // Without knowing the session still counts, show nothing of theirs.
    console.error("Checking the session failed", error);
    return (
      <>
        <LoadError />
        <LogOutForm />
      </>
    );
  }
  if (!handle) redirect("/login?from=/settings");

  let textsOff = false;
  let settings = DEFAULT_SETTINGS;
  let loaded = true;
  try {
    [textsOff, settings] = await Promise.all([isOptedOut(handle), getUserSettings(handle)]);
  } catch (error) {
    console.error("Loading settings failed", error);
    loaded = false;
  }

  return (
    <>
      <p className={styles.lede}>Logged in as {describeHandle(handle)}.</p>
      {loaded ? (
        <>
          <TextsForm off={textsOff} />
          <WatchlistMovesForm on={settings.showWatchlistMoves} />
        </>
      ) : (
        <LoadError />
      )}
      <LogOutEverywhereForm />
      <LogOutForm />
    </>
  );
}

function LoadError() {
  return (
    <p role="alert" className={styles.error}>
      Couldn&apos;t load your settings. Reload the page to try again.
    </p>
  );
}

function LogOutForm() {
  return (
    <form action={logOut} className={styles.logOut}>
      <button type="submit" className={styles.secondary}>
        Log out
      </button>
    </form>
  );
}
