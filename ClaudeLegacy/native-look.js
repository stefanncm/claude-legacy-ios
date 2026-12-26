// Native look: restyles claude.ai's mobile web UI to resemble the Claude iOS
// app (floating glass composer pill, transparent header with round glass
// buttons) and lets the native tab bar switch pages without a reload.
//
// claude.ai's class names change with every deploy, so elements are found by
// what they are (the text editor, the sidebar button near the top) and marked
// with data-cl-* attributes; the stylesheet below only targets those marks.
// Plain ES2017: this must parse on the oldest WebKit the app supports.
(function () {
  "use strict";

  var CSS = [
    // Composer: the rounded box around the message editor.
    "[data-cl-composer]{border-radius:28px!important;",
    "background:rgba(44,44,42,.82)!important;",
    "-webkit-backdrop-filter:saturate(180%) blur(22px)!important;backdrop-filter:saturate(180%) blur(22px)!important;",
    "border:1px solid rgba(255,255,255,.08)!important;",
    "box-shadow:0 10px 30px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.06)!important}",
    "[data-cl-composer] [data-cl-round]{border-radius:999px!important}",
    // Header: no bar, just floating round buttons.
    "[data-cl-header]{background:transparent!important;border-bottom-color:transparent!important;box-shadow:none!important}",
    "[data-cl-header]::before,[data-cl-header]::after{display:none!important}",
    "[data-cl-header] [data-cl-round]{min-width:44px!important;height:44px!important;border-radius:22px!important;",
    "background:rgba(58,58,56,.62)!important;",
    "-webkit-backdrop-filter:saturate(180%) blur(18px)!important;backdrop-filter:saturate(180%) blur(18px)!important;",
    "border:1px solid rgba(255,255,255,.08)!important;",
    "box-shadow:0 4px 14px rgba(0,0,0,.25),inset 0 1px 0 rgba(255,255,255,.07)!important}",
    // Toast area: claude.ai hides it with the Popover API. Where WebKit lacks
    // it (iOS < 17) a polyfill shows it with a default black border instead.
    "[data-cl-toasts]{border:0!important;padding:0!important;background:transparent!important;",
    "box-shadow:none!important;outline:none!important;pointer-events:none!important}",
    "[data-cl-toasts]>*{pointer-events:auto}",
    // Light appearance.
    "@media (prefers-color-scheme: light){",
    "[data-cl-composer]{background:rgba(255,255,255,.86)!important;border-color:rgba(0,0,0,.07)!important;",
    "box-shadow:0 8px 24px rgba(0,0,0,.08),inset 0 1px 0 rgba(255,255,255,.9)!important}",
    "[data-cl-header] [data-cl-round]{background:rgba(255,255,255,.72)!important;border-color:rgba(0,0,0,.07)!important;",
    "box-shadow:0 4px 14px rgba(0,0,0,.08)!important}",
    "}",
  ].join("");

  function addStyle() {
    if (document.getElementById("cl-native-look")) return;
    var style = document.createElement("style");
    style.id = "cl-native-look";
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function px(v) { return parseFloat(v) || 0; }

  function hasBox(el) {
    var s = getComputedStyle(el);
    var bg = s.backgroundColor;
    var painted = bg && bg !== "transparent" && !/rgba\(.*,\s*0\)$/.test(bg);
    return px(s.borderTopLeftRadius) >= 12 &&
      (px(s.borderTopWidth) > 0 || s.boxShadow !== "none" || painted);
  }

  function isIconOnly(button) {
    return !(button.textContent || "").trim() && !!button.querySelector("svg,img");
  }

  function markRound(container) {
    var buttons = container.querySelectorAll("button:not([data-cl-round]):not([data-cl-text])");
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].setAttribute(isIconOnly(buttons[i]) ? "data-cl-round" : "data-cl-text", "");
    }
  }

  // The rounded box around the message editor (ProseMirror or a textarea).
  function findComposer() {
    var editor = document.querySelector('[contenteditable="true"].ProseMirror') ||
      document.querySelector('[contenteditable="true"]') ||
      document.querySelector("textarea");
    if (!editor) return null;
    var el = editor.parentElement;
    for (var depth = 0; el && el !== document.body && depth < 8; depth++, el = el.parentElement) {
      if (hasBox(el)) return el;
    }
    return null;
  }

  // The bar holding the sidebar/menu button at the top of the screen.
  function findHeader() {
    var buttons = document.querySelectorAll("button[aria-label]");
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      if (!/sidebar|menu/i.test(b.getAttribute("aria-label"))) continue;
      var r = b.getBoundingClientRect();
      if (r.width === 0 || r.top > 80) continue;
      var el = b.parentElement;
      for (var depth = 0; el && el !== document.body && depth < 6; depth++, el = el.parentElement) {
        var s = getComputedStyle(el);
        var er = el.getBoundingClientRect();
        if (el.tagName === "HEADER" ||
            ((s.position === "sticky" || s.position === "fixed") && er.top <= 1 && er.height < 120)) {
          return el;
        }
      }
    }
    return null;
  }

  var composer = null;
  var header = null;
  var lastComposerSearch = 0;
  var lastHeaderSearch = 0;
  var lastHref = "";

  // Searching for the composer or header reads styles and measures the page,
  // which is expensive on older iPhones, and the page changes constantly
  // while a reply streams in. So: retry a missing element at most every
  // 1.5 s (header: 3 s), and right away after a page change; once found, only
  // check that it is still attached.
  function refresh() {
    addStyle();
    var now = Date.now();
    if (location.href !== lastHref) {
      lastHref = location.href;
      lastComposerSearch = lastHeaderSearch = 0;
    }
    if (!composer || !composer.isConnected) {
      composer = null;
      if (now - lastComposerSearch > 1500) {
        lastComposerSearch = now;
        composer = findComposer();
        if (composer) composer.setAttribute("data-cl-composer", "");
      }
    }
    if (composer) markRound(composer); // buttons swap as you type (voice ⇄ send)

    if (!header || !header.isConnected) {
      header = null;
      if (now - lastHeaderSearch > 3000) {
        lastHeaderSearch = now;
        header = findHeader();
        if (header) { header.setAttribute("data-cl-header", ""); markRound(header); }
      }
    }

    var toasts = document.querySelector('[role="region"][aria-label="Notifications"]');
    if (toasts && toasts.parentElement && !toasts.parentElement.hasAttribute("data-cl-toasts")) {
      toasts.parentElement.setAttribute("data-cl-toasts", "");
    }
  }

  // At most one refresh per 400 ms, however busy the page is.
  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; refresh(); }, 400);
  }

  new MutationObserver(schedule).observe(document, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", schedule);
  window.addEventListener("popstate", schedule);

  // Tab bar navigation without reloading the app (a reload re-transpiles
  // everything and takes long). Prefer claude.ai's own link when it is in the
  // page (only while the sidebar is open); otherwise change the URL with
  // pushState and announce it with popstate, which client-side routers
  // (React Router, TanStack Router) answer by rendering the new page.
  window.__claudeLegacyNavigate = function (path) {
    var links = document.querySelectorAll("a[href]");
    for (var i = 0; i < links.length; i++) {
      var href = links[i].getAttribute("href");
      if (href === path || href === location.origin + path) {
        links[i].click();
        return "link";
      }
    }
    if (location.pathname === path) return "here";
    try {
      history.pushState(history.state, "", path);
      window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
      return "router";
    } catch (e) {
      location.assign(path);
      return "load";
    }
  };

  // TEMPORARY (design work): an outline of the visible layout — element
  // types, test ids, labels, classes and sizes, no message text — copied by a
  // three-finger tap so the restyle can match claude.ai's real structure.
  window.__claudeLegacyOutline = function () {
    var lines = [];
    var SKIP = { SCRIPT: 1, STYLE: 1, LINK: 1, META: 1, NOSCRIPT: 1, TEMPLATE: 1, PATH: 1, G: 1, DEFS: 1, USE: 1 };
    function describe(el) {
      var r = el.getBoundingClientRect();
      var s = getComputedStyle(el);
      var out = el.tagName.toLowerCase();
      var tid = el.getAttribute("data-testid");
      if (tid) out += "[testid=" + tid + "]";
      var aria = el.getAttribute("aria-label");
      if (aria) out += '[aria="' + aria.slice(0, 40) + '"]';
      var role = el.getAttribute("role");
      if (role) out += "[role=" + role + "]";
      if (el.isContentEditable && el.getAttribute("contenteditable")) out += "[editable]";
      var cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 6).join(".") : "";
      if (cls) out += "." + cls.slice(0, 120);
      if (s.position === "fixed" || s.position === "sticky") out += " {" + s.position + "}";
      if (el.tagName === "BUTTON" || /^H[1-3]$/.test(el.tagName)) {
        var t = (el.textContent || "").trim().slice(0, 24);
        if (t) out += ' "' + t + '"';
      }
      return out + " @" + Math.round(r.left) + "," + Math.round(r.top) + " " + Math.round(r.width) + "x" + Math.round(r.height);
    }
    function walk(el, depth) {
      if (lines.length > 2500 || depth > 40 || SKIP[el.tagName.toUpperCase()]) return;
      var s = getComputedStyle(el);
      if (s.display === "none") return;
      var r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0 && el.children.length === 0) return;
      var line = new Array(depth + 1).join(" ") + describe(el);
      if (s.visibility === "hidden") line += " (hidden)";
      if (parseFloat(s.opacity) === 0) line += " (opacity 0)";
      lines.push(line);
      if (el.tagName === "svg" || el.tagName === "SVG") return;
      var kids = el.children;
      for (var i = 0; i < kids.length; i++) {
        if (i === 12 && kids.length > 40) { // long lists (chat history): keep both ends
          lines.push(new Array(depth + 2).join(" ") + "… " + (kids.length - 18) + " more");
          i = kids.length - 6;
        }
        walk(kids[i], depth + 1);
      }
    }
    lines.push(location.pathname + " " + innerWidth + "x" + innerHeight + " dpr" + devicePixelRatio);
    if (document.body) walk(document.body, 0);
    return lines.join("\n");
  };
})();
