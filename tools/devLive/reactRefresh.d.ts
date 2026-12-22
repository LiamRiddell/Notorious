/**
 * The parts of React Refresh's runtime that hot apply calls (ADR-0641). The package ships no
 * types, so they are named here, as the package documents them.
 */
declare module "react-refresh/runtime" {
  export function injectIntoGlobalHook(globalObject: object): void;
  export function register(type: unknown, id: string): void;
  export function setSignature(type: unknown, key: string, forceReset?: boolean): void;
  export function performReactRefresh(): unknown;
}
