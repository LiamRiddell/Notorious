/**
 * @module
 * Which model addresses are accepted (ADR-0530 decision 6, items 1 and 2). `https` goes anywhere;
 * plain `http` goes only where it cannot leave the network: `localhost`, loopback addresses
 * (127.0.0.0/8, ::1) and private address literals (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16,
 * fc00::/7 and link-local). A name other than `localhost` is not trusted for `http`, because a
 * name can change what it resolves to, so a server on the network is entered by its address. The
 * address holds no sign-in, no query and no fragment, so the key is the only secret and it goes
 * only in a header. The fence is the single `host:port` of the address, never a range.
 */
import { isPrivateHost } from "@notorious/protocol/privateHost";
import { ModelAddressError } from "./modelErrors.ts";

export { isPrivateHost };

/**
 * The longest address read.
 */
export const MAX_MODEL_ADDRESS = 2048;

/**
 * An address that passed the rules, in the pieces the fence and the adapter use.
 */
export interface CheckedAddress {
  /**
   * The address without a trailing slash, as the provider's base.
   */
  readonly base: string;
  /**
   * The host as the fence names it, an IPv6 literal in brackets.
   */
  readonly host: string;
  /**
   * The port, the scheme's own when the address gave none.
   */
  readonly port: number;
  /**
   * True for `https`.
   */
  readonly secure: boolean;
  /**
   * True when the host is on this computer or a private network, so `http` is allowed.
   */
  readonly private: boolean;
  /**
   * The fence: `host:port`, the one network entry the model worker is given.
   */
  readonly fence: string;
}

/**
 * Reads and checks an address, or throws a `ModelAddressError` that names the rule and never the
 * address (an address can hold what a person typed by mistake).
 */
export function checkModelAddress(address: string): CheckedAddress {
  if (address.length === 0 || address.length > MAX_MODEL_ADDRESS) {
    throw new ModelAddressError("the address is empty or too long");
  }
  // Hidden characters, spaces and look-alike letters are refused before the URL standard sees them.
  if (!/^[\x21-\x7e]+$/.test(address)) throw new ModelAddressError("the address is not plain text");
  const url = URL.parse(address);
  if (url === null) throw new ModelAddressError("the address is not a web address");
  const secure = url.protocol === "https:";
  if (!secure && url.protocol !== "http:") {
    throw new ModelAddressError("the address is not http or https");
  }
  if (url.username !== "" || url.password !== "") {
    throw new ModelAddressError("the address holds a sign-in");
  }
  if (url.search !== "" || url.hash !== "") {
    throw new ModelAddressError("the address holds a query or a fragment");
  }
  if (url.hostname.startsWith("xn--") || url.hostname.includes(".xn--")) {
    throw new ModelAddressError("the address names a host in look-alike letters");
  }
  const privateHost = isPrivateHost(url.hostname);
  if (!secure && !privateHost) {
    throw new ModelAddressError("plain http is only for this computer and private addresses");
  }
  const port = url.port === "" ? (secure ? 443 : 80) : Number(url.port);
  return {
    base: url.href.replace(/\/+$/, ""),
    host: url.hostname,
    port,
    secure,
    private: privateHost,
    fence: `${url.hostname}:${port}`,
  };
}
