import { ImageResponse } from "next/og";

import { WHALE_SHARK_PIXELS } from "./whale-shark";

const GRID_WIDTH = Math.max(...WHALE_SHARK_PIXELS.map((row) => row.length));
const GRID_HEIGHT = WHALE_SHARK_PIXELS.length;

// The same colors as the shark's contact photo on the landing page.
const SKY = "linear-gradient(180deg, #9fd3ff, #4a9fe8)";
const SHARK = "#0b3a66";

/**
 * The whale shark as one SVG path, a square per skin or gill pixel. Spots
 * and the eye are left out, so the background shows through them. A single
 * path keeps neighboring pixels from showing seams when it's scaled down.
 */
function sharkSvg(): string {
  const squares = WHALE_SHARK_PIXELS.flatMap((row, y) =>
    [...row].flatMap((pixel, x) =>
      pixel === "#" || pixel === "|" ? [`M${x} ${y}h1v1h-1z`] : [],
    ),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${GRID_WIDTH} ${GRID_HEIGHT}"><path fill="${SHARK}" d="${squares.join("")}"/></svg>`;
}

/**
 * A square PNG of the whale shark on sky blue, like its contact photo.
 * `round` clips it to a circle, for browser tabs; home screen icons stay
 * square, since phones round them themselves.
 */
export function sharkIcon(size: number, { round }: { round: boolean }) {
  // The shark fills most of the width, nudged right as in the contact
  // photo, so its tail clears the circle's edge.
  const width = Math.round(size * 0.86);
  const height = Math.round((width * GRID_HEIGHT) / GRID_WIDTH);
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: "100%",
          height: "100%",
          backgroundImage: SKY,
          borderRadius: round ? "50%" : 0,
        }}
      >
        <img
          alt=""
          src={`data:image/svg+xml,${encodeURIComponent(sharkSvg())}`}
          width={width}
          height={height}
          style={{ marginLeft: Math.round(size * 0.04) }}
        />
      </div>
    ),
    { width: size, height: size },
  );
}
