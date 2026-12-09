import type { Route } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getSessionHandle } from "@/lib/session";
import { logOut } from "./login/actions";
import styles from "./landing.module.css";

// Pages for people who are logged in, linked before "log out". Adding a
// page is one line here.
const ACCOUNT_LINKS: { href: Route; label: string }[] = [
  { href: "/settings", label: "settings" },
];

/**
 * The landing page's top right: "log in", or "settings" and "log out" once
 * logged in.
 * Only the session read waits for the request, so the rest of the page
 * still prerenders. Until it's read, the "log in" link holds the spot.
 */
export function LandingNav() {
  return (
    <nav aria-label="Account" className={styles.nav}>
      <Suspense fallback={<LogInLink />}>
        <AccountLinks />
      </Suspense>
    </nav>
  );
}

async function AccountLinks() {
  if (!(await getSessionHandle())) return <LogInLink />;
  return (
    <>
      {ACCOUNT_LINKS.map(({ href, label }) => (
        <Link key={href} href={href} className={styles.navLink}>
          {label}
        </Link>
      ))}
      <form action={logOut}>
        <button type="submit" className={styles.navLink}>
          log out
        </button>
      </form>
    </>
  );
}

function LogInLink() {
  return (
    <Link href="/login" className={styles.navLink}>
      log in
    </Link>
  );
}
