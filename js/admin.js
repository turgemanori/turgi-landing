/* דף המנהל. אין צורך לערוך כאן. */
(function () {
  "use strict";
  var C = window.SITE_CONFIG || {}, B = window.Booking, esc = B.esc;
  var $ = function (id) { return document.getElementById(id); };
  var KEY = "turgi_admin_pass";
  var pass = null, data = { dates: [], leads: [], settings: {} }, open = {}, original = {}, cal;
  var filter = "active", openCard = null;
  var today = B.iso(new Date());
  var helloUrl = location.origin + "/hello";

  B.logo();

  var STATUS = {
    lead: { t: "היכרות", c: "lead" },
    pending: { t: "ממתין לאישור", c: "pending" },
    awaiting_deposit: { t: "ממתין למקדמה", c: "hold" },
    booked: { t: "שמור", c: "booked" },
    shot: { t: "צולם", c: "shot" },
    delivered: { t: "נמסר", c: "done" },
    declined: { t: "נדחה", c: "off" },
    expired: { t: "פג תוקף", c: "off" }
  };
  // זוג חדש = עוד לא פתחת את הכרטיס שלו
  var trackingSince = null, statDays = 30;
  function isNew(l) { return "seen_at" in l && !l.seen_at; }
  // מילאו את השאלון אבל לא לחצו "שליחת הסיכום לאורי" (רק מאז שהמעקב התחיל)
  function noSend(l) {
    return l.status === "lead" && "summary_sent_at" in l && !l.summary_sent_at &&
      !!trackingSince && l.created_at >= trackingSince;
  }
  // ממתין לשליחה: מילאו ולא שלחו סיכום, או בחרו ערב ולא שלחו לך בקשת אישור
  function waitSend(l) {
    return noSend(l) || (l.status === "pending" && "approval_sent_at" in l && !l.approval_sent_at && !!l.prefs_at);
  }
  // השלמת תשלום: פתחת לזוג תשלום של היתרה (ועד שצולמו)
  function inBalance(l) { return l.status === "booked" && !!l.balance_open_at; }
  // מקדמה שלא שולמה יומיים אחרי האישור
  function depositLate(l) {
    return !!l.approved_at && !l.deposit_paid_at && (l.status === "awaiting_deposit" || l.status === "expired") &&
      Date.now() - new Date(l.approved_at).getTime() > 2 * 86400000;
  }
  function status(l) {
    if (inBalance(l)) return l.full_paid_at ? { t: "שולם במלואו", c: "booked" } : { t: "השלמת תשלום", c: "balance" };
    if (l.status === "shot") return { t: "צולמו", c: "shot" };
    return STATUS[l.status] || { t: l.status, c: "off" };
  }
  var FILTERS = [
    ["active", "פעילים", function (l) { return ["lead", "pending", "awaiting_deposit", "booked", "shot"].indexOf(l.status) > -1; }],
    ["new", "חדשים", isNew],
    ["nosend", "ממתינים לשליחה", waitSend],
    ["lead", "היכרות", function (l) { return l.status === "lead"; }],
    ["pending", "ממתינים לאישור", function (l) { return l.status === "pending"; }],
    ["awaiting_deposit", "ממתינים למקדמה", function (l) { return l.status === "awaiting_deposit"; }],
    ["booked", "שמורים", function (l) { return l.status === "booked" && !inBalance(l); }],
    ["balance", "השלמת תשלום", inBalance],
    ["after", "צולמו", function (l) { return l.status === "shot" || l.status === "delivered"; }],
    ["off", "נדחו ופג תוקף", function (l) { return l.status === "declined" || l.status === "expired"; }]
  ];

  function store(v) { try { v ? sessionStorage.setItem(KEY, v) : sessionStorage.removeItem(KEY); } catch (e) {} }
  function stored() { try { return sessionStorage.getItem(KEY); } catch (e) { return null; } }
  function err(id, msg) { var e = $(id); e.textContent = msg || ""; e.hidden = !msg; }
  function copy(text, btn, label) {
    var done = function () { btn.textContent = "הועתק ✓"; setTimeout(function () { btn.textContent = label; }, 2000); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () { window.prompt("העתיקו:", text); });
    else window.prompt("העתיקו:", text);
  }

  // ----- כניסה -----
  function login(p) {
    $("loginBtn").disabled = true;
    return B.rpc("admin_leads", { p_pass: p }).then(function (res) {
      pass = p; store(p); data = res || data;
      $("loginForm").hidden = true; $("dash").hidden = false; $("menuBtn").hidden = false;
      setup();
    }).catch(function (e) { store(null); err("loginError", e.message); })
      .then(function () { $("loginBtn").disabled = false; });
  }
  $("loginForm").addEventListener("submit", function (ev) { ev.preventDefault(); err("loginError"); login($("loginPass").value); });
  $("logoutBtn").addEventListener("click", function () { store(null); location.reload(); });
  var s = stored(); if (s) login(s);

  function reload() {
    err("dashError");
    return B.rpc("admin_leads", { p_pass: pass }).then(function (res) { data = res; setup(); })
      .catch(function (e) { err("dashError", e.message); });
  }
  $("refreshBtn").addEventListener("click", reload);

  // חבילה עם המחיר של הזוג הזה. אחרי ששלחו בקשה המחיר הסופי (כולל הנחה) והמקדמה שמורים במסד.
  // לפני זה: מחיר מיוחד גובר על המחיר הרגיל.
  function depPct() { return data.deposit_percent || C.depositPercent || 10; }
  function lp(l, id) {
    var p = B.pkg(id), o = l["price_" + id];
    if (l.package === id && l.price_final != null) {
      return { id: p.id, name: p.name, price: l.price_final, list: l.price_list, pct: l.discount_percent || 0,
        src: l.discount_source, code: l.discount_code,
        dep: l.deposit_amount != null ? l.deposit_amount : Math.round(l.price_final * depPct() / 100) };
    }
    var price = o != null ? o : p.price;
    return { id: p.id, name: p.name, price: price, list: price, pct: 0, dep: Math.round((price || 0) * depPct() / 100) };
  }
  // ביט: הזוג כתב ששילם, ועוד לא אישרת
  function bitWait(l) {
    return (l.status === "awaiting_deposit" && !!l.bit_claimed_at) ||
      (!!l.balance_bit_claimed_at && !l.full_paid_at && ["booked", "shot", "delivered"].indexOf(l.status) > -1);
  }
  function pageUrl(l) { return location.origin + "/for/" + l.token; }
  function sunset(day) { return B.sunset(day); }
  function meetTime(day) {
    var Lc = C.sunLocation || window.Sun.DEFAULT;
    return window.Sun.hhmm(window.Sun.sunsetMs(day, Lc.lat, Lc.lon) - 2 * 3600000);
  }

  // ----- תפריט: כל מה שלא הזוגות -----
  function go(key) {
    var main = key === "main";
    $("vMain").hidden = !main; $("panelBack").hidden = main;
    document.querySelectorAll("[data-panel]").forEach(function (x) { x.hidden = x.getAttribute("data-panel") !== key; });
    document.querySelectorAll("#menu [data-go]").forEach(function (b) { b.classList.toggle("is-active", b.getAttribute("data-go") === key); });
    menu(false); window.scrollTo({ top: 0 });
    if (key === "dates" && cal) cal.render();
  }
  function menu(open) {
    $("menu").hidden = !open; $("menuBtn").setAttribute("aria-expanded", String(open));
    document.body.classList.toggle("menu-open", open);
  }
  $("menuBtn").addEventListener("click", function () { menu($("menu").hidden); });
  document.querySelectorAll("#menu [data-go]").forEach(function (b) { b.addEventListener("click", function () { go(b.getAttribute("data-go")); }); });
  $("backBtn").addEventListener("click", function () { go("main"); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") menu(false); });

  // ----- הכול -----
  function setup() {
    if (data.packages) B.setPackages(data.packages);
    open = {}; original = {};
    (data.dates || []).forEach(function (d) { open[d] = true; original[d] = true; });
    if (!cal) {
      cal = new window.Calendar({
        el: $("adminCal"), month: new Date(), minMonth: new Date(), dayState: dayState,
        onPick: function (iso) { open[iso] = !open[iso]; if (!open[iso]) delete open[iso]; cal.render(); refreshSave(); $("savedNote").textContent = ""; }
      });
    } else cal.render();
    refreshSave();
    kpis(); reminders(); upcoming(); filters(); list(); settings(); texts(); stats(); reviews(); rvLeads(); pricing();
    $("shareWa").href = "https://wa.me/?text=" + encodeURIComponent("היי! זה השאלון הקצר שלי: ממלאים בדקה, ומקבלים דף הזמנה עם הערבים הפנויים לבוק זוגי\n" + helloUrl);
    if (location.hash === "#upcoming" && !setup.done) go("upcoming");
    if (location.hash === "#reviews" && !setup.done) go("reviews");
    setup.done = true;
  }
  // ----- טקסטים בדף הנחיתה -----
  // הנוסח המקורי נקרא מ-index.html (כל אלמנט עם data-t), והשינויים נשמרים בטבלה site_texts.
  var TX_GROUPS = {
    hero: "פתיחה", experience: "החוויה הזוגית", gallery: "גלריה", about: "למה דווקא איתי",
    sessions: "למי זה מתאים", included: "מה מקבלים", voices: "המלצות", faq: "שאלות נפוצות",
    contact: "סגירה", footer: "פוטר"
  };
  var tx = null; // { fields: [{key, orig, label, el}], saved: {} }
  function txLabel(node) {
    var t = node.tagName.toLowerCase(), cls = node.className || "";
    if (/eyebrow/.test(cls)) return "שורה קטנה מעל הכותרת";
    if (t === "h1" || t === "h2" || (t === "span" && node.closest("h1")) || (t === "em" && node.closest("h1"))) return "כותרת";
    if (t === "summary") return "שאלה";
    if (t === "h3" || t === "dt" || t === "strong") return "כותרת משנה";
    if (t === "a") return /btn/.test(cls) ? "כפתור" : "קישור";
    if (node.closest("summary") || node.closest(".qa")) return "תשובה";
    return "טקסט";
  }
  function texts() {
    if (tx) return;
    tx = { fields: [], saved: {} };
    Promise.all([
      fetch("/?texts=" + Date.now()).then(function (r) { return r.text(); }),
      B.rpc("public_site_texts")
    ]).then(function (res) {
      var doc = new DOMParser().parseFromString(res[0], "text/html");
      tx.saved = res[1] || {};
      var groups = {}, order = [];
      doc.querySelectorAll("[data-t]").forEach(function (node) {
        var key = node.getAttribute("data-t"), g = key.split(".")[0];
        if (!groups[g]) { groups[g] = []; order.push(g); }
        groups[g].push({ key: key, orig: node.textContent.replace(/\s+/g, " ").trim(), label: txLabel(node) });
      });
      var box = $("txGroups"); box.innerHTML = "";
      order.forEach(function (g) {
        var det = document.createElement("details"); det.className = "tx-group";
        var changed = groups[g].filter(function (f) { return tx.saved[f.key]; }).length;
        det.innerHTML = "<summary><span>" + esc(TX_GROUPS[g] || g) + "</span><em>" + groups[g].length + " טקסטים" + (changed ? " · " + changed + " שונו" : "") + "</em></summary>";
        groups[g].forEach(function (f) {
          var wrap = document.createElement("label"); wrap.className = "field tx-field";
          var cur = tx.saved[f.key] || f.orig;
          wrap.innerHTML = '<span class="tx-field__top"><span>' + esc(f.label) + '</span><button type="button" class="tx-reset">החזרה למקור</button></span>';
          var ta = document.createElement("textarea");
          ta.rows = Math.min(6, Math.max(1, Math.ceil(f.orig.length / 60)));
          ta.value = cur; ta.maxLength = 3000;
          wrap.appendChild(ta);
          f.el = ta;
          var reset = wrap.querySelector(".tx-reset");
          function mark() {
            var diff = ta.value.trim() && ta.value.trim() !== f.orig;
            wrap.classList.toggle("is-changed", !!diff); reset.hidden = !diff;
          }
          reset.addEventListener("click", function (ev) { ev.preventDefault(); ta.value = f.orig; mark(); txDirty(); });
          ta.addEventListener("input", function () { mark(); txDirty(); });
          mark();
          det.appendChild(wrap);
          tx.fields.push(f);
        });
        box.appendChild(det);
      });
    }).catch(function (e) {
      tx = null;
      $("txGroups").innerHTML = '<p class="form-error">לא הצלחנו לטעון את הטקסטים. ' + esc(e.message || "") + "</p>";
    });
  }
  function txDirty() { $("txSave").disabled = false; $("txNote").textContent = ""; }
  $("txSave").addEventListener("click", function () {
    if (!tx) return;
    var out = {};
    tx.fields.forEach(function (f) {
      var v = f.el.value.trim();
      out[f.key] = v && v !== f.orig ? v : null;
    });
    $("txSave").disabled = true; $("txNote").textContent = "שומר…";
    B.rpc("admin_site_texts_save", { p_pass: pass, p_texts: out }).then(function (saved) {
      tx.saved = saved || {};
      try { localStorage.removeItem("site_texts_v1"); } catch (e) {}
      $("txNote").textContent = "נשמר ✓ השינויים כבר באתר.";
    }).catch(function (e) { $("txSave").disabled = false; $("txNote").textContent = ""; err("dashError", e.message); });
  });

  $("copyLink").addEventListener("click", function () { copy(helloUrl, $("copyLink"), "העתקת קישור לשאלון"); });

  // ----- מה דורש טיפול -----
  function kpis() {
    var L = data.leads || [];
    var c = function (st) { return L.filter(function (l) { return l.status === st; }).length; };
    var fresh = L.filter(isNew).length;
    var items = [
      L.some(function (l) { return "seen_at" in l; }) ? ["new", fresh, "זוגות חדשים שעוד לא פתחת"] : ["lead", c("lead"), "היכרויות חדשות"],
      ["pending", c("pending"), "ממתינים לאישור שלך"],
      ["awaiting_deposit", c("awaiting_deposit"), "ממתינים למקדמה"],
      ["booked", c("booked"), "צילומים שמורים"]
    ];
    $("kpis").innerHTML = items.map(function (k) {
      return '<button type="button" class="kpi' + (k[1] && (k[0] === "pending" || k[0] === "new") ? " kpi--hot" : "") + '" data-f="' + k[0] + '"><strong>' + k[1] + "</strong><span>" + k[2] + "</span></button>";
    }).join("");
    $("kpis").querySelectorAll("[data-f]").forEach(function (b) {
      b.addEventListener("click", function () { filter = b.getAttribute("data-f"); filters(); list(); $("leadList").scrollIntoView({ behavior: "smooth", block: "start" }); });
    });
  }

  // ----- תזכורות: מקדמה שלא שולמה יומיים אחרי האישור -----
  function openLead(l) {
    openCard = l.id; filter = "active"; filters(); list();
    setTimeout(function () { var c = document.querySelector(".lcard.is-open"); if (c) c.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50);
  }
  function reminders() {
    var box = $("reminders"), bits = (data.leads || []).filter(bitWait);
    var L = (data.leads || []).filter(function (l) { return depositLate(l) && !bitWait(l); });
    box.hidden = !L.length && !bits.length; box.innerHTML = "";
    if (bits.length) {
      var bh = document.createElement("p"); bh.className = "reminders__title";
      bh.textContent = bits.length === 1 ? "זוג אחד כתב ששילם בביט. כדאי לבדוק בביט שהכסף הגיע ולאשר" : bits.length + " זוגות כתבו ששילמו בביט. כדאי לבדוק בביט שהכסף הגיע ולאשר";
      box.appendChild(bh);
      bits.forEach(function (l) {
        var p = l.package ? lp(l, l.package) : null, bal = l.status !== "awaiting_deposit";
        var row = document.createElement("div"); row.className = "reminder";
        row.innerHTML = '<button type="button" class="link"></button><span></span>';
        row.querySelector("button").textContent = l.names;
        row.querySelector("span").textContent = (bal ? "יתרה " + (p ? B.money(p.price - p.dep) : "") : "מקדמה " + (p ? B.money(p.dep) : "")) + (l.day ? " · " + B.shortDate(l.day) : "");
        row.querySelector("button").addEventListener("click", function () { openLead(l); });
        box.appendChild(row);
      });
    }
    if (!L.length) return;
    var h = document.createElement("p"); h.className = "reminders__title";
    h.textContent = "תזכורת: " + (L.length === 1 ? "זוג אחד שאישרת עוד לא שילם מקדמה" : L.length + " זוגות שאישרת עוד לא שילמו מקדמה") + " (עברו יומיים)";
    box.appendChild(h);
    L.forEach(function (l) {
      var row = document.createElement("div"); row.className = "reminder";
      row.innerHTML = '<button type="button" class="link"></button><span></span>';
      row.querySelector("button").textContent = l.names;
      row.querySelector("span").textContent = (l.day ? B.shortDate(l.day) + " · " : "") + (l.status === "expired" ? "ההחזקה נגמרה" : "מוחזק עד " + B.holdText(l.hold_until));
      row.querySelector("button").addEventListener("click", function () {
        openCard = l.id; filter = "active"; filters(); list();
        setTimeout(function () { var c = document.querySelector(".lcard.is-open"); if (c) c.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50);
      });
      var a = document.createElement("a"); a.className = "btn btn--primary btn--sm"; a.target = "_blank"; a.rel = "noopener";
      a.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-wa"/></svg>תזכורת בוואטסאפ';
      a.href = B.waLink(l.phone, "היי " + l.names + ", רק מזכיר בעדינות 🙂\n" + (l.day ? B.prettyDate(l.day) + " עדיין מחכה לכם, " : "הערב שבחרתם עדיין מחכה לכם, ") +
        "וכדי לשמור אותו סופית נשאר רק לשלם את המקדמה.\nאם משהו לא מסתדר, כתבו לי ונמצא פתרון.\n" + pageUrl(l));
      row.appendChild(a);
      box.appendChild(row);
    });
  }

  // ----- לוח שנה -----
  function on(iso) { return (data.leads || []).filter(function (l) { return l.day === iso; }); }
  function dayState(iso) {
    var past = iso < today, ls = on(iso), cls = [];
    var booked = ls.some(function (l) { return ["booked", "shot", "delivered"].indexOf(l.status) > -1; });
    var hold = ls.some(function (l) { return l.status === "awaiting_deposit"; });
    var pending = ls.some(function (l) { return l.status === "pending"; });
    if (past) cls.push("is-past");
    if (booked) cls.push("is-booked"); else if (hold) cls.push("is-hold"); else if (open[iso]) cls.push("is-open");
    if (pending) cls.push("is-pending");
    var label = booked ? "שמור" : hold ? "מוחזק" : open[iso] ? "פתוח" : "סגור";
    return { disabled: past || booked || hold, cls: cls.join(" "), label: label };
  }
  function dirty() {
    return {
      add: Object.keys(open).filter(function (d) { return open[d] && !original[d]; }),
      remove: Object.keys(original).filter(function (d) { return !open[d]; })
    };
  }
  function refreshSave() {
    var d = dirty(), n = d.add.length + d.remove.length;
    $("saveDates").disabled = n === 0;
    $("saveDates").textContent = n ? "שמירה (" + n + " שינויים)" : "שמירה";
  }
  $("saveDates").addEventListener("click", function () {
    var d = dirty(); $("saveDates").disabled = true;
    B.rpc("admin_set_dates", { p_pass: pass, p_add: d.add, p_remove: d.remove })
      .then(function () { $("savedNote").textContent = "נשמר ✓"; return reload(); })
      .catch(function (e) { err("dashError", e.message); refreshSave(); });
  });

  // ----- הודעות מוכנות לוואטסאפ -----
  // משפט פתיחה לפי הסיבה שבחרו בשאלון
  var OCC_HI = {
    "יום נישואין": "ראיתי שאתם חוגגים יום נישואין, מזל טוב!",
    "לפני חתונה": "ראיתי שהחתונה מתקרבת, מזל טוב!",
    "הריון": "ראיתי שאתם מחכים לתינוק, מזל טוב!",
    "בלי סיבה מיוחדת": "ראיתי שבא לכם סתם ערב זוגי, איזה כיף.",
    "במתנה": "ראיתי שזה במתנה, איזה כיף."
  };
  function first(l) { return l.names; }
  function messages(l) {
    var p = l.package ? lp(l, l.package) : null, url = pageUrl(l), out = [];
    var d = l.day ? B.prettyDate(l.day) : "";
    if (l.status === "lead") {
      out.push(["הודעת היכרות", "היי " + first(l) + ", כאן אורי\nתודה שמילאתם את השאלון, כיף להכיר!" +
        (OCC_HI[l.occasion] ? "\n" + OCC_HI[l.occasion] : "") +
        "\nבדף ההזמנה שלכם מחכים הערבים הפנויים והחבילות:\n" + url + "\nואם יש שאלה, אני כאן."]);
    }
    if (l.status === "pending") {
      out.push(["אישור + קישור למקדמה", "היי " + first(l) + "!\nאישרתי את " + d + ".\nהתאריך מחכה לכם עד מחר ב-10:00 בבוקר. כדי לסגור אותו סופית, נשאר רק לשלם מקדמה של " +
        B.money(p.dep) + " כאן:\n" + url]);
      out.push(["הערב לא מסתדר", "היי " + first(l) + ", תודה על הבקשה\nלצערי " + d + " לא מסתדר לי הפעם. בדף שלכם אפשר לבחור ערב אחר:\n" + url]);
    }
    if (l.status === "awaiting_deposit") {
      out.push(["תזכורת מקדמה", "היי " + first(l) + ", רק מזכיר בעדינות\n" + d + " שמור לכם עד " + B.holdText(l.hold_until) +
        ". אחרי זה הוא נפתח שוב לזוגות אחרים.\nלתשלום המקדמה:\n" + url]);
    }
    if (l.status === "booked" && l.balance_open_at && !l.full_paid_at) {
      out.push(["הזמנה להשלמת תשלום", "היי " + first(l) + "!\nלקראת " + d + " פתחתי לכם בדף ההזמנה אפשרות לשלם את היתרה (" +
        B.money(p.price - p.dep) + "). אפשר לשלם עכשיו, או ביום הצילום עצמו:\n" + url]);
    }
    if (l.status === "booked") {
      out.push(["פרטי מפגש", "היי " + first(l) + "! מתרגש לקראת " + d + "\n" +
        (l.location ? "נפגשים ב" + l.location + " " : "נפגשים ") + "בשעה " + meetTime(l.day) + ".\n" +
        "בדף האישי שלכם יש את כל מה שכדאי להכין: " + location.origin + "/guide?t=" + l.token]);
      out.push(["הדף האישי", "היי " + first(l) + ", הכנתי לכם דף אישי לקראת הצילום: מה ללבוש, מה להביא ומה לסגור מראש\n" + location.origin + "/guide?t=" + l.token]);
    }
    if (l.status === "shot") {
      out.push([l.review ? "תודה" : "תודה + בקשת המלצה", "היי " + first(l) + ", תודה על ערב מקסים! היה לי כיף גדול לצלם אתכם 🧡\n" +
        "אני כבר עובר על התמונות. בינתיים העליתי לכם לדף ההזמנה כמה תמונות ראשונות, אפשר כבר להוריד אותן:\n" + url +
        (l.review ? "" : "\nואם נהניתם, אשמח מאוד לכמה מילים על החוויה. אפשר לכתוב לי כאן בוואטסאפ, או ישירות שם בדף.")]);
    }
    if (l.status === "delivered") {
      out.push(["התמונות מוכנות", "היי " + first(l) + "! התמונות שלכם מוכנות\nשלחתי לכם את הגלריה למייל" + (l.email ? " (" + l.email + ")" : "") + ". מקווה שתאהבו אותן כמו שאני אהבתי 🧡"]);
      if (!l.review) out.push(["בקשת המלצה", "היי " + first(l) + ", אם נהניתם, אשמח מאוד לכמה מילים על החוויה. זה עוזר לזוגות אחרים להכיר אותי. אפשר פשוט לכתוב לי כאן."]);
    }
    if (l.status === "declined" || l.status === "expired") {
      out.push(["הזמנה לבחור שוב", "היי " + first(l) + ", יש עדיין ערבים פנויים, ואשמח מאוד לצלם אתכם. אפשר לבחור כאן:\n" + url]);
    }
    return out;
  }

  // ----- צילומים קרובים -----
  function upcoming() {
    var lim = new Date(); lim.setDate(lim.getDate() + 10); var limIso = B.iso(lim);
    var L = (data.leads || []).filter(function (l) { return l.status === "booked" && l.day >= today && l.day <= limIso; })
      .sort(function (a, b) { return a.day < b.day ? -1 : 1; });
    var ul = $("upList"); ul.innerHTML = "";
    if (!L.length) { ul.innerHTML = '<li class="empty">אין צילומים שמורים ב-10 הימים הקרובים.</li>'; return; }
    L.forEach(function (l) {
      var li = document.createElement("li"); li.className = "bcard";
      li.innerHTML = '<div class="bcard__top"><span class="bcard__date">' + esc(B.prettyDate(l.day)) + '</span><span class="badge badge--booked">שמור</span></div>' +
        '<div class="bcard__meta"><strong>' + esc(l.names) + "</strong> · " + esc(B.pkg(l.package).name) + "</div>" +
        '<div class="bcard__meta">שקיעה ' + sunset(l.day) + " · מפגש " + meetTime(l.day) + (l.location ? " · " + esc(l.location) : " · <em>עוד אין מיקום</em>") + "</div>" +
        '<div class="wx" data-wx>בודק תחזית…</div><div class="admin__actions"></div>';
      ul.appendChild(li);
      weather(l).then(function (w) {
        li.querySelector("[data-wx]").innerHTML = w ? w.html : "התחזית תופיע 16 ימים לפני הצילום.";
        var a = document.createElement("a"); a.className = "btn btn--primary btn--sm"; a.target = "_blank"; a.rel = "noopener";
        a.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-wa"/></svg>הודעת תיאום ומזג אוויר';
        a.href = B.waLink(l.phone, "היי " + first(l) + "! מתרגש לקראת " + B.prettyDate(l.day) + "\n" +
          (w ? "התחזית לשעת הצילום: " + w.text + ".\n" : "") +
          (l.location ? "נפגשים ב" + l.location + " " : "נפגשים ") + "בשעה " + meetTime(l.day) + ".\n" +
          "הדף האישי שלכם, עם כל מה שכדאי להכין: " + location.origin + "/guide?t=" + l.token);
        li.querySelector(".admin__actions").appendChild(a);
      });
    });
  }

  var geoCache = {};
  function geocode(name) {
    var D = C.sunLocation || window.Sun.DEFAULT;
    if (!name) return Promise.resolve({ lat: D.lat, lon: D.lon, guess: true });
    if (geoCache[name]) return Promise.resolve(geoCache[name]);
    return fetch("https://geocoding-api.open-meteo.com/v1/search?count=1&language=he&countryCode=IL&name=" + encodeURIComponent(name))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var g = j && j.results && j.results[0];
        geoCache[name] = g ? { lat: g.latitude, lon: g.longitude } : { lat: D.lat, lon: D.lon, guess: true };
        return geoCache[name];
      }).catch(function () { return { lat: D.lat, lon: D.lon, guess: true }; });
  }
  function weather(l) {
    var diff = (B.parseIso(l.day) - B.parseIso(today)) / 86400000;
    if (diff > 15) return Promise.resolve(null);
    return geocode(l.location).then(function (g) {
      return fetch("https://api.open-meteo.com/v1/forecast?latitude=" + g.lat + "&longitude=" + g.lon +
        "&hourly=temperature_2m,precipitation_probability,cloud_cover,wind_speed_10m&timezone=Asia%2FJerusalem&start_date=" + l.day + "&end_date=" + l.day)
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var h = j && j.hourly; if (!h || !h.time) return null;
          var hour = parseInt(sunset(l.day), 10) - 1, i = Math.max(0, Math.min(h.time.length - 1, hour));
          var t = Math.round(h.temperature_2m[i]), rain = h.precipitation_probability[i], cloud = h.cloud_cover[i], wind = Math.round(h.wind_speed_10m[i]);
          var warn = rain >= 40 ? " wx--warn" : "";
          var text = t + "°, סיכוי לגשם " + rain + "%, עננות " + cloud + "%, רוח " + wind + " קמ״ש";
          return {
            text: text,
            html: '<span class="wx__in' + warn + '">' + (rain >= 40 ? "גשם אפשרי: " : "") + esc(text) +
              (g.guess ? " <em>(לפי מרכז הארץ, כי לא זוהה מיקום)</em>" : "") + "</span>"
          };
        });
    }).catch(function () { return null; });
  }

  // ----- רשימת הזוגות -----
  function filters() {
    var box = $("filters"); box.innerHTML = "";
    FILTERS.forEach(function (f) {
      var n = (data.leads || []).filter(f[2]).length;
      var b = document.createElement("button"); b.type = "button";
      b.className = "tab" + (filter === f[0] ? " is-active" : ""); b.textContent = f[1] + " (" + n + ")";
      b.addEventListener("click", function () { filter = f[0]; filters(); list(); });
      box.appendChild(b);
    });
  }

  function list() {
    var f = FILTERS.filter(function (x) { return x[0] === filter; })[0] || FILTERS[0];
    var L = (data.leads || []).filter(f[2]);
    var ul = $("leadList"); ul.innerHTML = "";
    ul.classList.toggle("is-picking", picking);
    shown = L;
    bulkCount();
    if (!L.length) { ul.innerHTML = '<li class="empty">אין כאן זוגות כרגע.</li>'; return; }
    L.forEach(function (l) { ul.appendChild(card(l)); });
  }

  // ----- מחיקה של כמה זוגות בבת אחת -----
  var picking = false, picked = {}, shown = [];
  function pickedIds() { return Object.keys(picked).filter(function (id) { return picked[id]; }); }
  function bulkCount() {
    var n = pickedIds().length;
    $("bulkCount").textContent = n ? (n === 1 ? "נבחר זוג אחד" : "נבחרו " + n + " זוגות") : "לא נבחרו זוגות";
    $("bulkDel").disabled = !n;
    $("bulkDel").textContent = n ? "מחיקה (" + n + ")" : "מחיקה";
  }
  function setPicking(on) {
    picking = on; picked = {};
    $("bulkOn").hidden = on; $("bulkTools").hidden = !on;
    if (on) openCard = null;
    list();
  }
  $("bulkOn").addEventListener("click", function () { setPicking(true); });
  $("bulkOff").addEventListener("click", function () { setPicking(false); });
  $("bulkAll").addEventListener("click", function () {
    var all = shown.length && shown.every(function (l) { return picked[l.id]; });
    shown.forEach(function (l) { picked[l.id] = !all; });
    list();
  });
  $("bulkDel").addEventListener("click", function () {
    var ids = pickedIds(), btn = $("bulkDel");
    if (!ids.length) return;
    var names = (data.leads || []).filter(function (l) { return picked[l.id]; }).map(function (l) { return l.names; });
    var msg = ids.length === 1 ? "למחוק את " + names[0] + " לגמרי?" :
      "למחוק " + ids.length + " זוגות לגמרי?\n" + names.slice(0, 8).join(", ") + (names.length > 8 ? " ועוד " + (names.length - 8) : "");
    if (!window.confirm(msg + "\nאי אפשר לבטל את זה.")) return;
    btn.disabled = true; var done = 0;
    ids.reduce(function (pr, id) {
      return pr.then(function () {
        btn.textContent = "מוחק " + (done + 1) + " מתוך " + ids.length + "…";
        return B.rpc("admin_lead_action", { p_pass: pass, p_id: id, p_action: "delete" }).then(function () { done++; });
      });
    }, Promise.resolve())
      .catch(function (e) { err("dashError", e.message); window.scrollTo({ top: 0, behavior: "smooth" }); })
      .then(function () { picking = false; picked = {}; $("bulkOn").hidden = false; $("bulkTools").hidden = true; return reload(); });
  });

  function card(l) {
    var st = status(l), p = l.package ? lp(l, l.package) : null;
    var li = document.createElement("li"); li.className = "lcard" + (openCard === l.id ? " is-open" : "") + (isNew(l) ? " is-new" : "") + (picking && picked[l.id] ? " is-picked" : "");
    var when = l.day ? B.shortDate(l.day) + " · שקיעה " + sunset(l.day) : "עוד לא בחרו ערב";
    li.innerHTML =
      '<button type="button" class="lcard__head"' + (picking ? ' aria-pressed="' + !!picked[l.id] + '"' : ' aria-expanded="' + (openCard === l.id) + '"') + ">" +
        (picking ? '<input type="checkbox" class="lcard__pick" tabindex="-1" aria-hidden="true"' + (picked[l.id] ? " checked" : "") + " />" : "") +
        '<span class="lcard__names">' + esc(l.names) + "</span>" +
        '<span class="lcard__badges">' +
          (isNew(l) ? '<span class="badge badge--new">חדש</span>' : "") +
          (waitSend(l) ? '<span class="badge badge--nosend">ממתין לשליחה</span>' : "") +
          (bitWait(l) ? '<span class="badge badge--bit">ביט לבדיקה</span>' : depositLate(l) ? '<span class="badge badge--hold">מקדמה באיחור</span>' : "") +
          '<span class="badge badge--' + st.c + '">' + st.t + "</span></span>" +
        '<span class="lcard__when">' + esc(when) + (p ? " · " + esc(p.name) : "") + "</span>" +
      "</button>" +
      '<div class="lcard__body"></div>';
    li.querySelector(".lcard__head").addEventListener("click", function () {
      if (picking) { picked[l.id] = !picked[l.id]; list(); return; }
      openCard = openCard === l.id ? null : l.id;
      if (openCard && isNew(l)) {
        l.seen_at = new Date().toISOString();
        B.rpc("admin_lead_seen", { p_pass: pass, p_id: l.id }).catch(function () {});
        kpis(); filters();
      }
      list();
    });
    if (openCard === l.id) body(li.querySelector(".lcard__body"), l, p);
    return li;
  }

  function when(ts) { return new Date(ts).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Jerusalem" }); }
  function methodName(m) {
    return { bit: "בביט", manual: "סימנת ידנית", "bit-demo": "ביט (דמו)", "card-demo": "אשראי (דמו)" }[m] || m || "";
  }
  function body(el, l, p) {
    var rows = [
      ["טלפון", '<bdi dir="ltr">' + esc(l.phone) + "</bdi>"],
      ["מייל", l.email ? '<bdi dir="ltr">' + esc(l.email) + "</bdi>" : "—"],
      ["אינסטגרם", l.instagram ? '<a class="link" dir="ltr" target="_blank" rel="noopener" href="https://instagram.com/' + encodeURIComponent(l.instagram) + '">@' + esc(l.instagram) + "</a>" : "—"],
      ["הסיבה", esc(l.occasion || "—")],
      ["נוף", esc((l.landscape || "—").split(",").join(", "))],
      ["מתי", esc(l.timing || "—")],
      ["חבילה מומלצת", esc(lp(l, l.recommended).name)]
    ];
    if (l.pref_style || l.pref_location) {
      rows.push(["הסגנון שבחרו", esc(l.pref_style || "—")]);
      rows.push(["מקום שביקשו", l.pref_location ? esc(l.pref_location) + (l.location ? "" : " <em>(מופיע ביומן עד שתקבע מיקום)</em>") : "—"]);
    }
    if (l.status === "pending" && "approval_sent_at" in l)
      rows.push(["בקשת אישור בוואטסאפ", l.approval_sent_at ? "שלחו לך ✓" : "עוד לא שלחו"]);
    if (p) rows.push(["מחיר / מקדמה", B.money(p.price) + " / " + B.money(p.dep) + (l.deposit_paid_at ? " ✓ " + esc(methodName(l.deposit_method)) : "")]);
    if (p && p.pct) rows.push(["הנחה", p.pct + "%" + (p.src === "code" && p.code ? " בקוד " + esc(p.code) : " (הנחה כללית)") + " · במקום " + B.money(p.list)]);
    else if (l.discount_code && !l.price_final) rows.push(["קוד הנחה", "הזינו את הקוד " + esc(l.discount_code) + " (" + (l.discount_code_pct || 0) + "%)"]);
    if (l.status === "awaiting_deposit" && l.bit_claimed_at)
      rows.push(["ביט", "<strong>כתבו ששילמו מקדמה בביט</strong> (" + esc(when(l.bit_claimed_at)) + "). לבדוק בביט שהגיעו " + B.money(p ? p.dep : 0) + " ולאשר למטה."]);
    if (l.hold_until && l.status === "awaiting_deposit") rows.push(["מוחזק עד", esc(B.holdText(l.hold_until))]);
    if (p && l.balance_open_at) rows.push(["השלמת תשלום", l.full_paid_at ? "שולם במלואו ✓ " + esc(methodName(l.full_paid_method)) :
      l.balance_bit_claimed_at ? "<strong>כתבו ששילמו את היתרה בביט</strong> (" + esc(when(l.balance_bit_claimed_at)) + "). לבדוק שהגיעו " + B.money(p.price - p.dep) + " ולאשר למטה."
      : "פתוח בדף שלהם, יתרה " + B.money(p.price - p.dep)]);
    if (l.review) rows.push(["ההמלצה שלהם", esc(l.review)]);
    if (l.status === "lead" && "summary_sent_at" in l)
      rows.push(["סיכום בוואטסאפ", l.summary_sent_at ? "שלחו לך ✓" : noSend(l) ? "עוד לא שלחו. כדאי לכתוב להם" : "—"]);
    rows.push(["נרשמו", new Date(l.created_at).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Jerusalem" })]);

    el.innerHTML =
      '<dl class="sum sum--tight">' + rows.map(function (r) { return "<div><dt>" + r[0] + "</dt><dd>" + r[1] + "</dd></div>"; }).join("") + "</dl>" +
      '<div class="fields lfields">' +
        '<label class="field"><span>ערב</span><input type="date" data-k="day" value="' + (l.day || "") + '" /></label>' +
        '<label class="field"><span>חבילה</span><select data-k="package"><option value="">—</option>' +
          (C.packages || []).map(function (x) { return '<option value="' + x.id + '"' + (l.package === x.id ? " selected" : "") + ">" + esc(x.name) + "</option>"; }).join("") + "</select></label>" +
        '<label class="field"><span>מיקום (יופיע ביומן)</span><input type="text" data-k="location" maxlength="160" value="' + esc(l.location || "") + '" placeholder="' + esc(l.pref_location || "למשל: חוף פלמחים") + '" /></label>' +
        '<label class="field"><span>זמן נסיעה בדקות</span><input type="number" data-k="travel_minutes" min="0" max="600" inputmode="numeric" value="' + (l.travel_minutes == null ? "" : l.travel_minutes) + '" /></label>' +
        '<label class="field field--wide"><span>הערות פרטיות (רק אתה רואה)</span><textarea data-k="admin_note" rows="2" maxlength="2000">' + esc(l.admin_note || "") + "</textarea></label>" +
      "</div>" +
      '<h3 class="lcard__sub">מה הזוג רואה בדף שלו</h3>' +
      '<div class="fields lfields">' +
        '<label class="field"><span>שמות</span><input type="text" data-k="names" maxlength="80" value="' + esc(l.names) + '" /></label>' +
        '<label class="field"><span>טלפון</span><input type="tel" data-k="phone" maxlength="20" dir="ltr" value="' + esc(l.phone) + '" /></label>' +
        '<label class="field field--wide"><span>כותרת אישית <em>(ריק = הכותרת הרגילה)</em></span><input type="text" data-k="page_title" maxlength="140" value="' + esc(l.page_title || "") + '" placeholder="' + esc(l.names) + ', הנה הערבים שפתוחים בשבילכם" /></label>' +
        '<label class="field field--wide"><span>הודעה אישית ממך בראש הדף</span><textarea data-k="page_note" rows="3" maxlength="1500" placeholder="למשל: היה כיף לדבר איתכם! שמרתי לכם במיוחד את ערבי הסוף שבוע.">' + esc(l.page_note || "") + "</textarea></label>" +
        '<label class="field"><span>החבילה שמומלצת להם</span><select data-k="recommended">' +
          (C.packages || []).map(function (x) { return '<option value="' + x.id + '"' + (l.recommended === x.id ? " selected" : "") + ">" + esc(x.name) + "</option>"; }).join("") + "</select></label>" +
        (C.packages || []).map(function (x) {
          return '<label class="field"><span>מחיר מיוחד: ' + esc(x.name) + ' <em>(ריק = ' + B.money(x.price) + ")</em></span>" +
            '<input type="number" min="0" max="100000" inputmode="numeric" data-k="price_' + x.id + '" value="' + (l["price_" + x.id] == null ? "" : l["price_" + x.id]) + '" /></label>';
        }).join("") +
      "</div>" +
      '<div class="admin__actions" data-act></div>' +
      (["shot", "delivered"].indexOf(l.status) > -1 ? '<div class="photos" data-photos><p class="admin__hint">תמונות טעימה בדף של הזוג (הם יכולים להוריד אותן)</p><div class="photos__grid"></div>' +
        '<label class="btn btn--ghost btn--sm photos__add">העלאת תמונות<input type="file" accept="image/*" multiple hidden /></label><span class="saved-note" data-pnote></span></div>' : "") +
      '<div class="lcard__wa"><p class="admin__hint">הודעות מוכנות בוואטסאפ</p><div class="admin__actions" data-wa></div></div>' +
      '<p class="lcard__link">דף ההזמנה של הזוג: <a class="link" target="_blank" rel="noopener" href="' + pageUrl(l) + '">פתיחה</a> · <button type="button" class="link" data-copy>העתקה</button>' +
        ' · הדף האישי: <a class="link" target="_blank" rel="noopener" href="/guide?t=' + encodeURIComponent(l.token) + '">פתיחה</a></p>';

    var act = el.querySelector("[data-act]");
    function btn(text, cls, fn) { var x = document.createElement("button"); x.type = "button"; x.className = "btn btn--sm " + cls; x.textContent = text; x.onclick = fn; act.appendChild(x); }
    btn("שמירת כל השינויים", "btn--primary", function () { save(el, l); });
    var s = l.status;
    if (s === "pending" || ((s === "declined" || s === "expired") && l.day)) btn("אישור (שמור להם עד מחר 10:00)", "btn--primary", function () { action(l, "approve"); });
    if (s === "awaiting_deposit") {
      if (l.bit_claimed_at) btn("אישור שהביט התקבל (" + B.money(p ? p.dep : 0) + ")", "btn--primary", function () { action(l, "mark_paid"); });
      else btn("סימון מקדמה כשולמה", "btn--primary", function () { action(l, "mark_paid"); });
      btn("הארכה עד מחר 10:00", "btn--ghost", function () { action(l, "extend"); });
    }
    if (s === "booked" && !l.balance_open_at) btn("פתיחת השלמת תשלום", "btn--primary", function () { action(l, "open_balance"); });
    if (["booked", "shot", "delivered"].indexOf(s) > -1 && !l.full_paid_at) {
      if (l.balance_bit_claimed_at) btn("אישור שהיתרה בביט התקבלה", "btn--primary", function () { action(l, "mark_full_paid"); });
      else btn("סימון ששילמו הכול", "btn--ghost", function () { action(l, "mark_full_paid"); });
    }
    if (s === "booked") btn("סימון כצולמו", "btn--primary", function () { action(l, "shot"); });
    if (s === "shot") btn("סימון כנמסר", "btn--primary", function () { action(l, "delivered"); });
    if (s === "pending" || s === "awaiting_deposit") btn("דחייה", "btn--ghost", function () { action(l, "decline"); });
    if (s === "booked") btn("ביטול ההזמנה", "btn--ghost", function () { if (window.confirm("לבטל את ההזמנה של " + l.names + "?")) action(l, "decline"); });
    if (s === "declined" || s === "expired") btn("החזרה להמתנה", "btn--ghost", function () { action(l, "restore"); });
    btn("מחיקה", "btn--ghost btn--danger", function () { if (window.confirm("למחוק את " + l.names + " לגמרי?")) action(l, "delete"); });

    var wa = el.querySelector("[data-wa]");
    messages(l).forEach(function (m) {
      var a = document.createElement("a"); a.className = "btn btn--ghost btn--sm"; a.target = "_blank"; a.rel = "noopener";
      a.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-wa"/></svg>' + esc(m[0]);
      a.href = B.waLink(l.phone, m[1]); wa.appendChild(a);
    });
    var free = document.createElement("a"); free.className = "btn btn--ghost btn--sm"; free.target = "_blank"; free.rel = "noopener";
    free.textContent = "הודעה חופשית"; free.href = B.waLink(l.phone, ""); wa.appendChild(free);
    el.querySelector("[data-copy]").addEventListener("click", function (e) { copy(pageUrl(l), e.target, "העתקה"); });
    var ph = el.querySelector("[data-photos]");
    if (ph) photos(ph, l);
  }

  // ----- תמונות טעימה -----
  function photos(box, l) {
    var grid = box.querySelector(".photos__grid"), note = box.querySelector("[data-pnote]");
    function draw() {
      B.rpc("admin_photos", { p_pass: pass, p_id: l.id }).then(function (list) {
        grid.innerHTML = "";
        (list || []).forEach(function (x) {
          var f = document.createElement("figure");
          f.innerHTML = '<img alt="" /><button type="button" aria-label="מחיקה">×</button>';
          f.querySelector("img").src = x.data;
          f.querySelector("button").addEventListener("click", function () {
            if (!window.confirm("למחוק את התמונה מהדף של הזוג?")) return;
            B.rpc("admin_photo_delete", { p_pass: pass, p_photo: x.id }).then(draw).catch(function (e) { note.textContent = e.message; });
          });
          grid.appendChild(f);
        });
      }).catch(function (e) { note.textContent = e.message; });
    }
    // מקטינים בטלפון לפני ההעלאה (עד 1800 פיקסלים), כדי שיעלה מהר וייפתח מהר אצל הזוג
    function shrink(file) {
      return new Promise(function (ok, bad) {
        var img = new Image(), u = URL.createObjectURL(file);
        img.onload = function () {
          var k = Math.min(1, 1800 / Math.max(img.width, img.height)), c = document.createElement("canvas");
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
          ok(c.toDataURL("image/jpeg", 0.85));
        };
        img.onerror = function () { bad(new Error("לא הצלחנו לקרוא את התמונה")); };
        img.src = u;
      });
    }
    box.querySelector("input[type=file]").addEventListener("change", function (e) {
      var files = Array.prototype.slice.call(e.target.files || []), n = 0;
      if (!files.length) return;
      note.textContent = "מעלה 0 מתוך " + files.length + "…";
      files.reduce(function (pr, f) {
        return pr.then(function () { return shrink(f); }).then(function (d) {
          return B.rpc("admin_photo_add", { p_pass: pass, p_id: l.id, p_name: f.name.replace(/\.[^.]+$/, "") + ".jpg", p_data: d });
        }).then(function () { note.textContent = "מעלה " + (++n) + " מתוך " + files.length + "…"; });
      }, Promise.resolve()).then(function () { note.textContent = "הועלו ✓ הזוג כבר רואה אותן בדף שלו."; draw(); })
        .catch(function (er) { note.textContent = er.message; draw(); });
      e.target.value = "";
    });
    draw();
  }

  function save(el, l) {
    var d = {};
    el.querySelectorAll("[data-k]").forEach(function (f) { d[f.getAttribute("data-k")] = f.value; });
    B.rpc("admin_lead_save", { p_pass: pass, p_id: l.id, p_data: d }).then(reload).catch(function (e) { err("dashError", e.message); });
  }
  function action(l, a) {
    B.rpc("admin_lead_action", { p_pass: pass, p_id: l.id, p_action: a })
      .then(function () { if (a === "delete") openCard = null; return reload(); })
      .catch(function (e) { err("dashError", e.message); window.scrollTo({ top: 0, behavior: "smooth" }); });
  }

  // ----- המלצות -----
  // זוג כותב בדף האישי → ממתינה → אישור → מופיעה בדף הנחיתה עם תאריך.
  var RV_STATUS = {
    pending: { t: "ממתינה לאישור", c: "pending" },
    approved: { t: "מוצגת באתר", c: "booked" },
    hidden: { t: "מוסתרת", c: "off" }
  };
  var RV_FILTERS = [
    ["pending", "ממתינות לאישור", function (r) { return r.status === "pending"; }],
    ["approved", "מוצגות באתר", function (r) { return r.status === "approved"; }],
    ["hidden", "מוסתרות", function (r) { return r.status === "hidden"; }],
    ["all", "הכול", function () { return true; }]
  ];
  var rv = [], rvFilter = null, rvOpen = null;
  function rvDate(d) { if (!d) return ""; var p = d.split("-"); return +p[2] + "." + +p[1] + "." + p[0]; }
  // ----- הצגה או הסתרה של כל אזור ההמלצות בדף הנחיתה -----
  var rvShow = null;
  function rvShowDraw() {
    var btn = $("rvShowBtn");
    btn.hidden = rvShow === null;
    if (rvShow === null) return;
    $("rvShowState").textContent = rvShow
      ? "האזור מוצג כרגע בדף הנחיתה."
      : "האזור מוסתר כרגע. מי שנכנס לדף הנחיתה לא רואה המלצות בכלל, גם לא את אלה שאישרת. ההמלצות עצמן נשמרות כאן.";
    btn.textContent = rvShow ? "הסתרת אזור ההמלצות מהאתר" : "החזרת אזור ההמלצות לאתר";
    btn.className = "btn btn--sm " + (rvShow ? "btn--ghost" : "btn--primary");
  }
  function rvVisibility(show) {
    var a = { p_pass: pass }; if (show !== undefined) a.p_show = show;
    return B.rpc("admin_reviews_visibility", a).then(function (v) { rvShow = v !== false; rvShowDraw(); });
  }
  $("rvShowBtn").addEventListener("click", function () {
    var b = $("rvShowBtn"), next = !rvShow;
    b.disabled = true; $("rvShowNote").textContent = "";
    rvVisibility(next).then(function () {
      $("rvShowNote").textContent = next ? "האזור חזר לדף הנחיתה ✓" : "האזור הוסתר מדף הנחיתה ✓";
    }).catch(function (e) { $("rvShowNote").textContent = e.message; })
      .then(function () { b.disabled = false; });
  });
  function reviews() {
    rvVisibility().catch(function () {
      $("rvShowState").textContent = "צריך להריץ את עדכון 9 במסד הנתונים כדי להשתמש בכפתור הזה.";
    });
    return B.rpc("admin_reviews", { p_pass: pass }).then(function (list) {
      rv = list || []; rvDraw();
    }).catch(function (e) {
      // אם העדכון של המסד עוד לא הורץ, פשוט לא מציגים
      $("rvList").innerHTML = '<li class="empty">' + esc(e.code ? e.message : "צריך להריץ את עדכון 8 במסד הנתונים כדי להשתמש בהמלצות.") + "</li>";
    });
  }
  function rvDraw() {
    var pend = rv.filter(function (r) { return r.status === "pending"; }).length;
    if (!rvFilter) rvFilter = pend ? "pending" : "all";
    $("rvMenuCount").hidden = !pend; $("rvMenuCount").textContent = pend;
    $("rvAlert").hidden = !pend;
    $("rvAlertText").textContent = pend === 1 ? "המלצה אחת חדשה מחכה לאישור שלך" : pend + " המלצות חדשות מחכות לאישור שלך";
    var tabs = $("rvFilters"); tabs.innerHTML = "";
    RV_FILTERS.forEach(function (f) {
      var n = rv.filter(f[2]).length;
      var b = document.createElement("button"); b.type = "button"; b.className = "tab" + (rvFilter === f[0] ? " is-active" : "");
      b.textContent = f[1] + " (" + n + ")";
      b.addEventListener("click", function () { rvFilter = f[0]; rvDraw(); });
      tabs.appendChild(b);
    });
    var f = RV_FILTERS.filter(function (x) { return x[0] === rvFilter; })[0];
    var L = rv.filter(f[2]), ul = $("rvList"); ul.innerHTML = "";
    if (!L.length) { ul.innerHTML = '<li class="empty">' + (rvFilter === "pending" ? "אין המלצות שמחכות לאישור." : "אין כאן המלצות כרגע.") + "</li>"; return; }
    L.forEach(function (r) { ul.appendChild(rvCard(r)); });
  }
  function rvCard(r) {
    var st = RV_STATUS[r.status] || RV_STATUS.pending;
    var li = document.createElement("li"); li.className = "lcard" + (rvOpen === r.id ? " is-open" : "");
    li.innerHTML =
      '<button type="button" class="lcard__head" aria-expanded="' + (rvOpen === r.id) + '">' +
        '<span class="lcard__names">' + esc(r.names) + "</span>" +
        '<span class="lcard__badges"><span class="badge badge--' + st.c + '">' + st.t + "</span></span>" +
        '<span class="lcard__when">' + esc(rvDate(r.date)) + " · " + (r.source === "whatsapp" ? "הוספת מוואטסאפ" : "נכתבה בדף האישי") + "</span>" +
      "</button>" +
      '<p class="rv__text">' + esc(r.text) + "</p>" +
      '<div class="lcard__body"></div>';
    li.querySelector(".lcard__head").addEventListener("click", function () { rvOpen = rvOpen === r.id ? null : r.id; rvDraw(); });
    var body = li.querySelector(".lcard__body");
    if (rvOpen === r.id) {
      body.innerHTML =
        '<div class="fields lfields">' +
          '<label class="field"><span>השמות באתר</span><input data-r="names" maxlength="80" /></label>' +
          '<label class="field"><span>סוג הצילום</span><input data-r="what" maxlength="60" /></label>' +
          '<label class="field"><span>תאריך שמוצג באתר</span><input data-r="date" type="date" /></label>' +
          '<label class="field field--wide"><span>ההמלצה <em>(אפשר לתקן שגיאות כתיב)</em></span><textarea data-r="text" rows="5" maxlength="2000"></textarea></label>' +
        "</div>" +
        '<div class="admin__actions"></div>';
      body.querySelector('[data-r="names"]').value = r.names || "";
      body.querySelector('[data-r="what"]').value = r.what || "";
      body.querySelector('[data-r="date"]').value = r.date || "";
      body.querySelector('[data-r="text"]').value = r.text || "";
    } else body.innerHTML = '<div class="admin__actions"></div>';
    var act = body.querySelector(".admin__actions");
    function btn(text, cls, fn) { var x = document.createElement("button"); x.type = "button"; x.className = "btn btn--sm " + cls; x.textContent = text; x.onclick = fn; act.appendChild(x); }
    function vals(status) {
      var g = function (k) { var el = body.querySelector('[data-r="' + k + '"]'); return el ? el.value : r[k]; };
      return { p_pass: pass, p_id: r.id, p_lead: r.lead_id || null, p_names: g("names"), p_what: g("what"), p_text: g("text"), p_date: g("date") || r.date, p_status: status };
    }
    function saveAs(status) {
      B.rpc("admin_review_save", vals(status)).then(function () { rvOpen = null; return reviews(); })
        .catch(function (e) { err("dashError", e.message); window.scrollTo({ top: 0, behavior: "smooth" }); });
    }
    if (r.status !== "approved") btn("אישור והצגה באתר", "btn--primary", function () { saveAs("approved"); });
    if (rvOpen === r.id) btn("שמירה", r.status === "approved" ? "btn--primary" : "btn--ghost", function () { saveAs(r.status); });
    else btn("עריכה", "btn--ghost", function () { rvOpen = r.id; rvDraw(); });
    if (r.status === "approved") btn("הסתרה מהאתר", "btn--ghost", function () { saveAs("hidden"); });
    if (r.status === "pending") btn("לא להציג", "btn--ghost", function () { saveAs("hidden"); });
    btn("מחיקה", "btn--ghost btn--danger", function () {
      if (!window.confirm("למחוק את ההמלצה של " + r.names + "?")) return;
      B.rpc("admin_review_action", { p_pass: pass, p_id: r.id, p_action: "delete" }).then(reviews)
        .catch(function (e) { err("dashError", e.message); });
    });
    return li;
  }
  // סוג הצילום לפי הסיבה מהשאלון (כמו במסד הנתונים)
  var RV_WHAT = { "לפני חתונה": "בוק לפני חתונה", "יום נישואין": "בוק יום נישואין", "הריון": "בוק הריון", "במתנה": "בוק זוגי במתנה" };
  function rvLeads() {
    var sel = $("rvLead"), cur = sel.value;
    sel.innerHTML = '<option value="">בלי לקשר לזוג מהרשימה</option>';
    var L = (data.leads || []).slice().sort(function (a, b) {
      var sa = ["shot", "delivered"].indexOf(a.status) > -1 ? 0 : 1, sb = ["shot", "delivered"].indexOf(b.status) > -1 ? 0 : 1;
      return sa - sb || String(b.day || b.created_at || "").localeCompare(String(a.day || a.created_at || ""));
    });
    L.forEach(function (l) {
      var o = document.createElement("option"); o.value = l.id;
      o.textContent = l.names + (l.day ? " · " + B.shortDate(l.day) : "") + (["shot", "delivered"].indexOf(l.status) > -1 ? " · צולמו" : "");
      sel.appendChild(o);
    });
    sel.value = cur;
    if (!$("rvDate").value) $("rvDate").value = today;
  }
  $("rvLead").addEventListener("change", function () {
    var l = (data.leads || []).filter(function (x) { return x.id === $("rvLead").value; })[0];
    if (!l) return;
    $("rvNames").value = l.names || "";
    $("rvWhat").value = RV_WHAT[l.occasion] || "בוק זוגי";
  });
  $("rvForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var b = $("rvAdd"), pub = $("rvPublish").checked;
    b.disabled = true; $("rvNote").textContent = "";
    B.rpc("admin_review_save", {
      p_pass: pass, p_id: null, p_lead: $("rvLead").value || null, p_names: $("rvNames").value,
      p_what: $("rvWhat").value, p_text: $("rvText").value, p_date: $("rvDate").value || today,
      p_status: pub ? "approved" : "pending"
    }).then(function () {
      $("rvForm").reset(); $("rvPublish").checked = true; $("rvDate").value = today;
      $("rvNote").textContent = pub ? "נוספה ✓ היא כבר מופיעה בדף הנחיתה." : "נשמרה ✓ מחכה לאישור ברשימה למעלה.";
      rvFilter = pub ? "approved" : "pending";
      return reviews();
    }).catch(function (e) { $("rvNote").textContent = e.message; })
      .then(function () { b.disabled = false; });
  });
  $("rvAlertBtn").addEventListener("click", function () { rvFilter = "pending"; go("reviews"); rvDraw(); });

  // ----- סטטיסטיקות -----
  var SRC = { instagram: "אינסטגרם", whatsapp: "וואטסאפ", facebook: "פייסבוק", tiktok: "טיקטוק", google: "גוגל", direct: "ישירות", other: "אחר" };
  document.querySelectorAll("#stRange [data-days]").forEach(function (b) {
    b.addEventListener("click", function () {
      statDays = +b.getAttribute("data-days");
      document.querySelectorAll("#stRange [data-days]").forEach(function (x) { x.classList.toggle("is-active", x === b); });
      stats();
    });
  });
  function pct(a, b) { return b ? Math.round(a / b * 100) + "%" : ""; }
  function stats() {
    var box = $("stBody");
    B.rpc("admin_stats", { p_pass: pass, p_days: statDays }).then(function (r) {
      var hadSince = !!trackingSince;
      trackingSince = r.tracking_since || null;
      if (!hadSince && trackingSince) { kpis(); filters(); list(); }
      var f = r.funnel || {}, ld = r.leads || {}, src = r.sources || [], daily = r.daily || [];
      var ig = (src.filter(function (x) { return x.source === "instagram"; })[0] || {}).n || 0;
      var srcTotal = src.reduce(function (a, x) { return a + x.n; }, 0);

      var kp = [
        [f.visit || 0, "כניסות לדף"],
        [ig, "הגיעו מאינסטגרם"],
        [ld.total || 0, "מילאו את השאלון"],
        [ld.summary || 0, "שלחו לך סיכום"]
      ];
      var steps = [
        ["נכנסו לדף הנחיתה", f.visit || 0],
        ["פתחו את השאלון", f.quiz_open || 0],
        ["התחילו למלא", f.quiz_start || 0],
        ["סיימו את השאלון", f.quiz_done || 0],
        ["שלחו לך את הסיכום בוואטסאפ", f.summary_sent || 0],
        ["ביקשו תאריך", ld.requested || 0, true],
        ["שילמו מקדמה", ld.paid || 0, true]
      ];
      var max = Math.max.apply(null, steps.map(function (x) { return x[1]; }).concat([1]));
      var html = '<div class="st-kpis">' + kp.map(function (k) {
        return '<div class="st-kpi"><strong>' + k[0] + "</strong><span>" + k[1] + "</span></div>";
      }).join("") + "</div>";

      html += '<h3 class="st-sub">המסלול של הזוגות</h3><ol class="funnel">' + steps.map(function (x, i) {
        var prev = i ? steps[i - 1][1] : 0;
        return '<li' + (x[2] ? ' class="is-db"' : "") + "><span>" + esc(x[0]) + '</span><span class="funnel__n">' + x[1] +
          (i && prev ? "<em>(" + pct(x[1], prev) + " מהשלב הקודם)</em>" : "") + "</span>" +
          '<span class="funnel__bar"><i style="width:' + (x[1] / max * 100) + '%"></i></span></li>';
      }).join("") + "</ol>";

      html += '<h3 class="st-sub">מאיפה הגיעו</h3>' + (src.length
        ? '<div class="st-src">' + src.map(function (x) {
            return "<span>" + esc(SRC[x.source] || x.source) + " <b>" + x.n + "</b> · " + pct(x.n, srcTotal) + "</span>";
          }).join("") + "</div>"
        : '<p class="admin__hint">עוד אין כניסות בתקופה הזאת.</p>');

      var dmax = Math.max.apply(null, daily.map(function (d) { return d.visits; }).concat([1]));
      html += '<h3 class="st-sub">כניסות לפי יום</h3><div class="st-days" role="img" aria-label="כניסות לדף לפי יום">' +
        daily.map(function (d) {
          var t = B.shortDate(d.day) + ": " + d.visits + " כניסות" + (d.leads ? ", " + d.leads + " שאלונים" : "");
          return '<i class="' + (d.leads ? "has-lead" : "") + '" style="height:' + (d.visits / dmax * 100) + '%" title="' + esc(t) + '"></i>';
        }).join("") + "</div>" +
        (daily.length ? '<div class="st-days-legend"><span>' + esc(B.shortDate(daily[0].day)) + "</span><span>היום</span></div>" : "") +
        '<p class="st-note">עמודה כהה = יום שבו מילאו שאלון.</p>';

      var ns = (data.leads || []).filter(noSend).length;
      if (ns) html += '<div class="st-alert"><span>' + ns + (ns === 1 ? " זוג מילא" : " זוגות מילאו") +
        ' את השאלון ולא שלחו לך את הסיכום. כדאי לכתוב להם בעצמך.</span><button type="button" class="btn btn--ghost btn--sm" data-nosend>להצגה</button></div>';

      if (trackingSince && new Date(trackingSince) > new Date(Date.now() - statDays * 86400000))
        html += '<p class="st-note">המעקב התחיל ב-' + esc(new Date(trackingSince).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" })) +
          ", ולכן אין נתונים על כניסות לפני כן. \"ביקשו תאריך\" ו\"שילמו מקדמה\" נספרים מכל השאלונים שהגיעו בתקופה.</p>";
      else html += '<p class="st-note">"ביקשו תאריך" ו"שילמו מקדמה" נספרים מהשאלונים שהגיעו בתקופה.</p>';

      box.innerHTML = html;
      var nb = box.querySelector("[data-nosend]");
      if (nb) nb.addEventListener("click", function () { filter = "nosend"; filters(); list(); $("leadList").scrollIntoView({ behavior: "smooth", block: "start" }); });
    }).catch(function () {
      box.innerHTML = '<p class="admin__hint">הסטטיסטיקות עוד לא זמינות. הן יופיעו אחרי שהעדכון יופעל במסד הנתונים.</p>';
    });
  }

  // ----- הגדרות: יומן, התראות, הודעת פתיחה -----
  function calUrl() { return location.host + "/api/calendar?key=" + encodeURIComponent(data.settings.cal_key || ""); }
  function settings() {
    var st = data.settings || {};
    $("calSub").href = "webcal://" + calUrl();
    $("ntOff").hidden = !!st.ntfy_topic; $("ntSetup").hidden = !st.ntfy_topic;
    $("ntTopic").textContent = st.ntfy_topic || "";
    $("greetText").value =
      "היי, כאן אורי\n" +
      "תודה שכתבתם! אני צלם בוקים זוגיים, וכיף להכיר.\n" +
      "אחזור אליכם אישית בהקדם.\n" +
      "ואם עוד לא מילאתם את השאלון, זה לוקח דקה, ובסוף מקבלים דף הזמנה עם הערבים הפנויים:\n" + helloUrl;
  }
  $("calCopy").addEventListener("click", function () { copy("webcal://" + calUrl(), $("calCopy"), "העתקת הקישור"); });
  $("calRotate").addEventListener("click", function () {
    if (!window.confirm("להחליף את מפתח היומן? הקישור הישן יפסיק לעבוד, ותצטרך להירשם מחדש.")) return;
    saveSettings(data.settings.ntfy_topic, true).then(function () { $("calNote").textContent = "המפתח הוחלף. צריך להוסיף את היומן מחדש."; });
  });
  function saveSettings(topic, rotate) {
    return B.rpc("admin_settings_save", { p_pass: pass, p_ntfy_topic: topic || "", p_rotate_cal: !!rotate })
      .then(function (s2) { data.settings.cal_key = s2.cal_key; data.settings.ntfy_topic = s2.ntfy_topic; settings(); })
      .catch(function (e) { err("dashError", e.message); });
  }
  function randTopic() {
    var a = new Uint8Array(10); (window.crypto || window.msCrypto).getRandomValues(a);
    return "turgi-" + Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }
  $("ntOn").addEventListener("click", function () { saveSettings(randTopic(), false); });
  $("ntOffBtn").addEventListener("click", function () { if (window.confirm("לכבות את ההתראות?")) saveSettings("", false); });
  $("ntCopy").addEventListener("click", function () { copy(data.settings.ntfy_topic, $("ntCopy"), "העתקת שם הערוץ"); });
  $("ntTest").addEventListener("click", function () {
    B.rpc("admin_test_notify", { p_pass: pass }).then(function () { $("ntNote").textContent = "שלחתי התראת בדיקה. היא אמורה להגיע תוך כמה שניות."; })
      .catch(function (e) { $("ntNote").textContent = e.message; });
  });
  $("greetCopy").addEventListener("click", function () { copy($("greetText").value, $("greetCopy"), "העתקת הנוסח"); });

  // ----- מחירים, הנחות וביט -----
  // הכול נשמר במסד, והמחיר הסופי של כל זוג מחושב שם (לא בדפדפן של הזוג).
  var pr = null;
  function pricing() {
    if (pr && pr.loaded) return;
    pr = { loaded: false };
    B.rpc("admin_pricing", { p_pass: pass }).then(function (res) {
      pr = res || {}; pr.loaded = true;
      prPackages(); prSettings(); prCodes();
    }).catch(function () {
      pr = null;
      $("prPkgs").innerHTML = '<p class="admin__hint">המחירים וההנחות יופיעו כאן אחרי שהעדכון יופעל במסד הנתונים.</p>';
    });
  }
  function prPackages() {
    var box = $("prPkgs"); box.innerHTML = "";
    (pr.packages || []).forEach(function (p) {
      var f = document.createElement("fieldset"); f.className = "pr-pkg"; f.setAttribute("data-id", p.id);
      f.innerHTML =
        '<legend></legend>' +
        '<div class="fields lfields">' +
          '<label class="field"><span>שם החבילה</span><input type="text" data-f="name" maxlength="60" /></label>' +
          '<label class="field"><span>מחיר (₪)</span><input type="number" data-f="price" min="0" max="100000" step="1" inputmode="numeric" /></label>' +
          '<label class="field field--wide"><span>משפט קצר מתחת לשם <em>(לא חובה)</em></span><input type="text" data-f="tagline" maxlength="200" /></label>' +
          '<label class="field field--wide"><span>מה כלול <em>(כל שורה = פריט ברשימה)</em></span><textarea data-f="features" rows="4"></textarea></label>' +
          '<label class="field field--wide"><span>למה אני ממליץ עליה <em>(מופיע כשזו החבילה שמומלצת לזוג)</em></span><textarea data-f="reason" rows="2" maxlength="600"></textarea></label>' +
        "</div>";
      f.querySelector("legend").textContent = p.id === "premium" ? "חבילה 2" : "חבילה 1";
      f.querySelector('[data-f="name"]').value = p.name || "";
      f.querySelector('[data-f="price"]').value = p.price;
      f.querySelector('[data-f="tagline"]').value = p.tagline || "";
      f.querySelector('[data-f="features"]').value = (p.features || []).join("\n");
      f.querySelector('[data-f="reason"]').value = p.reason || "";
      f.addEventListener("input", function () { $("prPkgSave").disabled = false; $("prPkgNote").textContent = ""; prSaleEx(); });
      box.appendChild(f);
    });
    prSaleEx();
  }
  function prRead() {
    return Array.prototype.map.call(document.querySelectorAll("#prPkgs .pr-pkg"), function (f) {
      var g = function (k) { return f.querySelector('[data-f="' + k + '"]').value; };
      return { id: f.getAttribute("data-id"), name: g("name").trim(), price: g("price").trim(), tagline: g("tagline").trim(),
        features: g("features").split("\n").map(function (x) { return x.trim(); }).filter(Boolean), reason: g("reason").trim() };
    });
  }
  $("prPkgSave").addEventListener("click", function () {
    var items = prRead();
    var bad = items.filter(function (p) { return !p.name || !/^\d{1,6}$/.test(p.price); })[0];
    if (bad) { $("prPkgNote").textContent = "לכל חבילה צריך שם ומחיר במספרים שלמים."; return; }
    $("prPkgSave").disabled = true; $("prPkgNote").textContent = "שומר…";
    B.rpc("admin_packages_save", { p_pass: pass, p_packages: items }).then(function (saved) {
      pr.packages = saved; B.setPackages(saved); data.packages = saved;
      $("prPkgNote").textContent = "נשמר ✓ כבר מופיע בדפי ההזמנה.";
      list(); prSaleEx();
    }).catch(function (e) { $("prPkgSave").disabled = false; $("prPkgNote").textContent = e.message; });
  });
  function prSettings() {
    var st = pr.settings || {};
    $("prSale").value = st.sale_percent || 0;
    $("prBitPhone").value = st.bit_phone ? B.phonePretty(st.bit_phone) : "";
    $("prBitName").value = st.bit_name || "";
    prSaleEx();
  }
  // דוגמה חיה: איך ההנחה הכללית נראית על כל חבילה
  function prSaleEx() {
    var pct = parseInt($("prSale").value, 10) || 0, pk = document.querySelector("#prPkgs .pr-pkg") ? prRead() : (pr && pr.packages) || [];
    $("prSaleEx").textContent = pct > 0 && pct <= 90
      ? "ככה זה ייראה: " + pk.map(function (p) { var n = parseInt(p.price, 10) || 0; return p.name + " " + B.money(n) + " ← " + B.money(Math.round(n * (100 - pct) / 100)); }).join(" · ")
      : "כרגע בלי הנחה כללית.";
  }
  $("prSale").addEventListener("input", prSaleEx);
  function prSaveSettings(noteId) {
    var sale = parseInt($("prSale").value, 10);
    if (isNaN(sale) || sale < 0 || sale > 90) { $(noteId).textContent = "ההנחה הכללית צריכה להיות בין 0 ל-90 אחוז."; return; }
    $(noteId).textContent = "שומר…";
    B.rpc("admin_pricing_save", { p_pass: pass, p_sale: sale, p_bit_phone: $("prBitPhone").value, p_bit_name: $("prBitName").value })
      .then(function () {
        pr.settings = { sale_percent: sale, bit_phone: $("prBitPhone").value.replace(/\D/g, "").replace(/^972/, "0") || null, bit_name: $("prBitName").value.trim() };
        prSettings(); $(noteId).textContent = "נשמר ✓";
      })
      .catch(function (e) { $(noteId).textContent = e.message; });
  }
  $("prSaleSave").addEventListener("click", function () { prSaveSettings("prSaleNote"); });
  $("prBitSave").addEventListener("click", function () { prSaveSettings("prBitNote"); });

  function prCodes() {
    var ul = $("prCodes"); ul.innerHTML = "";
    var codes = pr.codes || [];
    if (!codes.length) { ul.innerHTML = '<li class="empty">עוד אין קודים. אפשר להוסיף למטה.</li>'; return; }
    codes.forEach(function (c) {
      var li = document.createElement("li"); li.className = "pr-code" + (c.active ? "" : " is-off");
      var bits = [c.percent + "% הנחה", "נוצל " + c.uses + (c.max_uses ? " מתוך " + c.max_uses : " פעמים")];
      if (c.expires_on) bits.push("בתוקף עד " + B.shortDate(c.expires_on));
      if (!c.active) bits.push("מושבת");
      li.innerHTML = '<div class="pr-code__main"><bdi dir="ltr" class="pr-code__code"></bdi><span class="pr-code__meta"></span><span class="pr-code__note"></span></div>' +
        '<div class="admin__actions pr-code__act"></div>';
      li.querySelector(".pr-code__code").textContent = c.code;
      li.querySelector(".pr-code__meta").textContent = bits.join(" · ");
      li.querySelector(".pr-code__note").textContent = c.note || "";
      var act = li.querySelector(".pr-code__act");
      function b(t, cls, fn) { var x = document.createElement("button"); x.type = "button"; x.className = "btn btn--sm " + cls; x.textContent = t; x.onclick = fn; act.appendChild(x); }
      b("העתקה", "btn--ghost", function (ev) { B.copyText(c.code, ev.currentTarget); });
      b(c.active ? "השבתה" : "הפעלה", "btn--ghost", function () { prCodeSave(c, !c.active); });
      b("עריכה", "btn--ghost", function () {
        $("pcCode").value = c.code; $("pcPct").value = c.percent; $("pcMax").value = c.max_uses || "";
        $("pcExp").value = c.expires_on || ""; $("pcNote").value = c.note || ""; $("pcCode").focus();
        $("pcAdd").textContent = "שמירת הקוד";
      });
      b("מחיקה", "btn--ghost btn--danger", function () {
        if (!window.confirm("למחוק את הקוד " + c.code + "? זוגות ששלחו כבר בקשה איתו שומרים את ההנחה.")) return;
        B.rpc("admin_code_delete", { p_pass: pass, p_code: c.code }).then(prReload).catch(function (e) { $("pcNote2").textContent = e.message; });
      });
      ul.appendChild(li);
    });
  }
  function prReload() { pr = null; pricing(); }
  function prCodeSave(c, active) {
    return B.rpc("admin_code_save", { p_pass: pass, p_code: c.code, p_percent: c.percent, p_max_uses: c.max_uses || null,
      p_expires: c.expires_on || null, p_note: c.note || null, p_active: active }).then(prReload)
      .catch(function (e) { $("pcNote2").textContent = e.message; });
  }
  $("pcCode").addEventListener("input", function () { this.value = this.value.toUpperCase().replace(/\s/g, ""); });
  $("prCodeForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var code = $("pcCode").value.trim().toUpperCase(), pct = parseInt($("pcPct").value, 10), max = parseInt($("pcMax").value, 10);
    if (!/^[A-Z0-9_-]{3,20}$/.test(code)) { $("pcNote2").textContent = "קוד: 3 עד 20 תווים, אותיות באנגלית, מספרים, מקף או קו תחתון."; return; }
    if (!(pct >= 1 && pct <= 90)) { $("pcNote2").textContent = "אחוז ההנחה צריך להיות בין 1 ל-90."; return; }
    var exists = (pr && pr.codes || []).filter(function (c) { return c.code === code; })[0];
    $("pcNote2").textContent = "שומר…";
    B.rpc("admin_code_save", { p_pass: pass, p_code: code, p_percent: pct, p_max_uses: max > 0 ? max : null,
      p_expires: $("pcExp").value || null, p_note: $("pcNote").value.trim() || null, p_active: exists ? exists.active : true })
      .then(function () {
        $("prCodeForm").reset(); $("pcAdd").textContent = "הוספת הקוד";
        $("pcNote2").textContent = exists ? "הקוד עודכן ✓" : "הקוד נוסף ✓ אפשר לשלוח אותו לזוגות.";
        prReload();
      })
      .catch(function (e) { $("pcNote2").textContent = e.message; });
  });

  // ----- סיסמה -----
  $("pwForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var np = $("newPass").value;
    B.rpc("admin_change_password", { p_pass: pass, p_new: np }).then(function () {
      pass = np; store(np); $("newPass").value = ""; $("pwNote").textContent = "הסיסמה עודכנה ✓";
    }).catch(function (e) { $("pwNote").textContent = e.message; });
  });
})();
