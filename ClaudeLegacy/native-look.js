// Native look: restyles claude.ai's mobile web UI to resemble the Claude iOS
// app — floating glass buttons, a one-row glass composer pill, and the app's
// sidebar (serif title, Pinned/Recents, settings · Search · compose footer) —
// and lets the native tab bar switch pages without a reload.
//
// Elements are found through claude.ai's stable hooks (data-testid, ARIA
// labels, .sb-row) — never its hashed class names, which change every deploy —
// and marked with data-cl-* attributes; the stylesheet only targets marks.
// Plain ES2017: this must parse on the oldest WebKit the app supports.
(function () {
  "use strict";

  // ---- icons (drawn as masks, so they take the text colour) -----------------
  function svg(body) {
    return 'url("data:image/svg+xml,' + encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' " +
      "stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'>" + body + "</svg>") + '")';
  }
  function gearPath() {
    var d = "", teeth = 8;
    for (var i = 0; i < teeth * 2; i++) {
      var a0 = (i / (teeth * 2)) * Math.PI * 2, a1 = ((i + 1) / (teeth * 2)) * Math.PI * 2;
      var r = i % 2 ? 7.2 : 9.3;
      d += (i ? "L" : "M") + (12 + r * Math.cos(a0)).toFixed(2) + " " + (12 + r * Math.sin(a0)).toFixed(2) +
        "L" + (12 + r * Math.cos(a1)).toFixed(2) + " " + (12 + r * Math.sin(a1)).toFixed(2);
    }
    return d + "Z";
  }
  var ICON = {
    menu: svg("<path d='M5 9h14M5 15h14'/>"),
    gear: svg("<path d='" + gearPath() + "'/><circle cx='12' cy='12' r='3'/>"),
    search: svg("<circle cx='10.5' cy='10.5' r='6'/><path d='M15 15l5 5'/>"),
    compose: svg("<path d='M12 4H7a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-5'/>" +
      "<path d='M17.5 3.5a2.1 2.1 0 0 1 3 3L13 14l-4 1 1-4z'/>"),
  };

  function mask(sel, icon, size, margin) {
    return sel + "{content:'';display:block;width:" + size + "px;height:" + size + "px;margin:" + (margin || "auto") + ";" +
      "flex:none;background:currentColor;-webkit-mask:" + icon + " center/contain no-repeat;mask:" + icon + " center/contain no-repeat}";
  }

  var GLASS = "background:var(--cl-glass)!important;" +
    "-webkit-backdrop-filter:saturate(180%) blur(18px)!important;backdrop-filter:saturate(180%) blur(18px)!important;" +
    "border:1px solid var(--cl-line)!important;box-shadow:0 4px 14px var(--cl-shadow),inset 0 1px 0 var(--cl-shine)!important;";

  var CSS = [
    ":root{--cl-glass:rgba(58,58,56,.62);--cl-pill:rgba(44,44,42,.86);--cl-line:rgba(255,255,255,.08);",
    "--cl-shadow:rgba(0,0,0,.28);--cl-shine:rgba(255,255,255,.07);--cl-dim:#9a9a96;--cl-serif:Georgia,serif}",
    "@media (prefers-color-scheme: light){:root{--cl-glass:rgba(255,255,255,.78);--cl-pill:rgba(255,255,255,.92);",
    "--cl-line:rgba(0,0,0,.07);--cl-shadow:rgba(0,0,0,.08);--cl-shine:rgba(255,255,255,.9);--cl-dim:#76756f}}",

    // Round glass buttons (top bar, sidebar footer).
    "[data-cl-circle]{width:44px!important;min-width:44px!important;height:44px!important;padding:0!important;",
    "border-radius:22px!important;display:flex!important;align-items:center;justify-content:center;" + GLASS + "}",
    // Menu button: the app's two-line icon instead of the sidebar glyph.
    "[data-cl-menu]>*{display:none!important}",
    mask("[data-cl-menu]::before", ICON.menu, 22),
    // Page header: no bar behind the floating buttons.
    "[data-cl-header]{background:transparent!important;border-bottom-color:transparent!important;box-shadow:none!important}",

    // Composer: one-row glass pill — [+] [text……] [mic][send]. While typing,
    // the text gets its own row and the model/project row appears below.
    "[data-cl-box]{border-radius:26px!important;background:var(--cl-pill)!important;",
    "-webkit-backdrop-filter:saturate(180%) blur(22px)!important;backdrop-filter:saturate(180%) blur(22px)!important;",
    "border:1px solid var(--cl-line)!important;box-shadow:0 10px 30px var(--cl-shadow),inset 0 1px 0 var(--cl-shine)!important;",
    "padding-top:2px!important;padding-bottom:2px!important}",
    "[data-cl-row]{display:flex!important;flex-wrap:wrap!important;align-items:center!important;column-gap:2px!important;",
    "min-height:0!important;height:auto!important;grid-template:none!important}",
    "[data-cl-buttons]{display:contents!important}",
    "[data-cl-left]{order:0;position:static!important}",
    "[data-cl-editor]{order:1;flex:1 1 0%!important;min-width:0!important;min-height:0!important;height:auto!important;",
    "position:static!important;padding-top:0!important;padding-bottom:0!important}",
    "[data-cl-right]{order:2;margin-left:auto!important;position:static!important}",
    "form[data-cl-expanded] [data-cl-editor]{order:-1;flex-basis:100%!important;padding-top:6px!important}",
    "form:not([data-cl-expanded]) [data-cl-options]{display:none!important}",

    // Sidebar, like the app's: serif "Claude" title; no mode switch and no
    // rows the tab bar already covers; footer = settings · Search · compose.
    "[data-cl-hide]{display:none!important}",
    "[data-cl-logo]{width:auto!important;height:auto!important;display:flex!important;align-items:center;",
    "font-size:0!important;background-image:none!important;-webkit-mask-image:none!important;mask-image:none!important}",
    "[data-cl-logo]>*,[data-cl-logo]::before{display:none!important}",
    "[data-cl-logo]::after{content:'Claude';font-family:var(--cl-serif);font-size:27px;line-height:1;",
    "letter-spacing:-.01em;color:currentColor}",
    "[data-cl-footer]{display:flex!important;align-items:center!important;gap:10px!important;",
    "padding:8px 14px 10px!important;border-top:0!important;background:transparent!important}",
    "[data-cl-gear]>*{display:none!important}",
    mask("[data-cl-gear]::before", ICON.gear, 22),
    "[data-cl-search-pill]{flex:1 1 0%!important;min-width:0!important;width:auto!important;max-width:none!important;",
    "display:flex;align-items:center;gap:8px;height:44px;padding:0 16px;",
    "border-radius:22px;font:inherit;font-size:17px;color:var(--cl-dim);text-align:left;cursor:pointer;" + GLASS + "}",
    mask("[data-cl-search-pill]::before", ICON.search, 20, "0"),
    "[data-cl-compose]{color:inherit;cursor:pointer}",
    mask("[data-cl-compose]::before", ICON.compose, 21),

    // Toast area: claude.ai hides it with the Popover API. Where WebKit lacks
    // it (iOS < 17) a polyfill shows it with a default black border instead.
    "[data-cl-toasts]{border:0!important;padding:0!important;background:transparent!important;",
    "box-shadow:none!important;outline:none!important;pointer-events:none!important}",
    "[data-cl-toasts]>*{pointer-events:auto}",
  ].join("");

  function addStyle() {
    if (document.getElementById("cl-native-look")) return;
    var style = document.createElement("style");
    style.id = "cl-native-look";
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function mark(el, attr) {
    if (el && !el.hasAttribute(attr)) el.setAttribute(attr, "");
  }

  function isIconOnly(button) {
    return !(button.textContent || "").trim() && !!button.querySelector("svg,img,span");
  }

  // Child of `ancestor` that contains `node`.
  function childContaining(ancestor, node) {
    while (node && node.parentElement !== ancestor) node = node.parentElement;
    return node;
  }

  function commonAncestor(a, b) {
    for (var el = a; el; el = el.parentElement) if (el.contains(b)) return el;
    return null;
  }

  // ---- top bar ---------------------------------------------------------------
  function styleTopBar() {
    var trigger = document.querySelector('[data-testid="sidebar-compact-trigger"]');
    if (trigger) { mark(trigger, "data-cl-circle"); mark(trigger, "data-cl-menu"); }

    var headers = document.querySelectorAll('main header[role="toolbar"]');
    for (var i = 0; i < headers.length; i++) {
      mark(headers[i], "data-cl-header");
      var controls = headers[i].querySelectorAll("button,a[role=button]");
      for (var j = 0; j < controls.length; j++) {
        if (isIconOnly(controls[j])) mark(controls[j], "data-cl-circle");
      }
    }
  }

  // ---- composer --------------------------------------------------------------
  function styleComposer() {
    var editor = document.querySelector('[data-testid="chat-input"]');
    var attach = document.querySelector('[data-testid="chat-input-attach"]');
    if (!editor || !attach) return;
    var fieldset = editor.closest("fieldset");
    if (!fieldset) return;

    var box = childContaining(fieldset, editor);
    var row = commonAncestor(editor, attach);
    if (!box || !row || !box.contains(row)) return;
    var editorPart = childContaining(row, editor);
    var buttons = childContaining(row, attach);
    if (!editorPart || !buttons || editorPart === buttons) return;
    var left = childContaining(buttons, attach);

    mark(box, "data-cl-box");
    mark(row, "data-cl-row");
    mark(editorPart, "data-cl-editor");
    mark(buttons, "data-cl-buttons");
    mark(left, "data-cl-left");
    for (var i = 0; i < buttons.children.length; i++) {
      if (buttons.children[i] !== left) mark(buttons.children[i], "data-cl-right");
    }

    var model = document.querySelector('[data-testid="model-selector-dropdown"]');
    if (model && fieldset.contains(model)) {
      var options = childContaining(fieldset, model);
      if (options && options !== box) mark(options, "data-cl-options");
    }
  }

  // Expanded (text on its own row, options shown) while typing or while there
  // is text. Collapsing is delayed: tapping Send first blurs the editor, and
  // if the pill reflowed at that instant the button would move out from under
  // the finger and the tap would miss — a second tap would be needed.
  var collapseTimer = null;
  function composerForm(node) {
    var form = node && node.closest ? node.closest("form") : null;
    return form && form.querySelector("[data-cl-box]") ? form : null;
  }
  function editorEmpty(form) {
    var editor = form.querySelector('[data-testid="chat-input"]');
    return !editor || !(editor.textContent || "").trim();
  }
  function maybeCollapse(form) {
    if (!form.hasAttribute("data-cl-expanded")) return;
    var editor = form.querySelector('[data-testid="chat-input"]');
    var typing = editor && editor.contains(document.activeElement);
    if (typing || !editorEmpty(form)) return;
    form.removeAttribute("data-cl-expanded");
  }
  document.addEventListener("focusin", function (e) {
    var form = composerForm(e.target);
    if (!form) return;
    clearTimeout(collapseTimer);
    collapseTimer = null;
    form.setAttribute("data-cl-expanded", "");
  }, true);
  document.addEventListener("focusout", function (e) {
    var form = composerForm(e.target);
    if (!form) return;
    clearTimeout(collapseTimer);
    collapseTimer = null;
    collapseTimer = setTimeout(function () { collapseTimer = null; maybeCollapse(form); }, 700);
  }, true);

  // ---- sidebar ---------------------------------------------------------------
  // Visible text of a row, without keyboard hints and screen-reader text.
  function labelOf(row) {
    var walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    var text = "";
    for (var n = walker.nextNode(); n; n = walker.nextNode()) {
      var p = n.parentElement;
      if (p && p.closest("kbd,.sr-only,button:not(.sb-row)")) continue;
      text += n.nodeValue;
    }
    return text.replace(/\s+/g, " ").trim();
  }

  function styleSidebar() {
    var sidebar = document.querySelector('[data-testid="sidebar"]');
    if (!sidebar) return null;

    var header = sidebar.querySelector("header");
    if (header) {
      mark(header.querySelector("a:not([role])"), "data-cl-logo");
      mark(header.querySelector('[role="radiogroup"]'), "data-cl-hide");
      mark(header.querySelector('button[aria-label="Close sidebar"]'), "data-cl-circle");
    }

    // The top rows (not chats in Pinned/Recents), matched by their label:
    // link addresses vary, and the labels carry keyboard hints (kbd).
    var rows = sidebar.querySelectorAll("nav > .sb-row");
    for (var i = 0; i < rows.length; i++) {
      var label = labelOf(rows[i]);
      if (label === "Search") mark(rows[i], "data-cl-search-row");
      if (label === "Search" || label === "New" || label === "Projects" || label === "Artifacts") {
        mark(rows[i], "data-cl-hide");
      }
    }

    var footer = sidebar.querySelector("footer");
    if (footer) {
      mark(footer, "data-cl-footer");
      var user = footer.querySelector('[data-testid="user-menu-button"]');
      if (user) {
        mark(user, "data-cl-circle");
        mark(user, "data-cl-gear");
        if (user.getAttribute("aria-label") !== "Settings and account") user.setAttribute("aria-label", "Settings and account");
      }
      mark(footer.querySelector('a[aria-label="Get apps and extensions"]'), "data-cl-hide");

      if (!footer.querySelector("[data-cl-search-pill]")) {
        var pill = document.createElement("button");
        pill.type = "button";
        pill.setAttribute("data-cl-search-pill", "");
        pill.appendChild(document.createTextNode("Search"));
        pill.addEventListener("click", function () {
          var row = document.querySelector('[data-testid="sidebar"] [data-cl-search-row]');
          if (row) row.click();
        });
        var compose = document.createElement("button");
        compose.type = "button";
        compose.setAttribute("data-cl-compose", "");
        compose.setAttribute("data-cl-circle", "");
        compose.setAttribute("aria-label", "New chat");
        compose.addEventListener("click", function () {
          var rows = document.querySelectorAll('[data-testid="sidebar"] nav > .sb-row');
          for (var i = 0; i < rows.length; i++) {
            if (labelOf(rows[i]) === "New") { (rows[i].matches("a") ? rows[i] : rows[i].querySelector("a") || rows[i]).click(); return; }
          }
          if (window.__claudeLegacyNavigate) window.__claudeLegacyNavigate("/new");
        });
        footer.appendChild(pill);
        footer.appendChild(compose);
      }
    }
    return sidebar;
  }

  // The sidebar title uses the same serif as claude.ai's greeting.
  var serifCopied = false;
  function copySerif() {
    if (serifCopied) return;
    var greeting = document.querySelector('[data-testid="greeting"] [class*="font-voice"]');
    if (!greeting) return;
    document.documentElement.style.setProperty("--cl-serif", getComputedStyle(greeting).fontFamily);
    serifCopied = true;
  }

  // ---- tell the app when the sidebar opens (it hides the tab bar) ------------
  var sidebarEl = null;
  var sidebarOpen = false;
  function checkSidebar() {
    var open = false;
    if (sidebarEl && sidebarEl.isConnected) {
      var r = sidebarEl.getBoundingClientRect();
      open = r.width > 0 && r.left > -20 && getComputedStyle(sidebarEl).visibility !== "hidden";
    }
    if (open !== sidebarOpen) {
      sidebarOpen = open;
      var h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nativeLook;
      if (h) h.postMessage({ sidebarOpen: open });
    }
  }
  setInterval(checkSidebar, 300);
  // A new page starts with the sidebar closed; say so, in case the previous
  // page reloaded (crash recovery, claude.ai's Reload button) while it was open.
  (function () {
    var h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nativeLook;
    if (h) h.postMessage({ sidebarOpen: false });
  })();

  // ---- refresh -----------------------------------------------------------------
  // Only attribute checks and selector lookups here — no layout reads — so it
  // stays cheap while a reply streams in. At most one refresh per 400 ms.
  function refresh() {
    addStyle();
    styleTopBar();
    styleComposer();
    // After a send the editor empties without a focus change; fold up then.
    var expanded = document.querySelector("form[data-cl-expanded]");
    if (expanded && !collapseTimer) maybeCollapse(expanded);
    sidebarEl = styleSidebar();
    copySerif();
    var toasts = document.querySelector('[role="region"][aria-label="Notifications"]');
    if (toasts && toasts.parentElement) mark(toasts.parentElement, "data-cl-toasts");
  }

  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; refresh(); }, 400);
  }
  new MutationObserver(schedule).observe(document, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", schedule);
  window.addEventListener("popstate", schedule);

  // Pull to refresh without restarting claude.ai: the app re-fetches its data
  // when the window regains focus or comes back online (React Query's focus
  // and online managers), and re-renders the current route on popstate.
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

  // Tab bar navigation without reloading the app (a reload re-transpiles
  // everything and takes long). Prefer claude.ai's own link when it is in the
  // page; otherwise change the URL with pushState and announce it with
  // popstate, which client-side routers answer by rendering the new page.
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

  // ---- module loading: quieter, and measured --------------------------------
  // The transpiler logs every import and every module's exports to the
  // console — thousands of calls per page, each kept by WebKit's console. Only
  // useful when debugging the transpiler, so they are dropped here (counted
  // instead). Everything else claude.ai logs passes through untouched.
  var perf = { navAt: Date.now(), path: location.pathname, seen: Object.create(null),
               newModules: 0, hits: 0, misses: 0, lastModuleAt: 0, silenced: 0 };
  function resetPerf() {
    perf.navAt = Date.now(); perf.path = location.pathname;
    perf.newModules = perf.hits = perf.misses = 0; perf.lastModuleAt = 0;
  }
  var nativeLog = console.log, nativeWarn = console.warn;
  console.log = function (first, src) {
    if (first === "[importModule]") {
      perf.silenced++;
      if (src && !perf.seen[src]) { perf.seen[src] = 1; perf.newModules++; perf.lastModuleAt = Date.now(); }
      return;
    }
    if (first === "[cache hit]") { perf.hits++; perf.silenced++; return; }
    if (typeof first === "string" && first.indexOf("[exportModule]") === 0) { perf.silenced++; return; }
    return nativeLog.apply(console, arguments);
  };
  console.warn = function (first) {
    if (first === "[cache miss]") { perf.misses++; perf.silenced++; return; }
    return nativeWarn.apply(console, arguments);
  };
  var nativePush = history.pushState;
  history.pushState = function () {
    var r = nativePush.apply(this, arguments);
    if (location.pathname !== perf.path) resetPerf();
    return r;
  };
  window.addEventListener("popstate", function () { if (location.pathname !== perf.path) resetPerf(); });

  // TEMPORARY (design work and speed checks).
  window.__claudeLegacyPerf = function () {
    var last = perf.lastModuleAt ? ((perf.lastModuleAt - perf.navAt) / 1000).toFixed(1) + " s" : "-";
    return "Page " + perf.path + ": " + perf.newModules + " new modules (" + perf.hits + " from cache, " +
      perf.misses + " translated now), last one " + last + " after opening. Log calls dropped: " + perf.silenced +
      ". Direct run: " + (window.__claudeLegacyDirectEval === true ? "allowed" :
        window.__claudeLegacyDirectEval === false ? "blocked by claude.ai" : "not tried yet") + ".";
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
