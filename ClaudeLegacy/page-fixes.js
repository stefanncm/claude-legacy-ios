// Page fixes: small, invisible repairs to claude.ai inside the app. Nothing
// here changes how claude.ai looks.
//
// - Hides the empty, black-bordered notification box on iOS < 17.
// - Drops the transpiler's per-module console logging.
// - Lets pull to refresh re-fetch data without restarting claude.ai.
//
// Plain ES2017: this must parse on the oldest WebKit the app supports.
(function () {
  "use strict";

  // ---- notification box ------------------------------------------------------
  // claude.ai hides its toast area with the Popover API. Where WebKit lacks it
  // (iOS < 17) a polyfill shows the empty area with a default black border.
  var CSS = "[data-cl-toasts]{border:0!important;padding:0!important;background:transparent!important;" +
    "box-shadow:none!important;outline:none!important;pointer-events:none!important}" +
    "[data-cl-toasts]>*{pointer-events:auto}";

  function fixToasts() {
    if (!document.getElementById("cl-page-fixes")) {
      var style = document.createElement("style");
      style.id = "cl-page-fixes";
      style.textContent = CSS;
      (document.head || document.documentElement).appendChild(style);
    }
    var toasts = document.querySelector('[role="region"][aria-label="Notifications"]');
    var box = toasts && toasts.parentElement;
    if (box && !box.hasAttribute("data-cl-toasts")) box.setAttribute("data-cl-toasts", "");
  }

  // Selector lookups only, at most once per 400 ms however busy the page is.
  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; fixToasts(); }, 400);
  }
  new MutationObserver(schedule).observe(document, { childList: true, subtree: true });

  // ---- quieter module loading ------------------------------------------------
  // The transpiler logs every import and every module's exports: thousands of
  // console calls per page, each kept by WebKit. Only useful when debugging
  // the transpiler. Everything else claude.ai logs passes through untouched.
  var nativeLog = console.log, nativeWarn = console.warn;
  console.log = function (first) {
    if (first === "[importModule]" || first === "[cache hit]" ||
        (typeof first === "string" && first.indexOf("[exportModule]") === 0)) {
      return;
    }
    return nativeLog.apply(console, arguments);
  };
  console.warn = function (first) {
    if (first === "[cache miss]") return;
    return nativeWarn.apply(console, arguments);
  };

  // ---- pull to refresh -------------------------------------------------------
  // Re-fetch without restarting claude.ai: it reloads its data when the window
  // regains focus or comes back online (React Query's focus and online
  // managers), and re-renders the current route on popstate.
  window.__claudeLegacySoftRefresh = function () {
    try {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
      return true;
    } catch (e) {
      return false;
    }
  };
})();
