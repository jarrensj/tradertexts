import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { isOptedOut } from "@/lib/opt-outs";
import { MAX_SCREENSHOT_BYTES, screenshotReply } from "@/lib/position-screenshots";
import { SCREENSHOT_READS_PER_DAY } from "@/lib/screenshot-limit";
import { screenshotReader } from "@/lib/screenshot-reader";
import { describeHandle, getSessionHandle } from "@/lib/session";
import { logOut } from "../login/actions";
import styles from "../settings/settings.module.css";
import { PositionForm } from "./position-form";
import position from "./position.module.css";

export const metadata: Metadata = {
  title: "Position · TraderTexts",
  robots: { index: false },
};

export default function PositionPage() {
  return (
    <main className={styles.page}>
      <header className={styles.top}>
        <Link href="/" className={styles.wordmark}>
          TraderTexts
        </Link>
      </header>
      <section className={styles.card}>
        <h1 className={styles.title}>Position</h1>
        <Suspense fallback={<p className={styles.lede}>Loading…</p>}>
          <Position />
        </Suspense>
      </section>
    </main>
  );
}

async function Position() {
  const handle = await getSessionHandle();
  if (!handle) redirect("/login?from=/position");

  let textsOff = false;
  try {
    textsOff = await isOptedOut(handle);
  } catch (error) {
    // Only for the reminder below; the upload works either way.
    console.error("Checking whether texts are off failed", error);
  }

  return (
    <>
      <p className={styles.lede}>
        Logged in as {describeHandle(handle)}. Upload a screenshot of a trading position, and
        TraderTexts suggests a price alert near its liquidation price.
      </p>
      {textsOff && (
        <p className={styles.callout}>
          Your texts are off, so an alert can&apos;t text you. Turn them on in{" "}
          <Link href="/settings" className={position.link}>
            Settings
          </Link>{" "}
          first.
        </p>
      )}
      {screenshotReader() ? (
        <PositionForm
          maxBytes={MAX_SCREENSHOT_BYTES}
          tooBig={screenshotReply({ kind: "bad-image" })}
          perDay={SCREENSHOT_READS_PER_DAY}
        />
      ) : (
        <p role="alert" className={styles.error}>
          {screenshotReply({ kind: "unavailable" })}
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
