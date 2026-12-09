import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { knownCoins } from "@/lib/coinmarketcap";
import {
  alertCondition,
  listWebAlerts,
  MAX_PENDING_PER_HANDLE,
} from "@/lib/price-alerts";
import { describeHandle, getSessionHandle } from "@/lib/session";
import account from "../account.module.css";
import { logOut } from "../login/actions";
import { AlertsManager } from "./alerts-manager";
import styles from "./alerts.module.css";

export const metadata: Metadata = {
  title: "Alerts · TraderTexts",
  robots: { index: false },
};

// An example alert text, as the help text and landing page word it.
const EXAMPLE = "alert btc 50000";

export default function AlertsPage() {
  return (
    <main className={account.page}>
      <header className={account.top}>
        <Link href="/" className={account.wordmark}>
          TraderTexts
        </Link>
      </header>
      <section className={`${account.card} ${styles.wide}`}>
        <h1 className={account.title}>Your alerts</h1>
        <Suspense fallback={<p className={account.lede}>Loading…</p>}>
          <Alerts />
        </Suspense>
      </section>
    </main>
  );
}

async function Alerts() {
  const handle = await getSessionHandle();
  if (!handle) redirect("/login?from=/alerts");

  const alerts = await listWebAlerts(handle);
  const number = process.env.MSGBUBBLES_PHONE_NUMBER;

  return (
    <>
      <p className={account.lede}>
        Logged in as {describeHandle(handle)}. Each alert texts you once, when
        the price gets there. Up to {MAX_PENDING_PER_HANDLE} can wait at a time.
      </p>
      <AlertsManager
        coins={knownCoins().map(({ id, symbol, name }) => ({ id, symbol, name }))}
        alerts={alerts.map((alert) => ({
          id: alert.id,
          coinSymbol: alert.coinSymbol,
          label: `${alert.coinSymbol} ${alertCondition(alert.direction, alert.targetUsd)}`,
          target: String(alert.targetUsd),
        }))}
      />
      <p className={account.note}>
        You can also text &ldquo;{EXAMPLE}&rdquo;
        {number && (
          <>
            {" "}
            to{" "}
            <a
              className={styles.link}
              href={`sms:${number}?&body=${encodeURIComponent(EXAMPLE)}`}
            >
              TraderTexts
            </a>
          </>
        )}{" "}
        to set an alert, or &ldquo;alerts&rdquo; to list them.
      </p>
      <form action={logOut}>
        <button type="submit" className={account.secondary}>
          Log out
        </button>
      </form>
    </>
  );
}
