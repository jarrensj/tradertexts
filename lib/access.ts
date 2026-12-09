import "server-only";

import { cookies } from "next/headers";
import { connection } from "next/server";
import { GATE_COOKIE, hasAccess } from "./gate";

/**
 * Whether the current request carries a valid gate cookie. Server Functions
 * call this themselves rather than trusting the proxy alone: they're
 * reachable by direct POST, and a matcher change could drop them from it.
 */
export async function hasSiteAccess(): Promise<boolean> {
  const value = (await cookies()).get(GATE_COOKIE)?.value;
  // Checking the cookie's age reads the clock, so this only runs for a real
  // request, never while prerendering or prefetching.
  await connection();
  return hasAccess(value);
}
