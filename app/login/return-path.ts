import { safeReturnPath } from "@/lib/gate";

/** Where logging in lands without a `from`: the alerts page. */
export const DEFAULT_RETURN_PATH = "/alerts";

/**
 * Where to go after logging in: the same-site page that sent someone here
 * (`from`), or the default. Never /login itself, which would loop.
 */
export function returnPath(from: unknown): string {
  const path =
    typeof from === "string" && from !== "" ? safeReturnPath(from) : DEFAULT_RETURN_PATH;
  return /^\/login(?:[/?#]|$)/.test(path) ? DEFAULT_RETURN_PATH : path;
}
