import "server-only";

import { cookies } from "next/headers";
import { GATE_COOKIE, hasAccess } from "./gate";

/**
 * Whether the current request carries a valid gate cookie. Server Functions
 * call this themselves rather than trusting the proxy alone: they're
 * reachable by direct POST, and a matcher change could drop them from it.
 */
export async function hasSiteAccess(): Promise<boolean> {
  return hasAccess((await cookies()).get(GATE_COOKIE)?.value);
}
