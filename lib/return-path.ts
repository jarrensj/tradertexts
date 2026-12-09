// Any origin works as a base for resolving a path; this one can't be real.
const RETURN_BASE = "https://return-path.invalid";

/**
 * A same-site path to return to after logging in; anything
 * else becomes "/". Browsers drop tabs and newlines from URLs and read "\"
 * as "/", so "/<tab>/evil.example" or "/\evil.example" would leave the
 * site: anything with a control character or backslash is refused. The
 * rest is resolved the way a browser would, kept only if it stays on this
 * site, and returned normalized. A normalized path starting with "//"
 * ("/.//evil.example" becomes "//evil.example") is refused too, since a
 * browser reads that as another site.
 */
export function safeReturnPath(from: string | null | undefined): string {
  if (!from || !from.startsWith("/")) return "/";
  if (/[\u0000-\u001f\u007f\\]/.test(from)) return "/";
  let url: URL;
  try {
    url = new URL(from, RETURN_BASE);
  } catch {
    return "/";
  }
  if (url.origin !== RETURN_BASE || url.pathname.startsWith("//")) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}
