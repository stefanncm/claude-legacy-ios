// Download bridge: hands files the page wants to save to the native app.
//
// WKWebView silently ignores <a download> clicks and blob: URLs, which is how
// most sites save files (fetch the file, wrap it in a Blob, click a temporary
// <a download href="blob:…">). Nothing happens, so download buttons look dead.
// This script catches the common ways a page saves a file, reads it in the
// page, and posts it to the "download" message handler, which writes it to
// disk and opens the share sheet (Save to Files, AirDrop, Open in…).
//
// Covered: a.click(), a.dispatchEvent(click) (FileSaver.js), taps on real
// links, window.open(blob), navigator.share({ files }), and — via the native
// side — navigating the page to a blob:/data: URL. Server downloads (an
// attachment response) are handled natively with WKDownload on iOS 14.5+.
//
// It also keeps a short log of what it saw, shown by a three-finger tap, so a
// download that still does nothing can be diagnosed on the device.
// Plain ES2017: this must parse on the oldest WebKit the app supports.
(function () {
  "use strict";

  var handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.download;
  if (!handler) return;

  // ---- diagnostic log ------------------------------------------------------
  var logLines = [];
  function log(msg) {
    var t = new Date();
    var stamp = ("0" + t.getMinutes()).slice(-2) + ":" + ("0" + t.getSeconds()).slice(-2);
    logLines.push(stamp + " " + msg);
    if (logLines.length > 60) logLines.shift();
  }
  function short(url) {
    url = String(url || "");
    return url.length > 90 ? url.slice(0, 87) + "…" : url;
  }

  // ---- blob registry -------------------------------------------------------
  // Pages often revoke a blob URL right after clicking it, before an async
  // read could start. Keep each Blob reachable by its URL for a while instead.
  var blobs = Object.create(null);
  var nativeCreate = URL.createObjectURL;
  var nativeRevoke = URL.revokeObjectURL;
  URL.createObjectURL = function (obj) {
    var url = nativeCreate.apply(this, arguments);
    if (obj instanceof Blob) {
      blobs[url] = obj;
      log("createObjectURL " + (obj.type || "?") + " " + obj.size + "B");
    }
    return url;
  };
  URL.revokeObjectURL = function (url) {
    setTimeout(function () { delete blobs[url]; }, 60000);
    return nativeRevoke.apply(this, arguments);
  };

  // ---- sending a file to the app -------------------------------------------
  function fileNameFor(anchor, href, blob) {
    var name = anchor && anchor.getAttribute && anchor.getAttribute("download");
    if (!name && blob && blob.name) name = blob.name; // File objects
    if (!name && href && !/^(blob|data):/i.test(href)) {
      try { name = decodeURIComponent(new URL(href, location.href).pathname.split("/").pop()); } catch (e) {}
    }
    return name || "download";
  }

  function post(name, blob) {
    log("→ app: " + name + " (" + blob.size + "B)");
    var reader = new FileReader();
    reader.onload = function () {
      var result = String(reader.result || "");
      handler.postMessage({
        name: name,
        mime: blob.type || "application/octet-stream",
        data: result.slice(result.indexOf(",") + 1), // strip "data:…;base64,"
      });
    };
    reader.onerror = function () {
      fail(name, String(reader.error || "read failed"));
    };
    reader.readAsDataURL(blob);
  }

  function fail(name, reason) {
    log("✗ " + name + ": " + reason);
    handler.postMessage({ name: name, error: reason });
  }

  function isSameOrigin(href) {
    try { return new URL(href, location.href).origin === location.origin; } catch (e) { return false; }
  }

  // Returns true when the download was taken over.
  function handle(anchor, href, via) {
    if (!href) return false;
    var blob = blobs[href];
    var isBlobOrData = /^(blob|data):/i.test(href);
    var wantsDownload = !!(anchor && anchor.hasAttribute && anchor.hasAttribute("download"));
    if (!blob && !isBlobOrData && !(wantsDownload && isSameOrigin(href))) {
      if (wantsDownload) log(via + ": cross-origin download link, left to the app: " + short(href));
      return false;
    }
    log(via + ": " + short(href));

    if (blob) {
      post(fileNameFor(anchor, href, blob), blob);
    } else {
      // data: URLs, blobs created before this script ran, and same-origin files
      // marked for download (fetched with the page's cookies).
      fetch(href, { credentials: "include" })
        .then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.blob();
        })
        .then(function (b) { post(fileNameFor(anchor, href, b), b); })
        .catch(function (e) { fail(fileNameFor(anchor, href, null), String(e && e.message || e)); });
    }
    return true;
  }

  // Called by the app when the page tries to navigate to a blob:/data: URL.
  window.__claudeLegacyDownloadURL = function (url) {
    if (!handle(null, url, "navigation")) fail("download", "nothing to save at " + short(url));
  };
  window.__claudeLegacyDownloadLog = function () {
    return logLines.join("\n");
  };

  // ---- hooks ---------------------------------------------------------------
  // a.click(), including on anchors that were never attached to the page.
  var nativeClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (handle(this, this.href, "a.click")) return;
    return nativeClick.apply(this, arguments);
  };

  // a.dispatchEvent(new MouseEvent("click")) — FileSaver.js and similar.
  var nativeDispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function (event) {
    if (event && event.type === "click" && this instanceof HTMLAnchorElement &&
        handle(this, this.href, "dispatchEvent")) {
      return false;
    }
    return nativeDispatch.apply(this, arguments);
  };

  // Taps on real links. Capture phase, so this runs before the page's own
  // handlers; only the default navigation is cancelled.
  document.addEventListener("click", function (event) {
    var el = event.target;
    var anchor = el && el.closest ? el.closest("a[href]") : null;
    var label = el && el.closest ? el.closest("button,a,[role=button],[role=menuitem]") : null;
    if (label) {
      var text = (label.getAttribute("aria-label") || label.textContent || "").trim().slice(0, 40);
      log("tap " + label.tagName.toLowerCase() + (text ? " \"" + text + "\"" : ""));
    }
    if (event.defaultPrevented || !anchor) return;
    if (handle(anchor, anchor.href, "link")) event.preventDefault();
  }, true);

  // window.open(blobUrl) — e.g. "open in new tab" for a generated file.
  var nativeOpen = window.open;
  window.open = function (url) {
    if (typeof url === "string") {
      log("window.open " + short(url));
      if (handle(null, url, "window.open")) return null;
    }
    return nativeOpen.apply(this, arguments);
  };

  // navigator.share({ files }) — mobile sites often "download" this way. Route
  // files to the app's share sheet, which also works where WebKit's does not.
  var nativeShare = navigator.share ? navigator.share.bind(navigator) : null;
  navigator.share = function (data) {
    var files = data && data.files ? Array.prototype.slice.call(data.files) : [];
    log("navigator.share " + files.length + " file(s)" + (data && data.url ? " url=" + short(data.url) : ""));
    if (files.length) {
      files.forEach(function (f) { post(f.name || "download", f); });
      return Promise.resolve();
    }
    if (nativeShare) return nativeShare(data);
    return Promise.reject(new DOMException("Share is not supported", "NotAllowedError"));
  };
  var nativeCanShare = navigator.canShare ? navigator.canShare.bind(navigator) : null;
  navigator.canShare = function (data) {
    if (data && data.files && data.files.length) return true;
    return nativeCanShare ? nativeCanShare(data) : !!(data && (data.url || data.text || data.title));
  };

  log("download bridge ready");
})();
