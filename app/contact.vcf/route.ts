import { sharkIcon } from "../shark-icon";

// The TraderTexts contact card: the name, the number people text and the
// whale shark photo, so the thread shows up as "TraderTexts" instead of a
// bare number. It reads nothing from the request, so it's built once.

/**
 * Escapes a vCard text value: backslashes, commas, semicolons and newlines
 * have meanings of their own.
 */
function escapeText(value: string): string {
  return value.replace(/[\\,;]/g, (char) => `\\${char}`).replace(/\n/g, "\\n");
}

/**
 * Folds a line to at most 75 characters, continuing on lines that start
 * with a space, as vCard requires. Every character here is ASCII, so
 * characters and bytes match.
 */
function fold(line: string): string {
  const parts = [line.slice(0, 75)];
  for (let i = 75; i < line.length; i += 74) parts.push(` ${line.slice(i, i + 74)}`);
  return parts.join("\r\n");
}

export async function GET() {
  const number = process.env.MSGBUBBLES_PHONE_NUMBER;
  if (!number) return new Response("Not found", { status: 404 });

  const photo = Buffer.from(
    await sharkIcon(256, { round: false }).arrayBuffer(),
  ).toString("base64");
  const site = process.env.VERCEL_PROJECT_PRODUCTION_URL;

  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    "N:;TraderTexts;;;",
    "FN:TraderTexts",
    "ORG:TraderTexts",
    `TEL;TYPE=CELL:${number}`,
    ...(site ? [`URL:https://${site}`] : []),
    `NOTE:${escapeText('Text "help" for commands. Not financial advice.')}`,
    `PHOTO;ENCODING=b;TYPE=PNG:${photo}`,
    "END:VCARD",
  ];

  return new Response(`${lines.map(fold).join("\r\n")}\r\n`, {
    headers: {
      "Content-Type": "text/vcard; charset=utf-8",
      // Inline, so phones open the card to save it rather than download it.
      "Content-Disposition": 'inline; filename="TraderTexts.vcf"',
    },
  });
}
