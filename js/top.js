    // רענון הדף תמיד חוזר לראש הדף (בלי לזכור את מקום הגלילה הקודם)
    (function () {
      if ("scrollRestoration" in history) history.scrollRestoration = "manual";
      if (location.hash) history.replaceState(null, "", location.pathname + location.search);
      var touched = false;
      ["wheel", "touchstart", "keydown", "mousedown"].forEach(function (ev) {
        window.addEventListener(ev, function () { touched = true; }, { passive: true, once: true });
      });
      function top() { if (!touched) window.scrollTo(0, 0); }
      top();
      window.addEventListener("DOMContentLoaded", top);
      window.addEventListener("load", top);
    })();
