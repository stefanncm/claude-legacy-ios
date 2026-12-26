(function () {
  // The inline sign-in script probes lookbehind before the transpiler sees it.
  // Bypass only that constructor probe; actual patterns use removeLookbehind.
  var NativeRegExp = window.RegExp;
  window.RegExp = new Proxy(NativeRegExp, {
    construct: function (target, args, newTarget) {
      if (args[0] === "(?<=a)b") {
        args[0] = "b";
      }
      return Reflect.construct(target, args, newTarget);
    },
  });

  const BASE_URL =
    "https://assets-proxy.anthropic.com/claude-ai/v2/assets/v1";
//  const BASE_URL = window.location.href

  const status = (payload) => {
    try {
      window.webkit.messageHandlers.loadingStatus.postMessage(payload);
    } catch (e) {}
  };

  const shortName = (src) => {
    const path = String(src || "").split("?")[0];
    const parts = path.split("/");
    return parts[parts.length - 1] || path;
  };

  const reportError = (message, fatal) => {
    console.error("[legacy] " + message);
    status({ stage: "error", message: String(message), fatal: !!fatal });
  };

  status({ stage: "boot" });

  // Anything thrown while the page is still loading is worth showing: at that
  // point a failure means a blank screen, not a glitch in an already-running app.
  window.addEventListener("error", (event) => {
    if (event && event.message) {
      const where = event.filename
        ? " (" + shortName(event.filename) + ":" + event.lineno + ")"
        : "";
      reportError(event.message + where, false);
    }
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event && event.reason;
    if (reason) {
      reportError((reason && reason.message) || reason, false);
    }
  });

  if (!window.LegacyTranspiler || typeof window.LegacyTranspiler.init !== "function") {
    reportError(
      "legacy-transpiler.js did not load — check the Web Inspector console for a SyntaxError.",
      true
    );
    return;
  }

  // Report every module download so the loading screen can name the file it waits on.
  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = function (input) {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (url.indexOf(BASE_URL) === 0) {
        status({ stage: "download", file: shortName(url) });
      }
      return originalFetch.apply(this, arguments);
    };
  }

  // The page is considered loaded once module activity settles and something is painted.
  let readySent = false;
  let readyTimer = null;
  let readyAttempts = 0;

  const checkReady = () => {
    if (readySent) return;
    const painted =
      document.body && document.body.innerText.trim().length > 0;
    if (document.readyState === "complete" && painted) {
      readySent = true;
      status({ stage: "ready" });
      return;
    }
    // Claude paints well after the last module runs — around 15s in on a fast
    // device, considerably later on an old one. Poll briskly at first, then back
    // off, so the same number of (layout-forcing) innerText reads covers ~85s
    // instead of 30s and the native side is not left guessing.
    if (++readyAttempts > 100) return;
    readyTimer = setTimeout(checkReady, readyAttempts < 20 ? 300 : 1000);
  };

  const scheduleReadyCheck = () => {
    if (readySent) return;
    readyAttempts = 0;
    clearTimeout(readyTimer);
    readyTimer = setTimeout(checkReady, 800);
  };

  // Run a transpiled module in the page itself when claude.ai's CSP allows
  // eval: sending every module through the native bridge copies it twice and
  // queues it behind the app (about 27 ms per module on an iPhone SE, 11 s for
  // the ~420 modules of one page). Decided on the first module and remembered.
  // Every module body is wrapped in an async IIFE, so a synchronous throw from
  // eval means nothing ran yet (CSP refusal or a syntax error) and the native
  // path can safely take over and report it as before.
  let directEval = null; // null: not tried yet, true: allowed, false: refused
  const runDirect = (full, file) => {
    if (directEval === false) return false;
    try {
      (0, eval)(full);
    } catch (e) {
      if (directEval === null && e instanceof EvalError) {
        directEval = false; // CSP has no 'unsafe-eval'
        window.__claudeLegacyDirectEval = false;
      }
      return false;
    }
    if (directEval === null) {
      directEval = true;
      window.__claudeLegacyDirectEval = true;
    }
    // Tell the app, so its loading progress and checks still count modules.
    window.webkit.messageHandlers.patchScript.postMessage({ file, ran: true });
    return true;
  };

  try {
    window.LegacyTranspiler.init({
      BASE_URL,
      runScript: (code, src) => {
        const execute = () => {
          const full = code + "\n//# sourceURL=" + src.replace(/[\r\n\u2028\u2029]/g, "") + "\n";
          const file = shortName(src);
          if (!runDirect(full, file)) {
            window.webkit.messageHandlers.patchScript.postMessage({ code: full, file });
          }
          scheduleReadyCheck();
        };

        // The native bridge executes classic scripts immediately. Wait until
        // HTML parsing has finished so app modules can find their DOM targets.
        if (document.readyState === "loading") {
          const onReadyStateChange = () => {
            if (document.readyState === "loading") return;
            document.removeEventListener("readystatechange", onReadyStateChange);
            execute();
          };
          document.addEventListener("readystatechange", onReadyStateChange);
        } else {
          execute();
        }
      },
      target: {
        platform: 'iOS',
        version: iosVersion
      }
    });
  } catch (e) {
    reportError("LegacyTranspiler.init failed: " + (e && e.message ? e.message : e), true);
    return;
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        // Claude's entry is now also served as signin-*.js or shared-*.js.
        // Run app modules through the transpiler before WebKit parses them.
        if (node.tagName === "SCRIPT" && node.src &&
            node.src.startsWith(BASE_URL + "/") &&
            (node.type === "module" || /\/index-[^/]+\.js(?:[?#]|$)/.test(node.src))) {
          node.type = "javascript/blocked";
          const src = node.src;
          const fail = (e) => reportError(
            "Failed to transpile " + shortName(src) + ": " + (e && e.message ? e.message : e),
            true
          );
          try {
            console.info("[legacy] Intercepted module: " + shortName(src));
            Promise.resolve(window.LegacyTranspiler.loadCode(src)).catch(fail);
          } catch (e) {
            fail(e);
          }
        }
      }
    }
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
})();
