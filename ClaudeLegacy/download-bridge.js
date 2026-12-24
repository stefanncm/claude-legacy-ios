// Download bridge: hands files the page wants to save to the native app.
//
// WKWebView silently ignores <a download> clicks and blob: URLs, which is how
// claude.ai saves files (it fetches the file, wraps it in a Blob, and clicks a
// temporary <a download href="blob:…">). Nothing happens, so the download
// button looks dead. This script catches those clicks, reads the file in the
// page, and posts it to the "download" message handler, which writes it to
// disk and opens the share sheet (Save to Files, AirDrop, Open in…).
//
// Plain downloads by navigation (a server answering with an attachment) are
// handled natively with WKDownload on iOS 14.5+ and never reach this script.
// Plain ES2017: this must parse on the oldest WebKit the app supports.
(function () {
  "use strict";

  var handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.download;
  if (!handler) return;

  // Pages often revoke a blob URL right after clicking it, before an async
  // read could start. Keep each Blob reachable by its URL for a while instead.
  var blobs = Object.create(null);
  var nativeCreate = URL.createObjectURL;
  var nativeRevoke = URL.revokeObjectURL;
  URL.createObjectURL = function (obj) {
    var url = nativeCreate.apply(this, arguments);
    if (obj instanceof Blob) blobs[url] = obj;
    return url;
  };
  URL.revokeObjectURL = function (url) {
    setTimeout(function () { delete blobs[url]; }, 60000);
    return nativeRevoke.apply(this, arguments);
  };

  function fileNameFor(anchor, href, blob) {
    var name = anchor && anchor.getAttribute("download");
    if (!name && blob && blob.name) name = blob.name; // File objects
    if (!name && !/^(blob|data):/i.test(href)) {
      try { name = decodeURIComponent(new URL(href, location.href).pathname.split("/").pop()); } catch (e) {}
    }
    return name || "download";
  }

  function post(name, blob) {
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
      handler.postMessage({ name: name, error: String(reader.error || "read failed") });
    };
    reader.readAsDataURL(blob);
  }

  function isSameOrigin(href) {
    try { return new URL(href, location.href).origin === location.origin; } catch (e) { return false; }
  }

  // Returns true when the download was taken over.
  function handle(anchor, href) {
    if (!href) return false;
    var blob = blobs[href];
    var isBlobOrData = /^(blob|data):/i.test(href);
    var wantsDownload = anchor && anchor.hasAttribute("download");
    if (!blob && !isBlobOrData && !(wantsDownload && isSameOrigin(href))) return false;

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
        .catch(function (e) {
          handler.postMessage({ name: fileNameFor(anchor, href, null), error: String(e && e.message || e) });
        });
    }
    return true;
  }

  // Programmatic clicks, including on anchors that were never attached.
  var nativeClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (handle(this, this.href)) return;
    return nativeClick.apply(this, arguments);
  };

  // Taps on real links. Capture phase, so this runs before the page's own
  // handlers; only the default navigation is cancelled.
  document.addEventListener("click", function (event) {
    if (event.defaultPrevented) return;
    var el = event.target;
    var anchor = el && el.closest ? el.closest("a[href]") : null;
    if (anchor && handle(anchor, anchor.href)) event.preventDefault();
  }, true);

  // window.open(blobUrl) — e.g. "open in new tab" for a generated file.
  var nativeOpen = window.open;
  window.open = function (url) {
    if (typeof url === "string" && handle(null, url)) return null;
    return nativeOpen.apply(this, arguments);
  };
})();
