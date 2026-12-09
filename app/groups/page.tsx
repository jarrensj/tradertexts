import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { MAX_SLUG_LENGTH } from "@/lib/group-slugs";
import { myGroups, type MyGroups } from "@/lib/groups";
import { getUsername } from "@/lib/profiles";
import { getSessionHandle } from "@/lib/session";
import { ActionForm } from "./action-form";
import { createGroupAction } from "./actions";
import styles from "./groups.module.css";

export const metadata: Metadata = {
  title: "Groups · TraderTexts",
  robots: { index: false },
};

export default function GroupsPage() {
  return (
    <main className={styles.page}>
      <header className={styles.top}>
        <Link href="/" className={styles.wordmark}>
          TraderTexts
        </Link>
        <nav className={styles.nav} aria-label="Account">
          <Link href="/settings">Settings</Link>
        </nav>
      </header>
      <section className={styles.card}>
        <h1 className={styles.title}>Groups</h1>
        <Suspense fallback={<p className={styles.lede}>Loading…</p>}>
          <Groups />
        </Suspense>
      </section>
    </main>
  );
}

async function Groups() {
  const handle = await getSessionHandle();
  if (!handle) redirect("/login?from=/groups");

  let username: string | null;
  let mine: MyGroups;
  try {
    [username, mine] = await Promise.all([getUsername(handle), myGroups(handle)]);
  } catch (error) {
    console.error("Loading someone's groups failed", error);
    return (
      <p role="alert" className={styles.error}>
        Couldn&apos;t load your groups. Reload the page to try again.
      </p>
    );
  }
  const { groups } = mine;

  return (
    <>
      <p className={styles.lede}>
        Share price alerts with friends. People in a group only ever see each
        other&apos;s usernames, never numbers.
      </p>

      <section className={styles.section} aria-labelledby="yours">
        <h2 id="yours" className={styles.sectionTitle}>
          Your groups
        </h2>
        {groups.length > 0 ? (
          <ul className={styles.list}>
            {groups.map(({ slug }) => (
              <li key={slug}>
                <Link href={`/groups/${slug}`} className={styles.groupLink}>
                  <span className={styles.name}>{slug}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>You don&apos;t have any groups yet.</p>
        )}
      </section>

      {username ? (
        <section className={styles.section} aria-labelledby="create">
          <h2 id="create" className={styles.sectionTitle}>
            Make a group
          </h2>
          <ActionForm
            action={createGroupAction}
            field={{
              name: "slug",
              label: "Group name",
              hint: `One word, up to ${MAX_SLUG_LENGTH} letters, numbers, - or _, like “degens”. Not a coin or a command. It can't change later.`,
            }}
            buttons={[{ intent: "create", label: "Make group", tone: "primary" }]}
          />
        </section>
      ) : (
        <p className={styles.note}>
          To make a group,{" "}
          <Link href="/settings" className={styles.link}>
            pick a username
          </Link>{" "}
          first. It&apos;s how people in your groups see you, instead of your
          number.
        </p>
      )}
    </>
  );
}
