import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { MAX_SLUG_LENGTH } from "@/lib/group-slugs";
import { myGroups, type MyGroups } from "@/lib/groups";
import { getUsername } from "@/lib/profiles";
import { getSessionHandle } from "@/lib/session";
import { ActionForm } from "./action-form";
import { createGroupAction, joinAction, leaveAction } from "./actions";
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
  const { groups, invites, requests } = mine;

  return (
    <>
      <p className={styles.lede}>
        Share price alerts with friends. TraderTexts texts each of you on your
        own, and people in a group only ever see each other&apos;s usernames,
        never numbers.
      </p>

      {invites.length > 0 && (
        <section className={styles.section} aria-labelledby="invites">
          <h2 id="invites" className={styles.sectionTitle}>
            Invites
          </h2>
          <ul className={styles.list}>
            {invites.map(({ slug, invitedBy }) => (
              <li key={slug} className={styles.row}>
                <div className={styles.who}>
                  <span className={styles.name}>{slug}</span>
                  {invitedBy && <span className={styles.meta}>from @{invitedBy}</span>}
                </div>
                <div className={styles.rowActions}>
                  <ActionForm
                    action={joinAction}
                    hidden={{ slug }}
                    buttons={[{ intent: "accept", label: "Join", tone: "primary" }]}
                  />
                  <ActionForm
                    action={leaveAction}
                    hidden={{ slug }}
                    buttons={[{ intent: "decline", label: "Decline" }]}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={styles.section} aria-labelledby="yours">
        <h2 id="yours" className={styles.sectionTitle}>
          Your groups
        </h2>
        {groups.length > 0 ? (
          <ul className={styles.list}>
            {groups.map(({ slug, role, requests: waiting }) => (
              <li key={slug}>
                <Link href={`/groups/${slug}`} className={styles.groupLink}>
                  <span className={styles.who}>
                    <span className={styles.name}>{slug}</span>
                    {role !== "member" && <span className={styles.meta}>{role}</span>}
                  </span>
                  {waiting > 0 && (
                    <span className={styles.badge}>
                      {waiting === 1 ? "1 request" : `${waiting} requests`}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>You&apos;re not in any groups yet.</p>
        )}
      </section>

      {requests.length > 0 && (
        <section className={styles.section} aria-labelledby="requests">
          <h2 id="requests" className={styles.sectionTitle}>
            Waiting for approval
          </h2>
          <ul className={styles.list}>
            {requests.map(({ slug }) => (
              <li key={slug} className={styles.row}>
                <span className={styles.name}>{slug}</span>
                <ActionForm
                  action={leaveAction}
                  hidden={{ slug }}
                  buttons={[{ intent: "withdraw", label: "Withdraw" }]}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {username ? (
        <>
          <section className={styles.section} aria-labelledby="create">
            <h2 id="create" className={styles.sectionTitle}>
              Make a group
            </h2>
            <ActionForm
              wide
              action={createGroupAction}
              field={{
                name: "slug",
                label: "Group name",
                hint: `One word, up to ${MAX_SLUG_LENGTH} letters, numbers, - or _, like “degens”. Not a coin or a command. Members text it, so it can't change later.`,
              }}
              buttons={[{ intent: "create", label: "Make group", tone: "primary" }]}
            />
          </section>
          <section className={styles.section} aria-labelledby="join">
            <h2 id="join" className={styles.sectionTitle}>
              Join a group
            </h2>
            <ActionForm
              wide
              action={joinAction}
              field={{
                name: "slug",
                label: "Group name",
                hint: "If it invited you, you're in. If not, its owner or an admin has to approve you.",
              }}
              buttons={[{ intent: "join", label: "Ask to join" }]}
            />
          </section>
        </>
      ) : (
        <p className={styles.note}>
          To make or join a group,{" "}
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
