// Phone numbers as people type them, and as texts arrive from them. Texts
// come in from E.164 numbers (+ then the country code and number, up to 15
// digits), so a typed number is turned into that form to compare.

// Spaces, dots, dashes and parentheses people (and autofill) put in numbers.
const FORMATTING = /[\s().\-‐-―]/g;

// A US or Canadian number: area code and exchange can't start with 0 or 1.
const NANP = /^([2-9]\d{2})([2-9]\d{2})(\d{4})$/;

/**
 * A typed phone number in E.164, or null if it isn't one. Numbers without a
 * + are taken as US numbers (10 digits, or 11 starting with 1); others need
 * the + and their country code.
 */
export function toE164(input: string): string | null {
  const compact = input.replace(FORMATTING, "");
  if (compact.length > 20) return null;

  const international = /^\+([1-9]\d{7,14})$/.exec(compact);
  if (international) {
    const digits = international[1];
    // +1 numbers follow the US and Canadian rules.
    if (digits.startsWith("1") && !NANP.test(digits.slice(1))) return null;
    return `+${digits}`;
  }

  const national = /^1?(\d{10})$/.exec(compact);
  return national && NANP.test(national[1]) ? `+1${national[1]}` : null;
}

/** A US or Canadian number in its usual (xxx) xxx-xxxx form; others as given. */
export function formatPhone(e164: string): string {
  const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return us ? `(${us[1]}) ${us[2]}-${us[3]}` : e164;
}
