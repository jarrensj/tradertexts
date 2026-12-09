import { parsePhoneNumberFromString } from "libphonenumber-js";

/** A recipient to text: what msgbubbles gets, and how to show it. */
export type Recipient = { handle: string; display: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Turns what someone typed into a recipient: a phone number in E.164
 * ("+12015550123"), or an iMessage email. Numbers without a country code are
 * read as US. Returns null for anything that isn't a valid number or email.
 *
 * msgbubbles only checks that a number has a plausible length, so a typo
 * like an area code starting with 0 or 1 would still be queued. Checking
 * validity here catches those before anything is sent.
 */
export function parseRecipient(input: string): Recipient | null {
  const value = input.trim();
  if (EMAIL.test(value)) {
    const email = value.toLowerCase();
    return { handle: email, display: email };
  }

  const phone = parsePhoneNumberFromString(value, "US");
  if (!phone?.isValid()) return null;
  return {
    handle: phone.number,
    display:
      phone.country === "US" ? phone.formatNational() : phone.formatInternational(),
  };
}
