/*
 * The only script on the site. It wires the kit's static markup: the tabs, the FAQ rows and the
 * copy buttons, the rolling names, the approval card and the film. It plays the product videos only
 * while they are on screen, and never under reduced motion, on a phone, a tablet, a small screen or
 * a saved-data or slow connection, which get the posters. The kit draws the same parts as React
 * components in the app; here the markup is already on the page, so these few lines toggle its own
 * attributes. Everything but the tabs, the rows, the videos and the copy buttons works without it.
 */
(function () {
  "use strict";

  function selectTab(tabs, panels, index) {
    tabs.forEach(function (tab, position) {
      const active = position === index;
      tab.setAttribute("aria-selected", active ? "true" : "false");
      tab.setAttribute("tabindex", active ? "0" : "-1");
      tab.setAttribute("data-state", active ? "active" : "inactive");
    });
    panels.forEach(function (panel, position) {
      panel.hidden = position !== index;
    });
  }

  function wireTabs(root) {
    const tabs = Array.prototype.slice.call(root.querySelectorAll("[role=tab]"));
    const panels = Array.prototype.slice.call(root.querySelectorAll("[data-tab-panel]"));
    tabs.forEach(function (tab, index) {
      tab.addEventListener("click", function () {
        selectTab(tabs, panels, index);
      });
      tab.addEventListener("keydown", function (event) {
        const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (step === 0) return;
        const next = (index + step + tabs.length) % tabs.length;
        selectTab(tabs, panels, next);
        tabs[next].focus();
        event.preventDefault();
      });
    });
  }

  function wireSection(section) {
    const toggle = section.querySelector(".nui-section__toggle");
    const content = section.querySelector(".nui-section__content");
    if (!toggle || !content) return;
    toggle.addEventListener("click", function () {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      section.setAttribute("data-state", open ? "open" : "closed");
      content.hidden = !open;
    });
  }

  /* Copy: the button keeps its own label, says Copied for a moment, and tells a screen reader. */
  function wireCopy(field) {
    const button = field.querySelector("button");
    const text = field.querySelector(".nui-copy-field__text");
    const label = button ? button.querySelector(".nui-button__label") : null;
    const status = field.querySelector("[role=status]");
    if (!button || !text || !label) return;
    const resting = label.textContent;
    let timer = 0;
    function say(shown, spoken) {
      globalThis.clearTimeout(timer);
      label.textContent = shown;
      if (status) {
        // Clearing first makes a second press speak again.
        status.textContent = "";
        globalThis.setTimeout(function () {
          status.textContent = spoken;
        }, 60);
      }
      timer = globalThis.setTimeout(function () {
        label.textContent = resting;
        if (status) status.textContent = "";
      }, 2000);
    }
    function selectText() {
      const range = document.createRange();
      range.selectNodeContents(text);
      const selection = globalThis.getSelection();
      if (!selection) return;
      selection.removeAllRanges();
      selection.addRange(range);
    }
    button.addEventListener("click", function () {
      const copying = navigator.clipboard
        ? navigator.clipboard.writeText(text.textContent.trim())
        : Promise.reject(new DOMException("No clipboard", "NotSupportedError"));
      copying.then(function () {
        say("Copied", "Copied to the clipboard");
      }, function () {
        // The browser refused: select the text so the person can copy it with the keyboard.
        selectText();
        say(resting, "Could not copy. The text is selected, so press Control C or Command C.");
      });
    });
  }

  /* Videos: a clip loads its poster near the screen and plays only while it is in view. */
  const calm = globalThis.matchMedia("(prefers-reduced-motion: reduce)");
  // A visitor who asked to save data, a slow connection, a phone or tablet, or a small screen gets
  // the posters and nothing that plays: the clips are 1.3 MB each and are only decoration.
  const connection = navigator.connection;
  const slowLink = Boolean(
    connection && (connection.saveData || /^(slow-2g|2g|3g)$/.test(connection.effectiveType || "")),
  );
  const handheld = globalThis.matchMedia("(hover: none) and (pointer: coarse)").matches ||
    globalThis.matchMedia("(max-width: 40em)").matches;
  const frugal = calm.matches || globalThis.matchMedia("(prefers-reduced-data: reduce)").matches ||
    slowLink || handheld;

  function visible(clip) {
    return clip.getClientRects().length > 0;
  }

  function wireVideos() {
    const clips = Array.prototype.slice.call(document.querySelectorAll("video[data-clip]"));
    if (clips.length === 0) return;
    const watching = "IntersectionObserver" in globalThis;
    clips.forEach(function (clip) {
      const poster = clip.getAttribute("data-poster");
      if (!watching && poster) clip.setAttribute("poster", poster);
    });
    if (!watching) return;
    // A clip loads its poster when it is a screen away. The clips of a set of tabs load together
    // when the set is near, so a tab that is opened already has its picture.
    const near = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        const group = entry.target.matches("video")
          ? [entry.target]
          : Array.prototype.slice.call(entry.target.querySelectorAll("video[data-clip]"));
        group.forEach(function (clip) {
          const poster = clip.getAttribute("data-poster");
          if (poster) clip.setAttribute("poster", poster);
        });
        near.unobserve(entry.target);
      });
    }, { rootMargin: "100% 0px" });
    clips.forEach(function (clip) {
      near.observe(clip.closest("[data-tabs]") || clip);
    });
    // Reduced motion or saved data: the poster stays, and nothing plays.
    if (frugal) return;
    const onScreen = new Set();
    const playing = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) onScreen.add(entry.target);
        else {
          onScreen.delete(entry.target);
          // A clip that plays once starts over the next time it is scrolled to.
          if (entry.target.ended) entry.target.currentTime = 0;
        }
      });
      schedule();
    }, { threshold: 0.35 });
    // At most this many clips play at once, the ones nearest the middle of the screen, so a
    // scroll never asks the browser to decode a wall of video.
    const most = 1;
    // Starting a video takes the browser a moment of work, which would show as a dropped frame
    // in the middle of a scroll, so a change waits until the scrolling has paused.
    let timer = 0;
    function schedule() {
      globalThis.clearTimeout(timer);
      timer = globalThis.setTimeout(update, 200);
    }
    function update() {
      const middle = globalThis.innerHeight / 2;
      const wanted = clips.filter(function (clip) {
        return onScreen.has(clip) && !document.hidden && visible(clip);
      }).sort(function (first, second) {
        const gap = function (clip) {
          const box = clip.getBoundingClientRect();
          return Math.abs(box.top + box.height / 2 - middle);
        };
        return gap(first) - gap(second);
      }).slice(0, most);
      clips.forEach(function (clip) {
        const play = wanted.indexOf(clip) !== -1;
        if (play && clip.paused && !(clip.ended && clip.hasAttribute("data-once"))) {
          clip.play().catch(function () {
            // The browser refused to start it; the poster stays.
          });
        } else if (!play && !clip.paused) {
          clip.pause();
        }
      });
    }
    clips.forEach(function (clip) {
      playing.observe(clip);
      // A browser that cannot decode the WebM falls back to the MP4 beside it, once.
      clip.addEventListener("error", function () {
        const webm = clip.querySelector("source[type='video/webm']");
        if (!webm) return;
        webm.remove();
        clip.load();
        schedule();
      });
    });
    document.addEventListener("visibilitychange", schedule);
    // A tab swap shows or hides a clip without moving it, so check them after each click.
    document.addEventListener("click", function () {
      schedule();
    });
  }

  /* Download: the visitor's platform is shown first, and a button shows another. */
  function touchDevice() {
    const data = navigator.userAgentData;
    const text = (navigator.userAgent || "").toLowerCase();
    if (data && data.mobile === true) return true;
    if (/android|iphone|ipad|ipod|mobile/.test(text)) return true;
    // An iPad that asks for desktop sites says it is a Mac, but a Mac has no touch screen.
    return text.indexOf("macintosh") !== -1 && navigator.maxTouchPoints > 1;
  }

  // "none" shows the note that this is a desktop app, with the three desktop systems to choose from.
  function platformOf() {
    const data = navigator.userAgentData;
    const text = ((data && data.platform) || navigator.userAgent || "").toLowerCase();
    if (touchDevice() || text.indexOf("cros") !== -1 || text.indexOf("chrome os") !== -1) {
      return "none";
    }
    if (text.indexOf("mac") !== -1) return "macos";
    if (text.indexOf("linux") !== -1 || text.indexOf("x11") !== -1) return "linux";
    return "windows";
  }

  // The platform that was just chosen has appeared where the link was, so focus follows it.
  function focusAppeared(root, platform) {
    const heading = root.querySelector("[data-primary='" + platform + "'] h2");
    if (!heading) return;
    heading.setAttribute("tabindex", "-1");
    heading.focus();
  }

  function wireGet(root) {
    root.setAttribute("data-platform", platformOf());
    if (typeof navigator.share === "function") root.setAttribute("data-can-share", "true");
    root.querySelectorAll("[data-choose]").forEach(function (button) {
      button.addEventListener("click", function (event) {
        event.preventDefault();
        const platform = button.getAttribute("data-choose");
        root.setAttribute("data-platform", platform);
        focusAppeared(root, platform);
      });
    });
    root.querySelectorAll("[data-share]").forEach(function (button) {
      button.addEventListener("click", function () {
        navigator.share({ title: document.title, url: globalThis.location.href }).catch(
          function () {
            // The person closed the share sheet, or the browser refused; the link can still be copied.
          },
        );
      });
    });
  }

  /* Ask any agent: the names roll past once, the first time the line is on screen, and stop. */
  function wireRoll(view) {
    const names = view.firstElementChild;
    const rows = Array.prototype.slice.call(names.children);
    const last = rows.length - 1;
    const setAt = function (index) {
      names.style.transform = "translateY(" + -index * (100 / rows.length) + "%)";
      view.style.width = rows[index].getBoundingClientRect().width + "px";
    };
    setAt(last);
    if (calm.matches || !("IntersectionObserver" in globalThis)) return;
    setAt(0);
    const watch = new IntersectionObserver(function (entries) {
      if (
        !entries.some(function (entry) {
          return entry.isIntersecting;
        })
      ) return;
      watch.disconnect();
      let index = 0;
      const turn = function () {
        index += 1;
        const end = index === last;
        // The last name lands with a small overshoot; the ones before it only pass.
        const timing = end
          ? "var(--duration-roll) linear(0, 0.44, 0.86, 1.05, 1.08, 1.05, 1.01, 0.99, 1)"
          : "var(--duration-slow) var(--ease-standard)";
        names.style.transition = "transform " + timing;
        view.style.transition = "width " + timing;
        setAt(index);
        if (!end) globalThis.setTimeout(turn, 520);
      };
      globalThis.setTimeout(turn, 700);
    }, { threshold: 1 });
    watch.observe(view);
    globalThis.addEventListener("resize", function () {
      view.style.transition = "none";
      setAt(last);
    });
  }

  /* The approval card: a press folds it to what was decided, and it can be asked again. */
  function wireVerdict(root) {
    const tag = root.querySelector("[data-verdict-tag]");
    const again = root.querySelector("[data-verdict-again]");
    root.querySelectorAll("[data-verdict-choice]").forEach(function (button) {
      button.addEventListener("click", function () {
        root.setAttribute("data-state", "done");
        tag.textContent = button.getAttribute("data-verdict-choice");
        again.hidden = false;
        again.focus({ preventScroll: true });
      });
    });
    again.addEventListener("click", function () {
      root.setAttribute("data-state", "waiting");
      tag.textContent = "Waiting for you";
      again.hidden = true;
      root.querySelector(".verdict__button--yes").focus({ preventScroll: true });
    });
  }

  /* The film waits to be asked. Once it plays it has the browser's own controls. */
  function wireFilm(root) {
    const video = root.querySelector("video");
    const play = root.querySelector("button");
    if (!video || !play) return;
    play.addEventListener("click", function () {
      play.hidden = true;
      video.controls = true;
      video.focus();
      video.play().catch(function () {
        // The browser refused to start it; its own controls are there to press.
      });
    });
    video.addEventListener("ended", function () {
      video.controls = false;
      video.load();
      play.hidden = false;
    });
  }

  wireVideos();
  document.querySelectorAll("[data-roll]").forEach(wireRoll);
  document.querySelectorAll("[data-verdict]").forEach(wireVerdict);
  document.querySelectorAll("[data-film]").forEach(wireFilm);
  document.querySelectorAll("[data-get]").forEach(wireGet);
  document.querySelectorAll("[data-tabs]").forEach(wireTabs);
  document.querySelectorAll(".nui-section").forEach(wireSection);
  // Escape closes the phone menu and gives focus back to its button.
  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape") return;
    const toggle = document.querySelector(".site-menu .nui-section__toggle[aria-expanded='true']");
    if (!toggle) return;
    toggle.click();
    toggle.focus();
  });
  document.querySelectorAll(".nui-copy-field").forEach(wireCopy);
})();
