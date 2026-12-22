/**
 * @module
 * `WithMessages` for a whole component (ADR-0275): the screen is drawn once the messages of its
 * slice have arrived. It is the same wait as writing `<WithMessages slice="name">` round the
 * screen, in a form that costs the first script less when one slice holds several small screens.
 */
import type { ComponentType, ReactNode } from "react";
import type { SliceName } from "./messages/lazy.ts";
import { WithMessages } from "./withMessages.tsx";

/**
 * A component that draws `Screen` once the messages of `slice` are in, and nothing before that.
 */
export function inSlice<Props extends object>(
  slice: SliceName,
  Screen: ComponentType<Props>,
): (props: Props) => ReactNode {
  return (props) => (
    <WithMessages slice={slice}>
      <Screen {...props} />
    </WithMessages>
  );
}
