import styles from "./landing.module.css";
import { SeaClicks } from "./sea-clicks";

// An ASCII whale shark for the landing page background, facing right.
// "#" is skin (dim on the back, brighter on the belly), "o" a pale spot,
// "|" a gill slit, "e" the eye; anything else is empty.
const WHALE_SHARK = [
  "##............................................",
  ".##...................#.......................",
  "..##.................###......................",
  "...##...............#####.....................",
  "...###.............#######....................",
  "....####.....###############################..",
  ".....###########o#####o######o#####|||########",
  "......#####o####o########o#####o###|||###e####",
  ".....######o########o###########o##|||########",
  "....####...####o#########o#######o#########...",
  "...###.......##########################.......",
  "...##..................##.......####..........",
  "..##....................#.....####............",
  ".##...........................................",
];

/** The whale shark's pixel grid, for drawing it as SVG elsewhere. */
export const WHALE_SHARK_PIXELS = WHALE_SHARK;

// How many columns at the left are tail, and which row the belly starts on.
const TAIL_COLUMNS = 8;
const BELLY_ROW = 9;

/** The tail swung the other way: its columns shifted one pixel right. */
function wag(rows: string[]): string[] {
  return rows.map(
    (row) =>
      "." + row.slice(0, TAIL_COLUMNS - 1) + row.slice(TAIL_COLUMNS),
  );
}

/**
 * Draws the grid as ASCII art, two characters per pixel since a monospace
 * character is about half as wide as it is tall. Brighter glyphs carry
 * more ink, so spots and the belly come out pale against a darker back,
 * like a real whale shark.
 */
function ascii(rows: string[]): string {
  return rows
    .map((row, y) =>
      [...row]
        .map((pixel) => {
          if (pixel === "#") return y >= BELLY_ROW ? "##" : "==";
          if (pixel === "o") return "@@";
          if (pixel === "|") return "||";
          return "  ";
        })
        .join(""),
    )
    .join("\n");
}

const SWIM_A = ascii(WHALE_SHARK);
const SWIM_B = ascii(wag(WHALE_SHARK));

// Little fish, as ASCII fish have always been drawn. Right-facing ones
// swim right; the group's mirroring turns them around.
const SCHOOLS = [
  "><>    ><>\n  ><>     ><>\n><>   ><>",
  "><(((º>\n      ><>   ><>",
  "  ><>\n><>  ><>\n    ><>",
];

type Swimmer = {
  /** Where it swims, from the top of the page, as a CSS length. */
  depth: string;
  /** Seconds to cross the page. */
  pace: number;
  /** How far along it starts, in seconds. */
  head: number;
  /** Swims right to left. */
  back?: boolean;
  /** Font size in px. */
  size: number;
} & ({ kind: "shark" } | { kind: "school"; school: number });

// Whale sharks are big and slow, so they cross slowly; the fish dart.
// Clicked, a fish speeds up a lot more than a whale shark does.
const BURST = { shark: 3, school: 8 };

const SEA: Swimmer[] = [
  { kind: "shark", depth: "16%", pace: 150, head: 40, size: 6 },
  { kind: "shark", depth: "62%", pace: 190, head: 120, back: true, size: 8 },
  { kind: "shark", depth: "86%", pace: 130, head: 15, size: 4 },
  { kind: "school", school: 0, depth: "8%", pace: 45, head: 10, size: 13 },
  { kind: "school", school: 1, depth: "34%", pace: 55, head: 30, back: true, size: 13 },
  { kind: "school", school: 2, depth: "48%", pace: 40, head: 5, size: 12 },
  { kind: "school", school: 0, depth: "76%", pace: 50, head: 22, back: true, size: 12 },
  { kind: "school", school: 1, depth: "95%", pace: 60, head: 48, size: 13 },
];

/** Whale sharks and fish swimming across the page, behind everything. */
export function SeaLife() {
  return (
    <SeaClicks>
      {SEA.map((swimmer, i) => (
        <div
          key={i}
          className={`${styles.swimmer} ${swimmer.back ? styles.facingLeft : ""}`}
          data-burst={BURST[swimmer.kind]}
          style={
            {
              "--depth": swimmer.depth,
              "--size": `${swimmer.size}px`,
              "--pace": `${swimmer.pace}s`,
              "--head": `${-swimmer.head}s`,
            } as React.CSSProperties
          }
        >
          {swimmer.kind === "shark" ? (
            <div className={styles.shark}>
              <pre className={styles.swimA}>{SWIM_A}</pre>
              <pre className={styles.swimB}>{SWIM_B}</pre>
            </div>
          ) : (
            <pre className={styles.school}>{SCHOOLS[swimmer.school]}</pre>
          )}
        </div>
      ))}
    </SeaClicks>
  );
}
