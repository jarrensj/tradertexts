import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { groupPage, type GroupPage } from "@/lib/groups";
import { getSessionHandle } from "@/lib/session";
import { ActionForm } from "../action-form";
import { deleteGroupAction } from "../actions";
import styles from "../groups.module.css";

export const metadata: Metadata = {
  title: "Group · TraderTexts",
  robots: { index: false },
};

export default function GroupRoute({ params }: PageProps<"/groups/[slug]">) {
  return (
    <main className={styles.page}>
      <header className={styles.top}>
        <Link href="/" className={styles.wordmark}>
          TraderTexts
        </Link>
        <nav className={styles.nav} aria-label="Account">
          <Link href="/groups">Groups</Link>
          <Link href="/settings">Settings</Link>
        </nav>
      </header>
      <section className={styles.card}>
        <Suspense fallback={<p className={styles.lede}>Loading…</p>}>
          <Group params={params} />
        </Suspense>
      </section>
    </main>
  );
}

async function Group({ params }: { params: PageProps<"/groups/[slug]">["params"] }) {
  const slug = (await params).slug.toLowerCase();
  const valid = /^[a-z0-9_-]{1,20}$/.test(slug);
  const handle = await getSessionHandle();
  if (!handle) redirect(valid ? `/login?from=/groups/${slug}` : "/login?from=/groups");

  let page: GroupPage | null = null;
  try {
    if (valid) page = await groupPage(handle, slug);
  } catch (error) {
    console.error("Loading a group failed", error);
    return (
      <>
        <h1 className={styles.title}>Group</h1>
        <p role="alert" className={styles.error}>
          Couldn&apos;t load this group. Reload the page to try again.
        </p>
      </>
    );
  }
  if (!page) {
    return (
      <>
        <h1 className={styles.title}>No such group</h1>
        <p className={styles.lede}>
          There&apos;s no group called “{valid ? slug : "that"}”.{" "}
          <Link href="/groups" className={styles.link}>
            See your groups
          </Link>
          .
        </p>
      </>
    );
  }

  return (
    <>
      <h1 className={styles.title}>{page.slug}</h1>
      {page.owner ? (
        <Owner slug={page.slug} />
      ) : (
        <p className={styles.lede}>You&apos;re not in this group.</p>
      )}
    </>
  );
}

/** The page for the group's owner, and what they can do. */
function Owner({ slug }: { slug: string }) {
  return (
    <>
      <p className={styles.lede}>You&apos;re its owner.</p>

      <section className={`${styles.section} ${styles.endZone}`} aria-labelledby="end">
        <h2 id="end" className={styles.sectionTitle}>
          Delete this group
        </h2>
        <p className={styles.note}>This can&apos;t be undone.</p>
        <ActionForm
          action={deleteGroupAction}
          hidden={{ slug }}
          field={{ name: "confirm", label: `Type ${slug} to confirm` }}
          buttons={[{ intent: "delete", label: "Delete group", tone: "danger" }]}
        />
      </section>
    </>
  );
}
