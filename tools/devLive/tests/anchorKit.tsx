/**
 * @module
 * A stand-in for a kit component: the build test renders it from another file to show that an
 * element a component renders anchors to the component's file, not to the file that uses it.
 */
import type { ReactNode } from "react";

/**
 * A button the way a kit component draws one: a host element written in this file.
 */
export function KitButton(props: { readonly children: ReactNode }): ReactNode {
  return <button type="button" className="kit">{props.children}</button>;
}
