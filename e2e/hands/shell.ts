/**
 * @module
 * The stand-in for the desktop shell's window in a `@window` run (#4176). The app draws its own
 * title bar only when the shell says it may, and a browser tab has no shell, so without this no
 * scenario would see the bar a person has, nor the buttons in it.
 */

/**
 * Where on the page the stand-in keeps what the title bar asked of the window, in order.
 */
export const SHELL_ASKED = "scenarioShellAsked";

/**
 * How far the frame of a maximized window reaches above the page on Windows, in pixels.
 */
const MAXIMIZED_FRAME_TOP = 7;

/**
 * The script that puts the stand-in on a page before the page's own scripts run. The page sets
 * all its bound functions at once, so the stand-in adds itself to whatever is set.
 */
export const SHELL_STAND_IN = `(() => {
  const asked = [];
  let maximized = false;
  let bound = {};
  const notoriousWindow = (action) => {
    asked.push(action);
    if (action === "toggleMaximize") maximized = !maximized;
    const frameTop = maximized ? ${MAXIMIZED_FRAME_TOP} : 0;
    return Promise.resolve({ chrome: "custom", maximized, active: true, frameTop });
  };
  window.${SHELL_ASKED} = asked;
  Object.defineProperty(window, "bindings", {
    get: () => bound,
    set: (given) => { bound = { ...given, notoriousWindow }; },
  });
})();`;
