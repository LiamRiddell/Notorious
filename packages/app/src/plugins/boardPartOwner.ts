/**
 * @module
 * Who holds the board's end strip (agent chat step 3 review): the page tells each plugin's part
 * host which plugin is asking, so one part's strip is never overwritten or released by another,
 * and the strip is given back when its part closes or its plugin is turned off. A part never
 * names an owner itself.
 */
import type { BoardPart, BoardPartHost } from "./pagePlugin.ts";

/**
 * `host` as one plugin's part sees it: its end strip requests carry `owner`.
 */
export function ownedHost<Host extends Pick<BoardPartHost, "reserveEnd" | "releaseEnd">>(
  host: Host,
  owner: string,
): Host {
  if (host.reserveEnd === undefined && host.releaseEnd === undefined) return host;
  return {
    ...host,
    reserveEnd: (width, options) => host.reserveEnd?.(width, { ...options, owner }) ?? false,
    releaseEnd: (options) => host.releaseEnd?.({ ...options, owner }) ?? false,
  };
}

const BOUND = new WeakMap<object, Map<PropertyKey, { from: unknown; bound: unknown }>>();

/**
 * `method` of `target` bound to it, the same function each time it is asked for, so a part's
 * methods keep one identity as they would on the part itself.
 */
function bound(target: object, key: PropertyKey, method: unknown): unknown {
  if (typeof method !== "function") return method;
  const methods = BOUND.get(target) ?? new Map<PropertyKey, { from: unknown; bound: unknown }>();
  BOUND.set(target, methods);
  const known = methods.get(key);
  if (known !== undefined && known.from === method) return known.bound;
  const made: unknown = method.bind(target);
  methods.set(key, { from: method, bound: made });
  return made;
}

/**
 * `part` that gives back the end strip its plugin holds when it closes or is turned off. Every
 * other member is the part's own. A part may be a class with private fields, which a method
 * called with the proxy as `this` would refuse ("Cannot read private member"), as the packaged
 * app's minified build showed; so every method is handed out bound to the part itself.
 */
export function releasingPart(
  part: BoardPart,
  host: Pick<BoardPartHost, "releaseEnd">,
  owner: string,
): BoardPart {
  if (host.releaseEnd === undefined) return part;
  const release = () => void host.releaseEnd?.({ owner, animate: false });
  return new Proxy(part, {
    get: (target, key) => {
      if (key === "close") return () => (release(), target.close());
      // A plugin turned off gives the strip back even when its own `off` throws.
      if (key === "off") {
        return () => {
          try {
            target.off?.();
          } finally {
            release();
          }
        };
      }
      const member = Reflect.get(target, key, target);
      // A method called on the proxy would run with the proxy as `this`; bound, it runs on the part.
      return typeof member === "function" && key !== "constructor"
        ? bound(target, key, member)
        : member;
    },
  });
}
