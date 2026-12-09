import { createHmac } from "node:crypto";

// SESSION_SECRET signs the login session cookie (lib/session.ts) and the
// site password gate cookie (lib/gate.ts), and keys the hash of the IPs the
// gate counts wrong passwords from. Each use signs under its own label, so
// a signature made for one never checks out as another.

// Shorter secrets are treated as unset rather than signing with a weak key.
const MIN_SECRET_LENGTH = 32;

/** SESSION_SECRET, or undefined when it's unset or too short to sign with. */
export function signingSecret(): string | undefined {
  const secret = process.env.SESSION_SECRET;
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : undefined;
}

/** HMAC-SHA256 of "<label>.<payload>", keyed by `secret`. */
export function sign(label: string, payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(`${label}.${payload}`).digest();
}
