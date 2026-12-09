import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { isOptedOut } from "@/lib/opt-outs";
import { getUsername } from "@/lib/profiles";
import { describeHandle, getSessionHandle } from "@/lib/session";
import { DEFAULT_SETTINGS, getUserSettings } from "@/lib/user-settings";
import { logOut } from "../login/actions";
import styles from "./settings.module.css";
import { TextsForm } from "./texts-form";
import { UsernameForm } from "./username-form";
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
  const handle = await getSessionHandle();
  if (!handle) redirect("/login?from=/settings");

  let username: string | null = null;
  let textsOff = false;
  let settings = DEFAULT_SETTINGS;
  let loaded = true;
  try {
    [username, textsOff, settings] = await Promise.all([
      getUsername(handle),
      isOptedOut(handle),
      getUserSettings(handle),
    ]);
  } catch (error) {
    console.error("Loading settings failed", error);
    loaded = false;
  }

  return (
    <>
      <p className={styles.lede}>Logged in as {describeHandle(handle)}.</p>
      {loaded ? (
        <>
          <UsernameForm current={username} />
          <TextsForm off={textsOff} />
          <WatchlistMovesForm on={settings.showWatchlistMoves} />
        </>
      ) : (
        <p role="alert" className={styles.error}>
          Couldn&apos;t load your settings. Reload the page to try again.
        </p>
      )}
      <form action={logOut} className={styles.logOut}>
        <button type="submit" className={styles.secondary}>
          Log out
        </button>
      </form>
    </>
  );
}
