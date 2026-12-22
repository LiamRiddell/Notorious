/**
 * @module
 * Holds a screen of the launcher, the vault's home and the notices that come with the window back
 * until the `vault` slice of English has arrived (ADR-0275). The slice is asked for as the app
 * begins, so it is in before any of these screens is shown; the wait only covers a script that is
 * slow or cannot be had, when the screen shows ids rather than nothing (`WithMessages`).
 */
import type { ReactNode } from "react";
import { WithMessages } from "./withMessages.tsx";

/**
 * A component that draws `Body` once the `vault` messages are in, and nothing before that.
 */
export function inVaultMessages<Props extends object>(
  Body: (props: Props) => ReactNode,
): (props: Props) => ReactNode {
  return (props) => (
    <WithMessages slice="vault">
      <Body {...props} />
    </WithMessages>
  );
}
