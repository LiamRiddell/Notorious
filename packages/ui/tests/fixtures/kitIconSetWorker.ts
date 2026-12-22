/// <reference lib="deno.worker" />
/**
 * @module
 * Loads the kit's build in a fresh worker with the icon set the test sends as
 * `window.NuiIconSet`, then draws the icons the test names with the kit's own Icon and sends
 * back their markup. Each worker loads the build once, so each set is read as the page reads it.
 */
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { IconProps } from "../../src/kit/index.d.ts";
import { loadedKit } from "../../src/kitShape.ts";

self.onmessage = async (event: MessageEvent<{ set: unknown; draws: IconProps[] }>) => {
  Reflect.set(globalThis, "window", globalThis);
  Reflect.set(globalThis, "React", React);
  Reflect.set(globalThis, "NuiIconSet", event.data.set);
  await import("../../src/kit/bundle.js");
  const kit = loadedKit(globalThis);
  const markup = event.data.draws.map((props) =>
    renderToStaticMarkup(React.createElement(kit.Icon, props))
  );
  self.postMessage({ markup, prototypeClean: Object.keys(Object.prototype).length === 0 });
};
