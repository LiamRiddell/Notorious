/**
 * @module
 * Which hosts plain `http` may be used for (ADR-0530 decision 6, ADR-0536): `localhost`, loopback
 * addresses (127.0.0.0/8, ::1) and private address literals (10.0.0.0/8, 172.16.0.0/12,
 * 192.168.0.0/16, fc00::/7 and link-local), because a call there cannot leave the network. A name
 * other than `localhost` is not trusted, since a name can change what it resolves to, so a
 * server on the network is entered by its address. One rule, read by the form that adds a model
 * (`endpointProblem`) and by the address check the model worker applies (`checkModelAddress`), so
 * neither accepts or refuses an address the other does not.
 */

/**
 * True when `host` (as the URL standard writes it) is an IPv4 literal of this computer or a
 * private or link-local range.
 */
function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return false;
  const [first = 0, second = 0] = parts.map(Number);
  if (first === 127 || first === 10) return true;
  if (first === 172) return second >= 16 && second <= 31;
  if (first === 192) return second === 168;
  return first === 169 && second === 254;
}

/**
 * True when `host` is an IPv6 literal in brackets that is loopback, unique local (fc00::/7) or
 * link-local (fe80::/10). An IPv4 address written inside an IPv6 one is not trusted.
 */
function isPrivateIpv6(host: string): boolean {
  if (!host.startsWith("[") || !host.endsWith("]")) return false;
  const inner = host.slice(1, -1);
  if (inner === "::1") return true;
  const groups = inner.split(":");
  if (groups.length < 3) return false;
  const first = groups[0] ?? "";
  if (!/^[0-9a-f]{1,4}$/.test(first)) return false;
  const value = parseInt(first, 16);
  return (value & 0xfe00) === 0xfc00 || (value & 0xffc0) === 0xfe80;
}

/**
 * True when plain `http` may be used for `host`.
 */
export function isPrivateHost(host: string): boolean {
  return host === "localhost" || isPrivateIpv4(host) || isPrivateIpv6(host);
}
