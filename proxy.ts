import { NextResponse, type NextRequest } from "next/server";
import { GATE_COOKIE, hasAccess } from "./lib/gate";

// Every page and route needs the gate cookie except the gate itself (its
// form posts back to /gate), the msgbubbles webhook, which checks the
// delivery's signature instead, and the price alert check, which Vercel Cron
// calls with CRON_SECRET (and which can't follow a redirect to the gate).
// Server Functions check access again on their own, since a matcher change
// could silently drop them from this proxy.
const PUBLIC_PATHS = new Set([
  "/gate",
  "/api/msgbubbles/events",
  "/api/alerts/check",
]);

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next();

  if (hasAccess(request.cookies.get(GATE_COOKIE)?.value)) {
    return NextResponse.next();
  }

  const gate = new URL("/gate", request.url);
  const from = `${pathname}${search}`;
  if (from !== "/") gate.searchParams.set("from", from);
  return NextResponse.redirect(gate);
}

export const config = {
  // Everything except Next.js build output and image optimization.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
