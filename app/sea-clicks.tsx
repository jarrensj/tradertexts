"use client";

import { useRef, useState } from "react";
import styles from "./landing.module.css";

// How long a startled swimmer takes to calm back down to its usual pace.
const SETTLE_MS = 2500;

// The easing loop running for each swimmer, so a second click restarts it.
const settling = new WeakMap<Element, number>();

/**
 * Makes a swimmer dart: its swim, drift and tail run `burst` times faster,
 * then ease back to normal. Changing the animations' playback rate keeps
 * them where they are, so nothing jumps.
 */
function dart(swimmer: HTMLElement, burst: number) {
  const animations = swimmer.getAnimations({ subtree: true });
  window.cancelAnimationFrame(settling.get(swimmer) ?? 0);
  const start = performance.now();

  const step = (now: number) => {
    const progress = Math.min((now - start) / SETTLE_MS, 1);
    const rate = 1 + (burst - 1) * (1 - progress) ** 2;
    for (const animation of animations) animation.playbackRate = rate;
    if (progress < 1) settling.set(swimmer, window.requestAnimationFrame(step));
    else settling.delete(swimmer);
  };
  step(start);
}

type Bubble = { id: number; x: number; y: number };

/**
 * The sea behind the landing page. Clicking a fish or a whale shark
 * startles it into a dart and lets out a few bubbles. With reduced motion
 * the sea stays still, so clicks do nothing.
 */
export function SeaClicks({ children }: { children: React.ReactNode }) {
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const nextId = useRef(0);

  function startle(event: React.MouseEvent<HTMLDivElement>) {
    const swimmer = (event.target as Element).closest<HTMLElement>("[data-burst]");
    if (!swimmer) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    dart(swimmer, Number(swimmer.dataset.burst));
    const sea = event.currentTarget.getBoundingClientRect();
    const bubble = {
      id: nextId.current++,
      x: event.clientX - sea.left,
      y: event.clientY - sea.top,
    };
    setBubbles((current) => [...current, bubble]);
  }

  return (
    <div className={styles.sea} aria-hidden="true" onClick={startle}>
      {children}
      {bubbles.map((bubble) => (
        <pre
          key={bubble.id}
          className={styles.bubbles}
          style={{ left: bubble.x, top: bubble.y }}
          onAnimationEnd={() =>
            setBubbles((current) => current.filter(({ id }) => id !== bubble.id))
          }
        >
          {" °\no\n ."}
        </pre>
      ))}
    </div>
  );
}
