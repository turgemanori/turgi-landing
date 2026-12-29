    (function () {
      var C = window.SITE_CONFIG || {};
      var num = C.whatsappNumber || "", msg = C.whatsappMessage || "";
      var href = "https://wa.me/" + num + (msg ? "?text=" + encodeURIComponent(msg) : "");
      document.querySelectorAll("[data-wa]").forEach(function (a) { a.href = href; });
    })();
