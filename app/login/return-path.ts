import { safeReturnPath } from "@/lib/return-path";

/** Where logging in lands without a `from`: this page, showing who's in. */
export const DEFAULT_RETURN_PATH = "/login";

/**
 * Where to go after logging in: the same-site page that sent someone here
 * (`from`), or the default.
 */
export function returnPath(from: unknown): string {
  return typeof from === "string" && from !== ""
    ? safeReturnPath(from)
    : DEFAULT_RETURN_PATH;
}
