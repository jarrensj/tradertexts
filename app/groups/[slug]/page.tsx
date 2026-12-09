import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { listGroupAlerts, type GroupAlert } from "@/lib/group-alerts";
import { groupPage, MAX_MEMBERS, type GroupPage, type Person } from "@/lib/groups";
import { getUsername } from "@/lib/profiles";
import { getSessionHandle } from "@/lib/session";
import { ActionForm } from "../action-form";
import {
  deleteAlertAction,
  deleteGroupAction,
  inviteAction,
  joinAction,
  leaveAction,
  manageAction,
} from "../actions";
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

const ROLE_NAMES = { owner: "its owner", admin: "an admin", member: "a member" } as const;

async function Group({ params }: { params: PageProps<"/groups/[slug]">["params"] }) {
  const slug = (await params).slug.toLowerCase();
  const valid = /^[a-z0-9_-]{1,20}$/.test(slug);
  const handle = await getSessionHandle();
  if (!handle) redirect(valid ? `/login?from=/groups/${slug}` : "/login?from=/groups");

  let page: GroupPage | null = null;
  let username: string | null = null;
  let alerts: GroupAlert[] | null = null;
  try {
    if (valid) {
      [page, username, alerts] = await Promise.all([
        groupPage(handle, slug),
        getUsername(handle),
        listGroupAlerts(handle, slug),
      ]);
    }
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

  const { me } = page;
  return (
    <>
      <h1 className={styles.title}>{page.slug}</h1>
      {me.status === "active" ? (
        <Inside page={page} role={me.role} alerts={alerts ?? []} />
      ) : me.status === "invited" ? (
        <>
          <p className={styles.lede}>
            {me.invitedBy ? `@${me.invitedBy} invited you` : "You're invited"} to
            this group. Join to get its alerts by text.
          </p>
          <ActionForm
            wide
            action={joinAction}
            hidden={{ slug: page.slug }}
            buttons={[{ intent: "accept", label: "Join", tone: "primary" }]}
          />
          <ActionForm
            wide
            action={leaveAction}
            hidden={{ slug: page.slug }}
            buttons={[{ intent: "decline", label: "Decline" }]}
          />
        </>
      ) : me.status === "requested" ? (
        <>
          <p className={styles.lede}>
            You asked to join. Its owner or an admin has to approve you, and
            you&apos;ll get a text if they do.
          </p>
          <ActionForm
            wide
            action={leaveAction}
            hidden={{ slug: page.slug }}
            buttons={[{ intent: "withdraw", label: "Withdraw request" }]}
          />
        </>
      ) : (
        <>
          <p className={styles.lede}>You&apos;re not in this group.</p>
          {username ? (
            <ActionForm
              wide
              action={joinAction}
              hidden={{ slug: page.slug }}
              buttons={[{ intent: "join", label: "Ask to join", tone: "primary" }]}
            />
          ) : (
            <p className={styles.note}>
              To ask to join,{" "}
              <Link href="/settings" className={styles.link}>
                pick a username
              </Link>{" "}
              first.
            </p>
          )}
        </>
      )}
    </>
  );
}

/** The page for someone in the group: its members, and what they can do. */
function Inside({
  page,
  role,
  alerts,
}: {
  page: GroupPage;
  role: Person["role"];
  alerts: GroupAlert[];
}) {
  const manager = role === "owner" || role === "admin";
  const slug = page.slug;
  return (
    <>
      <p className={styles.lede}>
        You&apos;re {ROLE_NAMES[role]}. Its alerts come to you by text, one to
        one: nobody here sees anyone&apos;s number.
      </p>

      <section className={styles.section} aria-labelledby="members">
        <h2 id="members" className={styles.sectionTitle}>
          Members · {page.members.length}
        </h2>
        <ul className={styles.list}>
          {page.members.map((person) => (
            <li key={person.id} className={styles.row}>
              <span className={styles.who}>
                <span className={styles.name}>@{person.username}</span>
                {person.role !== "member" && <span className={styles.meta}>{person.role}</span>}
              </span>
              <MemberButtons slug={slug} person={person} viewer={role} />
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="alerts">
        <h2 id="alerts" className={styles.sectionTitle}>
          Alerts · {alerts.length}
        </h2>
        {alerts.length > 0 ? (
          <ul className={styles.list}>
            {alerts.map((alert) => (
              <li key={alert.id} className={styles.row}>
                <span className={styles.who}>
                  <span className={styles.alert}>{alert.summary}</span>
                  <span className={styles.meta}>by @{alert.setter}</span>
                </span>
                {manager && (
                  <ActionForm
                    action={deleteAlertAction}
                    hidden={{ slug, alert: alert.id }}
                    buttons={[{ intent: "delete", label: "Delete", tone: "danger" }]}
                  />
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>No alerts waiting.</p>
        )}
        <p className={styles.note}>
          {manager ? (
            <>
              To set one, text <code className={styles.code}>alert {slug} btc 100000</code> or{" "}
              <code className={styles.code}>alert {slug} btc 5%</code> to TraderTexts.
              Everyone here gets a text when it&apos;s set and when it goes off.
            </>
          ) : (
            "Its owner and admins set them. You get a text when one is set and when it goes off."
          )}
        </p>
      </section>

      {manager && (
        <>
          {page.requests.length > 0 && (
            <section className={styles.section} aria-labelledby="requests">
              <h2 id="requests" className={styles.sectionTitle}>
                Asking to join · {page.requests.length}
              </h2>
              <ul className={styles.list}>
                {page.requests.map((person) => (
                  <li key={person.id} className={styles.row}>
                    <span className={styles.name}>@{person.username}</span>
                    <ActionForm
                      action={manageAction}
                      hidden={{ slug, member: person.id }}
                      buttons={[
                        { intent: "approve", label: "Approve", tone: "primary" },
                        { intent: "decline", label: "Decline" },
                      ]}
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={styles.section} aria-labelledby="invite">
            <h2 id="invite" className={styles.sectionTitle}>
              Invite someone
            </h2>
            <ActionForm
              wide
              action={inviteAction}
              hidden={{ slug }}
              field={{
                name: "username",
                label: "Their username",
                prefix: "@",
                hint: `They get one text inviting them, and join by texting back. Up to ${MAX_MEMBERS} people.`,
              }}
              buttons={[{ intent: "invite", label: "Invite", tone: "primary" }]}
            />
          </section>

          {page.invites.length > 0 && (
            <section className={styles.section} aria-labelledby="invited">
              <h2 id="invited" className={styles.sectionTitle}>
                Invited · {page.invites.length}
              </h2>
              <ul className={styles.list}>
                {page.invites.map((person) => (
                  <li key={person.id} className={styles.row}>
                    <span className={styles.who}>
                      <span className={styles.name}>@{person.username}</span>
                      {person.invitedBy && (
                        <span className={styles.meta}>by @{person.invitedBy}</span>
                      )}
                    </span>
                    <ActionForm
                      action={manageAction}
                      hidden={{ slug, member: person.id }}
                      buttons={[{ intent: "cancel-invite", label: "Cancel" }]}
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <section className={`${styles.section} ${styles.endZone}`} aria-labelledby="end">
        {role === "owner" ? (
          <>
            <h2 id="end" className={styles.sectionTitle}>
              Delete this group
            </h2>
            <p className={styles.note}>
              Everyone stops getting its texts, and nobody is told. This
              can&apos;t be undone.
            </p>
            <ActionForm
              wide
              action={deleteGroupAction}
              hidden={{ slug }}
              field={{ name: "confirm", label: `Type ${slug} to confirm` }}
              buttons={[{ intent: "delete", label: "Delete group", tone: "danger" }]}
            />
          </>
        ) : (
          <>
            <h2 id="end" className={styles.sectionTitle}>
              Leave this group
            </h2>
            <ActionForm
              wide
              action={leaveAction}
              hidden={{ slug }}
              buttons={[{ intent: "leave", label: "Leave group", tone: "danger" }]}
            />
          </>
        )}
      </section>
    </>
  );
}

/**
 * What the viewer can do to one member: the owner changes admins and
 * members and removes them; admins remove members. Nobody acts on
 * themselves or the owner here. The server checks all of this again.
 */
function MemberButtons({
  slug,
  person,
  viewer,
}: {
  slug: string;
  person: Person;
  viewer: Person["role"];
}) {
  if (person.role === "owner" || viewer === "member") return null;
  if (viewer === "admin" && person.role !== "member") return null;
  const buttons =
    viewer === "owner"
      ? [
          person.role === "admin"
            ? { intent: "make-member", label: "Make member" }
            : { intent: "make-admin", label: "Make admin" },
          { intent: "remove", label: "Remove", tone: "danger" as const },
        ]
      : [{ intent: "remove", label: "Remove", tone: "danger" as const }];
  return <ActionForm action={manageAction} hidden={{ slug, member: person.id }} buttons={buttons} />;
}
