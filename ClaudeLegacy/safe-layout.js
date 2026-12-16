// Safe layout mode — workaround for a WebKit crash on older iOS (seen on 16.2).
//
// The web content process dies in WebCore::GridIterator::nextGridItem() while a
// CSS grid sizes its tracks around a flex item that itself contains another grid
// (grid > flex > grid). That is a bug in the system WebKit, so it can only be
// avoided, not fixed, from here.
//
// This script is injected only after such a crash. It turns every grid that sits
// inside another grid into a plain flex column, which breaks the grid > … > grid
// chain the engine trips over. Top-level grids are left alone, and so are
// "stacking" grids whose children share a cell on purpose (an auto-growing
// textarea, overlays): flattening those would duplicate what they overlap.
//
// Mutation observer callbacks run before the next rendering update, so new
// elements are converted before the engine ever lays them out as grids.
// Plain ES2017: this must parse on the oldest WebKit the app supports.
(function () {
  "use strict";

  var MARK = "data-cl-safe-layout";
  var converted = 0;

  function isGrid(el) {
    var d = getComputedStyle(el).display;
    return d === "grid" || d === "inline-grid";
  }

  function hasGridAncestor(el) {
    for (var p = el.parentElement; p; p = p.parentElement) {
      if (p.hasAttribute(MARK)) return true; // converted grids still count
      if (isGrid(p)) return true;
    }
    return false;
  }

  // Children placed in explicit, shared cells are layered on purpose.
  function isStackingGrid(el) {
    var kids = el.children;
    if (kids.length < 2) return false;
    var placed = 0;
    for (var i = 0; i < kids.length; i++) {
      var s = getComputedStyle(kids[i]);
      if (s.gridRowStart !== "auto" || s.gridColumnStart !== "auto") placed++;
    }
    return placed >= 2;
  }

  function convert(el) {
    if (el.hasAttribute(MARK) || !isGrid(el)) return;
    if (!hasGridAncestor(el) || isStackingGrid(el)) return;
    var s = getComputedStyle(el);
    el.setAttribute(MARK, "");
    el.style.setProperty("display", "flex", "important");
    el.style.setProperty("flex-direction", "column", "important");
    // Grid gaps become flex gaps (flex gap exists since iOS 14.5).
    if (s.rowGap && s.rowGap !== "normal") {
      el.style.setProperty("row-gap", s.rowGap, "important");
    }
    converted++;
  }

  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    convert(root);
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (var n = walker.nextNode(); n; n = walker.nextNode()) convert(n);
  }

  var observer = new MutationObserver(function (mutations) {
    for (var i = 0; i < mutations.length; i++) {
      var m = mutations[i];
      if (m.type === "attributes") {
        // A class change can turn an element into a grid, which makes the grids
        // inside it nested. Only then is its subtree worth walking again —
        // classes flip constantly (hover, focus) on elements that are not grids.
        if (m.target.nodeType === 1 && isGrid(m.target)) scan(m.target);
      } else {
        for (var j = 0; j < m.addedNodes.length; j++) {
          var node = m.addedNodes[j];
          // New <style> rules apply at once and can turn existing elements into grids.
          if (node.nodeType === 1 && node.tagName === "STYLE") {
            rescanAll();
          } else {
            scan(node);
          }
        }
      }
    }
  });

  // An element inserted before its stylesheet arrives is not a grid yet when the
  // observer sees it. Stylesheet loads (and DOMContentLoaded) run as their own
  // tasks ahead of the next rendering update, so a full rescan there still wins.
  function rescanAll() {
    if (document.documentElement) scan(document.documentElement);
  }
  document.addEventListener("load", function (event) {
    var t = event.target;
    if (t && t.tagName === "LINK") rescanAll();
  }, true);
  document.addEventListener("DOMContentLoaded", rescanAll);

  // Observe the document node, not <html>: at document start the root element
  // may not have been created yet.
  observer.observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class"],
  });

  window.claudeLegacySafeLayout = {
    get converted() { return converted; },
  };
})();
