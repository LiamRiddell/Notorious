/**
 * @module
 * A tiny page the anchor build test bundles: one component with one host element inside it, and the
 * shapes the anchor has to hold across (fragments, spread props, memo and forwardRef, a reordered
 * list, an element drawn by a component in another file).
 */
import { createElement, forwardRef, Fragment, memo, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { KitButton } from "./anchorKit.tsx";

function Card() {
  return (
    <section>
      <button type="button">Go</button>
    </section>
  );
}

/**
 * The fixture's markup, as the build under test renders it.
 */
export const markup: string = renderToStaticMarkup(createElement(Card));

function Many() {
  return (
    <>
      <span>one</span>
      <Fragment>
        <span>two</span>
      </Fragment>
    </>
  );
}

function Spread(props: Record<string, string>) {
  return <div {...props}>spread</div>;
}

const Wrapped = memo(forwardRef<HTMLElement, { readonly label: string }>(
  function Wrapped(props, ref) {
    return <i ref={ref}>{props.label}</i>;
  },
));

function List(props: { readonly items: readonly string[] }): ReactNode {
  return <ul>{props.items.map((item) => <li key={item}>{item}</li>)}</ul>;
}

/**
 * The markup of each shape.
 */
export const shapes: Record<string, string> = {
  fragments: renderToStaticMarkup(createElement(Many)),
  spread: renderToStaticMarkup(createElement(Spread, { id: "s" })),
  spreadOwn: renderToStaticMarkup(createElement(Spread, { "data-nv-src": "tools/own.tsx:1:1" })),
  wrapped: renderToStaticMarkup(createElement(Wrapped, { label: "m" })),
  listForward: renderToStaticMarkup(createElement(List, { items: ["a", "b", "c"] })),
  listReordered: renderToStaticMarkup(createElement(List, { items: ["c", "a", "b"] })),
  kit: renderToStaticMarkup(createElement(KitButton, null, "Kit")),
};
