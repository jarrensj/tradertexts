"use client";

import { unstable_rethrow } from "next/navigation";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import account from "../account.module.css";
import { addAlert, changeAlert, deleteAlert, type AlertsResult } from "./actions";
import styles from "./alerts.module.css";

type CoinOption = { id: number; symbol: string; name: string };
type AlertItem = {
  id: number;
  coinSymbol: string;
  /** "BTC above $50,000" */
  label: string;
  /** The target as a plain number, to start editing from. */
  target: string;
};

/**
 * The new-alert form and the list of waiting alerts, each with Edit and
 * Delete. The actions refresh the page's list; their messages show in one
 * announced line between the two.
 */
export function AlertsManager({
  coins,
  alerts,
}: {
  coins: CoinOption[];
  alerts: AlertItem[];
}) {
  const [result, setResult] = useState<AlertsResult | null>(null);
  // Controlled, so a failed submit keeps what was typed.
  const [coin, setCoin] = useState(String(coins[0]?.id ?? ""));
  const [target, setTarget] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [newTarget, setNewTarget] = useState("");

  async function run(
    action: (formData: FormData) => Promise<AlertsResult>,
    formData: FormData,
  ): Promise<AlertsResult> {
    let outcome: AlertsResult;
    try {
      outcome = await action(formData);
    } catch (error) {
      // Logged out: the action redirects to /login. Let Next.js follow it.
      unstable_rethrow(error);
      outcome = {
        ok: false,
        message: "Couldn't reach TraderTexts. Check your connection and try again.",
      };
    }
    setResult(outcome);
    return outcome;
  }

  return (
    <>
      <form
        className={styles.panel}
        action={async (formData) => {
          if ((await run(addAlert, formData)).ok) setTarget("");
        }}
      >
        <h2 className={styles.heading}>New alert</h2>
        <div className={styles.fields}>
          <label className={styles.field}>
            <span>Coin</span>
            <select name="coin" value={coin} onChange={(e) => setCoin(e.target.value)}>
              {coins.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.symbol} · {option.name}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Target price (USD)</span>
            <input
              name="target"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              inputMode="decimal"
              autoComplete="off"
              placeholder="50,000 or 50k"
              required
            />
          </label>
        </div>
        <Submit idle="Set alert" busy="Setting…" className={account.cta} />
        <p className={styles.hint}>
          Whether it waits for the price to go above or below your target
          depends on the price right now.
        </p>
      </form>

      <div className={styles.messages}>
        <p role="status" className={styles.ok}>
          {result?.ok ? result.message : ""}
        </p>
        <p role="alert" className={account.error}>
          {result && !result.ok ? result.message : ""}
        </p>
      </div>

      <h2 className={styles.heading}>Waiting</h2>
      {alerts.length === 0 ? (
        <p className={account.note}>No alerts waiting.</p>
      ) : (
        <ul className={styles.list}>
          {alerts.map((alert) => (
            <li key={alert.id} className={styles.item}>
              {editing === alert.id ? (
                <form
                  className={styles.edit}
                  action={async (formData) => {
                    if ((await run(changeAlert, formData)).ok) setEditing(null);
                  }}
                >
                  <input type="hidden" name="id" value={alert.id} />
                  <label className={styles.field}>
                    <span>{alert.label}: new target</span>
                    <input
                      name="target"
                      value={newTarget}
                      onChange={(e) => setNewTarget(e.target.value)}
                      inputMode="decimal"
                      autoComplete="off"
                      required
                      autoFocus
                    />
                  </label>
                  <div className={styles.actions}>
                    <Submit idle="Save" busy="Saving…" className={styles.small} />
                    <button
                      type="button"
                      className={styles.small}
                      onClick={() => setEditing(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <span className={styles.label}>{alert.label}</span>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.small}
                      aria-label={`Edit ${alert.label}`}
                      onClick={() => {
                        setEditing(alert.id);
                        setNewTarget(alert.target);
                      }}
                    >
                      Edit
                    </button>
                    <form
                      action={async (formData) => {
                        await run(deleteAlert, formData);
                      }}
                    >
                      <input type="hidden" name="id" value={alert.id} />
                      <Submit
                        idle="Delete"
                        busy="Deleting…"
                        className={`${styles.small} ${styles.danger}`}
                        label={`Delete ${alert.label}`}
                      />
                    </form>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Submit({
  idle,
  busy,
  className,
  label,
}: {
  idle: string;
  busy: string;
  className: string;
  label?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} aria-label={label}>
      {pending ? busy : idle}
    </button>
  );
}
