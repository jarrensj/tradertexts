"use client";

import { Fragment, useEffect, useState } from "react";
import type { DemoMessage } from "./demo-thread";
import styles from "./landing.module.css";

// How long things take, in ms.
const TYPING = 1400;
const AFTER_MINE = 650;
const AFTER_THEIRS = 1600;

/**
 * Plays a conversation once: each reply shows the typing bubble first,
 * like the app does. With reduced motion, it's all there at once.
 */
export function ChatDemo({ messages }: { messages: DemoMessage[] }) {
  const [shown, setShown] = useState(0);
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    const timers: number[] = [];
    const at = (ms: number, run: () => void) =>
      timers.push(window.setTimeout(run, ms));

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      at(0, () => setShown(messages.length));
    } else {
      let time = 400;
      messages.forEach((message, i) => {
        if (message.from === "them") {
          at(time, () => setTyping(true));
          time += TYPING;
        }
        at(time, () => {
          setTyping(false);
          setShown(i + 1);
        });
        time += message.from === "me" ? AFTER_MINE : AFTER_THEIRS;
      });
    }
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [messages]);

  const visible = messages.slice(0, shown);
  const lastIsMine = visible.at(-1)?.from === "me";

  return (
    <div className={styles.thread}>
      <p className={styles.stamp}>
        <strong>iMessage</strong>
        <br />
        Today 9:41 AM
      </p>
      {visible.map((message, i) => (
        <Fragment key={i}>
          <div className={message.from === "me" ? styles.me : styles.them}>
            {message.text}
          </div>
          {message.sample && <p className={styles.sampleNote}>Sample price, not live</p>}
        </Fragment>
      ))}
      {lastIsMine && !typing && <p className={styles.receipt}>Delivered</p>}
      {typing && (
        <div className={styles.typing} aria-label="typing">
          <span />
          <span />
          <span />
        </div>
      )}
    </div>
  );
}
