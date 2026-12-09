import "server-only";

import { cookies } from "next/headers";
import { GATE_COOKIE, hasAccess } from "./gate";

/**
 * Whether the current request carries a valid gate cookie. The inbox calls
 * this itself rather than trusting the proxy alone, since a matcher change
 * could drop it from the proxy.
 */
export async function hasSiteAccess(): Promise<boolean> {
  return hasAccess((await cookies()).get(GATE_COOKIE)?.value);
}
