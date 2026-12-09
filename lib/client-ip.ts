import { isIP } from "node:net";

// Where a request came from, for limits per client. On Vercel, x-real-ip
// (what its ipAddress() helper reads) and x-forwarded-for hold the client's
// public IP, and Vercel overwrites any a client sends, so they can't be
// spoofed there. Off Vercel, they're only as trustworthy as the proxy in
// front: `next start` on its own fills in x-forwarded-for from the socket
// but keeps one a client sent.

/**
 * The client a request came from, as a key for per-client limits: its IPv4
 * address, or the /64 its IPv6 address is in (one home's or phone's
 * network, which can hand out any address in it). Null when the request
 * doesn't carry a usable address.
 */
export function clientKey(headers: Headers): string | null {
  const ip =
    headers.get("x-real-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (!ip) return null;
  // A zone ("fe80::1%en0") only means something on the server's own network.
  const address = ip.replace(/%.*$/, "");
  const version = isIP(address);
  if (version === 4) return address;
  if (version !== 6) return null;

  const groups = ipv6Groups(address);
  // An IPv4 address written as IPv6 (::ffff:192.0.2.1) is that IPv4 client.
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join(".");
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(":")}::/64`;
}

/** A valid IPv6 address's eight 16-bit groups, with "::" and a dotted tail expanded. */
function ipv6Groups(address: string): number[] {
  const parse = (part: string): number[] =>
    part === ""
      ? []
      : part.split(":").flatMap((group) => {
          if (!group.includes(".")) return [parseInt(group, 16)];
          const [a, b, c, d] = group.split(".").map(Number);
          return [(a << 8) | b, (c << 8) | d];
        });
  const [head, tail] = address.split("::").map(parse);
  if (!tail) return head;
  return [...head, ...Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}
