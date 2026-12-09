import { SeaLife } from "./sea-life";
import { WHALE_SHARK_PIXELS } from "./whale-shark";
import { ChatDemo } from "./chat-demo";
import { demoThread } from "./demo-thread";
import { LandingNav } from "./landing-nav";
import styles from "./landing.module.css";

// "btc" is ready to send, so trying it is one tap.
const TRY_TEXT = "btc";

export default async function Home() {
  // The number people text. Without it there's nothing to tap, so the
  // button is left out rather than pointing nowhere.
  const number = process.env.MSGBUBBLES_PHONE_NUMBER;
  const thread = await demoThread();

  return (
    <main className={styles.landing}>
      <SeaLife />
      <header className={styles.top}>
        <span className={styles.wordmark}>
          <PixelWhaleShark color="currentColor" />
          TraderTexts
        </span>
        <LandingNav />
      </header>

      <section className={styles.hero}>
        <div className={styles.device}>
          <div className={styles.bezel}>
            <div className={styles.phone}>
              <div className={styles.island} aria-hidden="true" />
              <div className={styles.statusBar} aria-hidden="true">
                <span>9:41</span>
                <StatusIcons />
              </div>

              <header className={styles.header}>
                <div className={styles.contact}>
                  <div className={styles.avatar}>
                    <PixelWhaleShark />
                  </div>
                  <p className={styles.name}>
                    TraderTexts <span>›</span>
                  </p>
                </div>
                <span className={styles.video} aria-hidden="true">
                  <svg width="27" height="18" viewBox="0 0 27 18" fill="currentColor">
                    <rect width="18" height="18" rx="4.5" />
                    <path d="M20 6.2 25.6 2.4c.6-.4 1.4 0 1.4.8v11.6c0 .8-.8 1.2-1.4.8L20 11.8z" />
                  </svg>
                </span>
              </header>

              <ChatDemo messages={thread} />

              <div className={styles.composer} aria-hidden="true">
                <span className={styles.plus}>+</span>
                <span className={styles.field}>
                  iMessage
                  <svg width="14" height="20" viewBox="0 0 14 20" fill="currentColor">
                    <rect x="3.5" width="7" height="13" rx="3.5" />
                    <path
                      d="M1 9.5a6 6 0 0 0 12 0M7 15.5V19"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      fill="none"
                    />
                  </svg>
                </span>
              </div>
              <div className={styles.homeIndicator} aria-hidden="true" />
            </div>
          </div>
        </div>

        <h1 className={styles.headline}>
          <span>prices and market caps,</span> one text away.
        </h1>
        {number && (
          <>
            <a className={styles.cta} href={`sms:${number}?&body=${TRY_TEXT}`}>
              text &ldquo;{TRY_TEXT}&rdquo; to try it
            </a>
            {/* A plain link: the card is a file to open, not a page. Shown only
                on touch screens (see .saveContact). */}
            <a className={styles.saveContact} href="/contact.vcf">
              save the contact
            </a>
          </>
        )}
        <p className={styles.caption}>
          btc, eth, or any Robinhood Chain token address.
        </p>
      </section>
    </main>
  );
}

/** The whale shark as crisp SVG pixels, for the logo and contact photo. */
function PixelWhaleShark({ color = "#0b3a66" }: { color?: string }) {
  const width = Math.max(...WHALE_SHARK_PIXELS.map((row) => row.length));
  return (
    <svg
      viewBox={`0 0 ${width} ${WHALE_SHARK_PIXELS.length}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {WHALE_SHARK_PIXELS.flatMap((row, y) =>
        [...row].map((pixel, x) =>
          pixel === "#" || pixel === "|" ? (
            <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={color} />
          ) : null,
        ),
      )}
    </svg>
  );
}

/** Signal, Wi-Fi and battery, as on an iPhone's status bar. */
function StatusIcons() {
  return (
    <span className={styles.statusIcons}>
      <svg width="18" height="12" viewBox="0 0 18 12" fill="currentColor">
        <rect y="8" width="3" height="4" rx="1" />
        <rect x="5" y="5.5" width="3" height="6.5" rx="1" />
        <rect x="10" y="3" width="3" height="9" rx="1" />
        <rect x="15" width="3" height="12" rx="1" />
      </svg>
      <svg width="16" height="12" viewBox="0 0 16 12" fill="currentColor">
        <path d="M8 2.4c2.3 0 4.4.9 6 2.4l1.2-1.2A10.2 10.2 0 0 0 8 .7 10.2 10.2 0 0 0 .8 3.6L2 4.8a8.5 8.5 0 0 1 6-2.4Z" />
        <path d="M8 5.8c1.4 0 2.6.5 3.6 1.4l1.2-1.2A6.8 6.8 0 0 0 8 4.1 6.8 6.8 0 0 0 3.2 6l1.2 1.2c1-.9 2.2-1.4 3.6-1.4Z" />
        <path d="M8 9.1c.5 0 .9.2 1.2.5L8 11.6 6.8 9.6c.3-.3.7-.5 1.2-.5Z" />
      </svg>
      <svg width="27" height="13" viewBox="0 0 27 13" fill="none">
        <rect x=".5" y=".5" width="23" height="12" rx="3.5" stroke="currentColor" opacity=".4" />
        <rect x="2" y="2" width="20" height="9" rx="2" fill="currentColor" />
        <path d="M25 4.5v4c.8-.3 1.5-1.1 1.5-2s-.7-1.7-1.5-2Z" fill="currentColor" opacity=".4" />
      </svg>
    </span>
  );
}
