/**
 * @module
 * The script that listens, in each development tab, for what the server pushes
 * (docs/architecture/dev-feedback.md, Live updates). It runs inside the development shim, which is
 * hashed into the page's policy, so it is plain script text and not a module. It keeps the tab's
 * bridge id (the shim does, in session storage), so a reload lands on the same bridge.
 */

import { PAGE_BUILD_META } from "@notorious/protocol";
import { STYLE_SWAP_AFTER_EVENT, STYLE_SWAP_BEFORE_EVENT } from "./styleSwapEvents.ts";
import { HOT_NOTE_EVENT, HOT_NOTE_KEY } from "./hotEvents.ts";

/**
 * The script text. `notoriousTab` is the shim's promise of the tab's id.
 *
 * It opens one `EventSource` for the tab. A style sheet message swaps the page's style text in
 * place, so a style change moves nothing on the board; two events around the swap let the overlay
 * morph the element a thread follows from its old look to its new one. A reload message, or a reconnect that finds
 * another build than the one the tab loaded, reloads the page, unless a component patch already
 * swapped in what the build holds. A hot message carries such a patch (ADR-0641): the page runtime
 * loads it and swaps it in with React Refresh, so the component updates in place with its state, between
 * the same two events. A patch that cannot be applied, or a change that cannot be patched, leaves the
 * reason in session storage and the next reload message reloads, as it always did. An error message draws a calm
 * panel over the page and the page underneath carries on; the next good build removes it.
 */
