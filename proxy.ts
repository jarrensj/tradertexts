import { NextResponse, type NextRequest } from "next/server";
import { GATE_COOKIE, hasAccess } from "./lib/gate";

// Only the private pages sit behind the site password: sending texts, and
// the inbox, which shows people's numbers and texts (including codes they
// text to other apps on the same msgbubbles number). The rest of the site is
// public, and the webhook and cron routes authenticate themselves. Server
// Functions and the inbox check access again on their own, since a matcher
// change could silently drop them from this proxy.
export function proxy(request: NextRequest) {
  if (hasAccess(request.cookies.get(GATE_COOKIE)?.value)) {
    return NextResponse.next();
  }

  const { pathname, search } = request.nextUrl;
  const gate = new URL("/gate", request.url);
  gate.searchParams.set("from", `${pathname}${search}`);
  return NextResponse.redirect(gate);
}

export const config = {
  // `:path*` also covers the pages themselves (/send, /inbox) and their
  // Server Action POSTs.
  matcher: ["/send/:path*", "/inbox/:path*"],
};