export const LIVE_CLIENT = `(function () {
  if (typeof EventSource !== "function") return;
  window.notoriousDevLive = true;
  var meta = document.querySelector('meta[name="${PAGE_BUILD_META}"]');
  var build = meta ? meta.getAttribute("content") : null;
  var panel = null;
  var fade = null;
  var motion = function () {
    return !window.matchMedia || !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  };
  var dismissed = null;
  var showPanel = function (text) {
    if (dismissed === text) return;
    if (!panel) {
      panel = document.createElement("div");
      panel.setAttribute("role", "alert");
      panel.setAttribute("data-dev-live", "error");
      panel.style.cssText = "position:fixed;right:var(--space-4);top:var(--space-4);width:calc(var(--flyout-width) * 2);max-width:calc(100% - var(--space-8));z-index:var(--z-toast);max-height:40vh;overflow:auto;padding:var(--space-3) var(--space-4);border-radius:var(--radius-lg);background:var(--tone-amber-bg);color:var(--tone-amber-fg);border:var(--stroke-hairline) solid var(--tone-amber-border);font:var(--text-body) var(--font-sans);box-shadow:var(--shadow-float)";
      var head = document.createElement("div");
      head.style.cssText = "display:flex;align-items:flex-start;gap:var(--space-3)";
      var title = document.createElement("strong");
      title.style.cssText = "flex:1";
      title.textContent = "The page could not be rebuilt. Your work is safe, and the page you see is the last one that built.";
      var close = document.createElement("button");
      close.type = "button";
      close.textContent = "Dismiss";
      close.setAttribute("aria-label", "Dismiss the build error");
      close.style.cssText = "flex:none;height:var(--control-sm);padding:0 var(--control-padding-x-sm);border-radius:var(--radius-md);border:var(--stroke-hairline) solid var(--tone-amber-border);background:transparent;color:inherit;font:inherit;cursor:pointer";
      var rest = "transparent";
      var paint = function (color) { close.style.background = color; };
      close.addEventListener("pointerenter", function () { paint("var(--tone-amber-border)"); });
      close.addEventListener("pointerleave", function () { paint(rest); });
      close.addEventListener("pointerdown", function () { paint("var(--tone-amber-fg)"); close.style.color = "var(--tone-amber-bg)"; });
      close.addEventListener("pointerup", function () { paint("var(--tone-amber-border)"); close.style.color = "inherit"; });
      close.addEventListener("focus", function () { close.style.outline = "var(--focus-ring-width) solid var(--ring)"; close.style.outlineOffset = "var(--focus-ring-gap)"; });
      close.addEventListener("blur", function () { close.style.outline = "none"; });
      close.addEventListener("click", function () { dismissed = panel.lastChild.textContent; hidePanel(); });
      head.append(title, close);
      var body = document.createElement("pre");
      body.style.cssText = "margin:var(--space-2) 0 0;white-space:pre-wrap;font:var(--text-small) var(--font-mono)";
      panel.append(head, body);
    }
    panel.lastChild.textContent = text;
    if (fade) { fade.cancel(); fade = null; }
    if (!panel.isConnected) {
      (document.body || document.documentElement).append(panel);
      if (motion() && panel.animate) panel.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    }
  };
  var hidePanel = function () {
    if (!panel || !panel.isConnected || fade) return;
    var leaving = panel;
    if (motion() && leaving.animate) {
      fade = leaving.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: "ease-in" });
      fade.onfinish = function () { fade = null; leaving.remove(); };
    } else leaving.remove();
  };
  var STATE_KEY = "notorious.devLive.state";
  var pathOf = function (element) {
    var path = [];
    while (element && element !== document.body) {
      var parent = element.parentElement;
      if (!parent) return null;
      path.unshift(Array.prototype.indexOf.call(parent.children, element) + ":" + element.tagName);
      element = parent;
    }
    return path.join("/");
  };
  var elementAt = function (path) {
    var element = document.body;
    var steps = path.split("/");
    for (var index = 0; index < steps.length && element; index++) {
      var parts = steps[index].split(":");
      var next = element.children[Number(parts[0])];
      element = next && next.tagName === parts[1] ? next : null;
    }
    return element;
  };
  var saveState = function () {
    var state = { at: Date.now(), scrolls: [], fields: [], focus: null };
    var all = document.body ? document.body.querySelectorAll("*") : [];
    for (var index = 0; index < all.length && state.scrolls.length + state.fields.length < 200; index++) {
      var element = all[index];
      if ((element.scrollTop > 0 || element.scrollLeft > 0) && element.clientHeight > 0) {
        var where = pathOf(element);
        if (where) state.scrolls.push([where, element.scrollTop, element.scrollLeft]);
      } else if ((element.tagName === "TEXTAREA" || (element.tagName === "INPUT" && /^(text|search|url|email|number)?$/.test(element.type))) && element.value) {
        var spot = pathOf(element);
        if (spot) state.fields.push([spot, String(element.value).slice(0, 2000)]);
      }
    }
    if (document.activeElement && document.activeElement !== document.body) state.focus = pathOf(document.activeElement);
    try { sessionStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch (error) { notoriousReport(error); }
  };
  var restoreState = function () {
    var state = null;
    try {
      state = JSON.parse(sessionStorage.getItem(STATE_KEY) || "null");
      sessionStorage.removeItem(STATE_KEY);
    } catch (error) { notoriousReport(error); return; }
    if (!state || typeof state !== "object" || Date.now() - state.at > 60000) return;
    var tries = 0;
    var apply = function () {
      tries++;
      var pending = false;
      (state.scrolls || []).forEach(function (entry) {
        var element = elementAt(String(entry[0]));
        if (element) { element.scrollTop = entry[1]; element.scrollLeft = entry[2]; } else pending = true;
      });
      (state.fields || []).forEach(function (entry) {
        var element = elementAt(String(entry[0]));
        if (element && !element.value) element.value = String(entry[1]); else if (!element) pending = true;
      });
      var focused = state.focus ? elementAt(String(state.focus)) : null;
      if (focused && typeof focused.focus === "function") focused.focus();
      if (pending && tries < 25) setTimeout(apply, 200);
    };
    setTimeout(apply, 200);
  };
  var hotChain = Promise.resolve();
  var hotPending = 0;
  var hotRefusal = null;
  var hotApplied = false;
  var sayHot = function (state, message) {
    try { window.dispatchEvent(new CustomEvent("${HOT_NOTE_EVENT}", { detail: { state: state, message: message } })); } catch (error) { notoriousReport(error); }
  };
  var reload = function () {
    // Keeping the view is a courtesy: whatever it throws, the reload still happens.
    try { saveState(); } catch (error) { notoriousReport(error); }
    // The reason a patch was not swapped in is said once the page is back, in the overlay.
    if (hotRefusal) {
      try { sessionStorage.setItem("${HOT_NOTE_KEY}", "This change could not be applied in place, so the page reloaded: " + hotRefusal + "."); } catch (error) { notoriousReport(error); }
    }
    location.reload();
  };
  var nameOf = function (file) { return String(file).split("/").pop(); };
  var applyHot = function (event) {
    if (!event.patch || !event.file) {
      hotRefusal = event.message || "the change could not be patched";
      return;
    }
    hotPending++;
    hotChain = hotChain.then(function () {
      var runtime = window.notoriousHot;
      if (hotRefusal) return;
      if (!runtime || typeof runtime.applyPatch !== "function") { hotRefusal = "this page was built without hot apply"; return; }
      return runtime.applyPatch(event.file, event.patch).then(function (outcome) {
        if (outcome.state === "applied") { hotApplied = true; sayHot("applied", "Updated " + nameOf(event.file) + " in place."); }
        else {
          hotRefusal = outcome.reason;
          // A boundary that caught the new code's failure stays failed, so the page reloads now
          // onto what the server serves rather than waiting for the build.
          if (outcome.damaged) reload();
        }
      });
    }).catch(function (error) {
      notoriousReport(error);
      hotRefusal = "the swap could not run";
    }).then(function () { hotPending--; });
  };
  // A build the patches already hold needs no reload; anything else reloads, with its reason.
  var settle = function (event) {
    var decide = function () {
      if (event.covered && hotApplied && !hotRefusal) { hotApplied = false; if (event.build) build = event.build; return; }
      if (event.build && event.build !== build) return reload();
      // Nothing reloads, so this build's window is over: a refusal in it does not outlast it.
      hotRefusal = null;
      hotApplied = false;
    };
    // With no patch still being swapped in, the build is judged at once, as it always was.
    if (hotPending > 0) hotChain.then(decide); else decide();
  };
  var swapStyles = function (css) {
    var sheet = document.head.querySelector("style");
    if (!sheet || sheet.textContent === css) return;
    // The overlay reads the old look on the first event and the new look on the second, so the
    // element it follows can move from one to the other (Live morph).
    window.dispatchEvent(new Event("${STYLE_SWAP_BEFORE_EVENT}"));
    sheet.textContent = css;
    window.dispatchEvent(new Event("${STYLE_SWAP_AFTER_EVENT}"));
  };
  var handle = function (event) {
    if (event.kind === "hello") {
      if (build !== null && event.build && event.build !== build) return reload();
      if (build === null) build = event.build || null;
      if (event.message) showPanel(event.message); else { dismissed = null; hidePanel(); }
    } else if (event.kind === "hot") {
      applyHot(event);
    } else if (event.kind === "reload") {
      settle(event);
    } else if (event.kind === "css") {
      if (typeof event.css === "string") swapStyles(event.css);
      dismissed = null;
      hidePanel();
    } else if (event.kind === "error") {
      showPanel(event.message || "The build failed.");
    } else if (event.kind === "clear") {
      dismissed = null;
      hidePanel();
    }
  };
  var onMessage = function (message) {
    var event = null;
    try { event = JSON.parse(message.data); } catch (error) { notoriousReport(error); return; }
    if (event && typeof event === "object" && typeof event.kind === "string") handle(event);
  };
  notoriousTab.then(function (tab) {
    var source = new EventSource("/dev/events?tab=" + encodeURIComponent(tab));
    source.onmessage = onMessage;
  });
})();`;
