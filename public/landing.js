
(function () {
  "use strict";

  /* =====================================================
     CONFIG — the 5MinQuote worker's API base. Every visit to this
     shared landing page (any lead source — Website, NextDoor,
     Google, Facebook/IG, TikTok...) talks to the same worker.
  ===================================================== */
  var WORKER_BASE = "https://guttermaxx-5minquote-worker.vercel.app";
  var LEAD_CAPTURE_URL   = WORKER_BASE + "/api/lead-capture";
  var ADDRESS_LOOKUP_URL = WORKER_BASE + "/api/address-lookup";
  var OTP_SEND_URL       = WORKER_BASE + "/api/otp-send";
  var OTP_VERIFY_URL     = WORKER_BASE + "/api/otp-verify";
  var QUOTE_START_URL    = WORKER_BASE + "/api/quote-start";
  var QUOTE_STATUS_URL   = WORKER_BASE + "/api/quote-status";
  var MANUAL_REVIEW_URL  = WORKER_BASE + "/api/manual-review";
  var QUOTE_VIEWED_URL   = WORKER_BASE + "/api/quote-viewed";
  var FUNNEL_EVENT_URL   = WORKER_BASE + "/api/funnel-event";

  // Pre-launch / QA only: ?testkey=... on the page URL is remembered for
  // this tab and sent to address-lookup + quote-start, where the worker
  // skips the 2-per-6-months limit ONLY if it exactly matches the
  // RATE_LIMIT_TEST_KEY env var (unset = no effect). Customers never have it.
  var TEST_KEY = (function () {
    try {
      var k = new URLSearchParams(window.location.search).get("testkey");
      if (k) sessionStorage.setItem("gm_testkey", k);
      return sessionStorage.getItem("gm_testkey") || "";
    } catch (e) { return ""; }
  })();

  /* ---------- Meta Pixel (browser half of Conversions API) ----------
     The worker picks the territory's Pixel and returns its ID + an event_id
     with quote-start; the browser fires the same Lead with that event_id so
     Meta counts it once. fbc (ad click) and fbp (browser id) are kept in
     first-party cookies so the server event matches too. */
  function readCookie(name) {
    var m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : "";
  }
  function writeCookie(name, value) {
    document.cookie = name + "=" + encodeURIComponent(value) + "; Max-Age=7776000; Path=/; SameSite=Lax; Secure";
  }
  (function initMetaCookies() {
    try {
      var fbclid = new URLSearchParams(window.location.search).get("fbclid");
      if (fbclid) writeCookie("_fbc", "fb.1." + Date.now() + "." + fbclid);
      if (!readCookie("_fbp")) writeCookie("_fbp", "fb.1." + Date.now() + "." + Math.floor(Math.random() * 1e10));
    } catch (e) {}
  })();
  /* ---------- Google Ads conversion (YouTube / Google campaigns) ----------
     Fires the "Quote Form Submit" lead conversion in Google Ads AW-17540216052 when
     quote-start succeeds (same moment the Meta Lead fires). Google only
     credits it to a campaign if the visitor came from a Google/YouTube ad,
     so organic, Nextdoor and TikTok leads are not counted as ad leads.
     transaction_id = submission_id so a refresh never double-counts. */
  function googleAdsTrackLead(submissionId) {
    try {
      if (typeof window.gtag !== "function") return;
      window.gtag("event", "conversion", {
        send_to: "AW-17540216052/BtrJCPjYzJIcEPTp6atB",
        transaction_id: submissionId ? String(submissionId) : ""
      });
    } catch (e) { console.error("[gads] conversion failed", e); }
  }
  var metaInited = {};
  function metaPixel(pixelId, pageViewEventId) {
    if (!window.fbq) {
      var n = window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
      if (!window._fbq) window._fbq = n;
      n.push = n; n.loaded = true; n.version = "2.0"; n.queue = [];
      var t = document.createElement("script"); t.async = true;
      t.src = "https://connect.facebook.net/en_US/fbevents.js";
      document.head.appendChild(t);
    }
    if (!metaInited[pixelId]) {
      metaInited[pixelId] = true;
      window.fbq("init", String(pixelId));
      // Same event id as the worker's server-side PageView, so Meta counts it once.
      if (pageViewEventId) window.fbq("track", "PageView", {}, { eventID: String(pageViewEventId) });
      else window.fbq("track", "PageView");
    }
  }

  /* ---------- First-party funnel tracking (owner, Nov 17 2026) ----------
     One tiny beacon per step so we can see where visitors drop off:
     page_view -> form_start -> form_submit -> risk_pass | code_shown -> verified -> estimate.
     Sent as text/plain so the browser never needs a CORS preflight.
     Never blocks or breaks the page. */
  var FUNNEL = (function () {
    var q = new URLSearchParams(window.location.search);
    var sid = "";
    try { sid = sessionStorage.getItem("gm_sid") || ""; } catch (e) {}
    if (!sid) {
      sid = (Date.now().toString(36) + Math.random().toString(36).slice(2, 12)).replace(/[^a-z0-9]/g, "");
      try { sessionStorage.setItem("gm_sid", sid); } catch (e) {}
    }
    var ua = navigator.userAgent || "";
    var inApp = /Instagram/i.test(ua) ? "instagram" : (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua) ? "facebook" : (/musical_ly|BytedanceWebview|TikTok/i.test(ua) ? "tiktok" : null));
    return {
      sid: sid,
      utm: { source: q.get("utm_source") || "", campaign: q.get("utm_campaign") || "", content: q.get("utm_content") || "" },
      click_id: q.get("fbclid") ? "fbclid" : (q.get("ttclid") ? "ttclid" : (q.get("gclid") ? "gclid" : null)),
      device: /Mobi|Android|iPhone|iPad/i.test(ua) ? "mobile" : "desktop",
      in_app: inApp,
      sent: {}
    };
  })();
  function funnelBody(event, extra) {
    return JSON.stringify(Object.assign({
      event: event, sid: FUNNEL.sid, utm: FUNNEL.utm, click_id: FUNNEL.click_id,
      device: FUNNEL.device, in_app: FUNNEL.in_app,
      ms: Math.round((window.performance && performance.now()) || 0)
    }, extra || {}));
  }
  function trackStep(event, extra) {
    try {
      // form_invalid can repeat (each failed tap), capped at 5 per tab.
      if (event === "form_invalid") {
        FUNNEL.invalidCount = (FUNNEL.invalidCount || 0) + 1;
        if (FUNNEL.invalidCount > 5) return;
      } else if (event !== "estimate" && FUNNEL.sent[event]) return;   // once per tab
      FUNNEL.sent[event] = true;
      var body = funnelBody(event, extra);
      if (navigator.sendBeacon && navigator.sendBeacon(FUNNEL_EVENT_URL, new Blob([body], { type: "text/plain" }))) return;
      fetch(FUNNEL_EVENT_URL, { method: "POST", headers: { "Content-Type": "text/plain" }, body: body, keepalive: true }).catch(function () {});
    } catch (e) {}
  }
  // Page view: our own count + Meta PageView (server + browser, deduped).
  (function trackPageView() {
    try {
      FUNNEL.sent.page_view = true;
      fetch(FUNNEL_EVENT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: funnelBody("page_view", { url: window.location.href.slice(0, 1000), fbc: readCookie("_fbc") || undefined, fbp: readCookie("_fbp") || undefined }),
        keepalive: true
      }).then(function (res) { return res.status === 200 ? res.json() : null; })
        .then(function (b) { if (b && b.meta_pixel_id) metaPixel(String(b.meta_pixel_id), b.meta_event_id); })
        .catch(function () {});
    } catch (e) {}
  })();

  /* ---------- Load the bot check + device id only when needed ----------
     Turnstile and FingerprintJS used to load with the page and slow it down.
     Now they load the moment someone starts the form (or 3s after the page
     finishes loading), well before GET MY ESTIMATE is tapped. */
  var securityLoaded = false;
  function loadSecurityScripts() {
    if (securityLoaded) return;
    securityLoaded = true;
    ["https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
     "https://cdn.jsdelivr.net/npm/@fingerprintjs/fingerprintjs@3/dist/fp.min.js"].forEach(function (src) {
      var el = document.createElement("script"); el.src = src; el.async = true; document.head.appendChild(el);
    });
  }
  if (document.readyState === "complete") setTimeout(loadSecurityScripts, 3000);
  else window.addEventListener("load", function () { setTimeout(loadSecurityScripts, 3000); });
  function metaTrackLead(pixelId, eventId) {
    if (!pixelId || !eventId) return;
    try {
      metaPixel(String(pixelId));
      window.fbq("track", "Lead", {}, { eventID: String(eventId) });
    } catch (e) { console.error("[meta] pixel failed", e); }
  }
  // Browser half of "PriceViewed" (customer reached the Price Rollout slide).
  // The worker sends the server half and returns the pixel + event_id only on
  // the first view, so Meta counts each customer once.
  function metaTrackPriceViewed(pixelId, eventId) {
    if (!pixelId || !eventId) return;
    try {
      metaPixel(String(pixelId));
      window.fbq("trackCustom", "PriceViewed", { content_name: "Price Rollout" }, { eventID: String(eventId) });
    } catch (e) { console.error("[meta] pixel failed", e); }
  }

  // Customer deck (built from the reviewed deck; see public/deck/).
  var DECK_URL = "/deck/player.html";

  // Cloudflare Turnstile — invisible bot check. Site key is public by
  // design (safe to ship in client code); the paired secret key lives only
  // in the worker's server-side environment and is never exposed here.
  var TURNSTILE_SITE_KEY = "0x4AAAAAAEqqo6c6nQmUc4d-";

  var $  = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;


  /* =====================================================
     LEAD SOURCE
     This one landing page serves every ad/referral channel.
     Read ?lead_source= (falls back to ?utm_source=) so campaign
     links can tag which channel drove the visit — e.g.
     ?lead_source=nextdoor for the NextDoor campaign. The worker
     resolves the tag, GHL label, and any calendar override; this
     page only needs to pass the raw key through untouched.
  ===================================================== */
  // ---------------------------------------------------------------------
  // Lead-source detection, in priority order:
  //
  //   1. Explicit ?lead_source= or ?utm_source= — always wins when present.
  //      This is the only way to get exact channel keys that share a
  //      platform (google vs google_lsa vs youtube all live on Google's
  //      infrastructure and cannot be told apart by click-id alone — see
  //      note below).
  //   2. Ad-platform auto-tagging click IDs. These are appended by the ad
  //      platform itself to every click-through URL with ZERO campaign
  //      configuration required, so they cover us before any explicit
  //      ?lead_source= links are ever set up:
  //        fbclid   -> Meta (Facebook/Instagram) auto-appends on every
  //                    click from the FB/IG apps, paid or organic.
  //        ttclid   -> TikTok Ads click identifier.
  //        msclkid  -> Microsoft/Bing Ads click identifier.
  //        gclid / gclsrc -> Google Ads auto-tagging. IMPORTANT LIMIT:
  //                    Google does not expose a click-id that tells Search,
  //                    Display, YouTube, and Local Services Ads apart from
  //                    each other — gclid alone can only prove "some Google
  //                    ad product," so it resolves to the generic "google"
  //                    bucket. To land in "google_lsa" or "youtube"
  //                    specifically, that campaign's destination URL still
  //                    needs an explicit ?lead_source= value.
  //   3. document.referrer domain — last-resort fallback for cases with no
  //      click-id at all (some in-app browsers strip query params, or a
  //      link was shared without one). Same Google caveat applies: a
  //      google.com referrer covers organic search too, so we deliberately
  //      do NOT treat it as a "google" signal here — only referrers unique
  //      to one specific platform (NextDoor, YouTube, TikTok, FB/IG).
  //   4. Falls back to "website" (organic/direct), same as before.
  // ---------------------------------------------------------------------
  function detectLeadSource() {
    try {
      var params = new URLSearchParams(window.location.search);

      var explicit = params.get("lead_source") || params.get("utm_source");
      if (explicit && explicit.trim()) return explicit.trim().toLowerCase();

      if (params.has("fbclid")) return "facebook";
      if (params.has("ttclid")) return "tiktok";
      if (params.has("msclkid")) return "bing";
      if (params.has("gclid") || params.has("gclsrc")) return "google";

      var ref = "";
      try { ref = (document.referrer || "").toLowerCase(); } catch (e) {}
      if (ref) {
        if (ref.indexOf("nextdoor.com") > -1) return "nextdoor";
        if (ref.indexOf("youtube.com") > -1 || ref.indexOf("youtu.be") > -1) return "youtube";
        if (ref.indexOf("tiktok.com") > -1) return "tiktok";
        if (
          ref.indexOf("facebook.com") > -1 ||
          ref.indexOf("l.facebook.com") > -1 ||
          ref.indexOf("instagram.com") > -1
        ) return "facebook";
      }

      return "website";
    } catch (e) {
      return "website";
    }
  }
  var LEAD_SOURCE = detectLeadSource();


  /* =====================================================
     MISSING PHOTOS
     Only real photography is shown. If a file is missing,
     the tile is removed rather than replaced with artwork.
  ===================================================== */
  function tidyGallery() {
    var gallery = $(".gallery");
    var homes = $("#homes");
    if (!gallery || !homes) return;
    if ($$("figure", gallery).length < 2) homes.style.display = "none";
  }

  function dropImage(img) {
    var fig = img.closest("figure");
    if (fig) { fig.remove(); tidyGallery(); return; }
    var frame = img.closest(".frame");
    if (frame) {
      img.remove();
      frame.classList.add("art-only");
      var wrap = frame.closest(".hero-img");
      if (wrap) wrap.classList.add("no-photo");
      return;
    }
    var sys = img.closest(".system-images");
    if (sys) { sys.remove(); var sg = $(".system-grid"); if (sg) sg.style.gridTemplateColumns = "1fr"; }
  }

  $$(".gallery img, .hero-img img, .system-images img").forEach(function (img) {
    img.addEventListener("error", function () { dropImage(img); });
    if (img.complete && img.naturalWidth === 0) dropImage(img);
  });

  // brand assets: hide quietly if the logo file hasn't been copied in yet
  $$(".brand-logo, .watermark, .form-logo").forEach(function (img) {
    img.addEventListener("error", function () { img.style.display = "none"; });
  });


  /* =====================================================
     SCROLL REVEAL
  ===================================================== */
  var revealItems = $$(".reveal");
  if ("IntersectionObserver" in window && !reduceMotion) {
    var revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("show");
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    revealItems.forEach(function (el) { revealObserver.observe(el); });
  } else {
    revealItems.forEach(function (el) { el.classList.add("show"); });
  }


  /* =====================================================
     HEADER, PROGRESS BAR, ACTIVE LINK, MOBILE CTA
  ===================================================== */
  var header = $("#siteHeader");
  var progress = $("#progress");
  var mobileCta = $("#mobileCta");

  function onScroll() {
    var y = window.scrollY;
    header.classList.toggle("scrolled", y > 10);
    var max = document.documentElement.scrollHeight - window.innerHeight;
    progress.style.transform = "scaleX(" + (max > 0 ? y / max : 0) + ")";
    if (!mobileCta.dataset.done) mobileCta.classList.toggle("show", y > 700);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  var navLinks = $$(".links a");
  var sections = navLinks.map(function (a) { return $(a.getAttribute("href")); }).filter(Boolean);
  if ("IntersectionObserver" in window && sections.length) {
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        navLinks.forEach(function (a) {
          a.classList.toggle("active", a.getAttribute("href") === "#" + entry.target.id);
        });
      });
    }, { rootMargin: "-45% 0px -50% 0px" });
    sections.forEach(function (s) { spy.observe(s); });
  }


  /* =====================================================
     MOBILE MENU
  ===================================================== */
  var menuBtn = $("#menuBtn");
  var menu = $("#navLinks");

  function setMenu(open) {
    menu.classList.toggle("open", open);
    menuBtn.setAttribute("aria-expanded", String(open));
    menuBtn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  }
  menuBtn.addEventListener("click", function () {
    setMenu(menuBtn.getAttribute("aria-expanded") !== "true");
  });
  navLinks.forEach(function (link) {
    link.addEventListener("click", function () { setMenu(false); });
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") setMenu(false);
  });


  /* =====================================================
     COUNT-UP STATS
  ===================================================== */
  function animateCount(el) {
    var target = parseInt(el.dataset.count, 10);
    var suffix = el.dataset.suffix || "";
    if (reduceMotion) { el.textContent = target.toLocaleString() + suffix; return; }
    var start = performance.now(), dur = 1400;
    function step(now) {
      var p = Math.min((now - start) / dur, 1);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(target * eased).toLocaleString() + suffix;
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  var counters = $$("[data-count]");
  if ("IntersectionObserver" in window) {
    var countObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          animateCount(entry.target);
          countObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.6 });
    counters.forEach(function (el) { countObserver.observe(el); });
  }


  /* =====================================================
     CROSS-SECTION DEMO TOGGLE
  ===================================================== */
  var demo = $("#demo");
  if (demo) {
    $$(".demo-btn", demo).forEach(function (btn) {
      btn.addEventListener("click", function () {
        demo.dataset.mode = btn.dataset.mode;
        $$(".demo-btn", demo).forEach(function (b) {
          b.setAttribute("aria-pressed", String(b === btn));
        });
      });
    });
  }


  /* =====================================================
     COLOR STUDIO
     (Removed for launch — will be reintroduced later. The
     hidden #colorPreference input still exists in the form
     markup and simply stays empty until this section returns.)
  ===================================================== */


  /* =====================================================
     REVIEW CAROUSEL
  ===================================================== */
  (function () {
    var root = $("#reviewCarousel");
    if (!root) return;

    var track  = $("#carouselTrack");
    var slides = $$(".slide", track);
    var dots   = $$(".dot", $("#carouselDots"));
    var count  = $("#carouselCount");
    var index  = 0;
    var timer  = null;
    var DELAY  = 4200;

    function render() {
      track.style.transform = "translateX(" + (-index * 100) + "%)";
      dots.forEach(function (d, i) { d.setAttribute("aria-selected", String(i === index)); });
      slides.forEach(function (sl, i) { sl.setAttribute("aria-hidden", String(i !== index)); });
      count.textContent = (index + 1) + " / " + slides.length;
    }

    function go(n) { index = (n + slides.length) % slides.length; render(); }

    function play() {
      if (reduceMotion || timer) return;
      timer = setInterval(function () { go(index + 1); }, DELAY);
    }
    function pause() { clearInterval(timer); timer = null; }
    function restart() { pause(); play(); }

    $("#nextReview").addEventListener("click", function () { go(index + 1); restart(); });
    $("#prevReview").addEventListener("click", function () { go(index - 1); restart(); });
    dots.forEach(function (d, i) {
      d.addEventListener("click", function () { go(i); restart(); });
    });

    root.addEventListener("mouseenter", pause);
    root.addEventListener("mouseleave", play);
    root.addEventListener("focusin", pause);
    root.addEventListener("focusout", play);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) pause(); else play();
    });

    root.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight") { go(index + 1); restart(); }
      if (e.key === "ArrowLeft")  { go(index - 1); restart(); }
    });

    var x0 = null;
    root.addEventListener("touchstart", function (e) { x0 = e.touches[0].clientX; pause(); }, { passive: true });
    root.addEventListener("touchend", function (e) {
      if (x0 === null) return;
      var dx = e.changedTouches[0].clientX - x0;
      if (Math.abs(dx) > 45) go(index + (dx < 0 ? 1 : -1));
      x0 = null;
      play();
    });

    render();
    play();
  })();


  /* =====================================================
     GALLERY LIGHTBOX
  ===================================================== */
  var lightbox = $("#lightbox");
  var lightboxImg = $("#lightboxImg");

  $$(".gallery figure").forEach(function (fig) {
    fig.addEventListener("click", function () {
      var img = $("img", fig);
      lightboxImg.src = img.currentSrc || img.src;
      lightboxImg.alt = img.alt;
      lightbox.classList.add("open");
      document.body.style.overflow = "hidden";
    });
  });

  function closeLightbox() {
    if (!lightbox.classList.contains("open")) return;
    lightbox.classList.remove("open");
    document.body.style.overflow = "";
  }
  $("#lightboxClose").addEventListener("click", closeLightbox);
  lightbox.addEventListener("click", function (e) { if (e.target === lightbox) closeLightbox(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeLightbox(); });


  /* =====================================================
     ASSESSMENT FORM
     One shared form feeds all three right-hand choices. The three
     CTA clicks ARE the submit actions — there is no separate
     "submit the form" step before choosing a path.
  ===================================================== */
  var form = $("#assessmentForm");
  var formContainer = $("#formContainer");
  var quoteTransition = $("#quoteTransition");
  var phone = $("#phone");
  var zip = $("#zip");
  var consent = $("#consent");
  var homeownerCertify = $("#homeownerCertify");
  var formStatus = $("#formStatus");
  var formValidationBanner = $("#formValidationBanner");
  var leadData = null;       // last validated snapshot of the shared form
  var pendingRequest = null; // { request_id, territory, zip, address_key, formatted_address, lat, lng } from address-lookup, carried into quote-start
  var attomRetry = null;     // Gate 7 (ATTOM_NOT_FOUND) state: { request_id, submission_id, attempt, max_attempts, final, phone_display, phone_digits }, set once quote-start reports a not-found property
  var activeTracker = null;  // this tab's live submissionTracker (see createSubmissionTracker below) — one per successful quote-start call, never shared or looked up by name/phone/address

  phone.addEventListener("input", function () {
    var d = phone.value.replace(/\D/g, "");
    // Strip a leading US country code ("1") before capping at 10 digits —
    // the placeholder shows "+1 (555) 000-0000", so anyone typing or
    // pasting a leading 1/+1 would otherwise have their real trailing
    // digit silently truncated instead of the country code.
    if (d.length === 11 && d.charAt(0) === "1") d = d.slice(1);
    d = d.slice(0, 10);
    phone.value = d.length > 6 ? "(" + d.slice(0, 3) + ") " + d.slice(3, 6) + "-" + d.slice(6)
                : d.length > 3 ? "(" + d.slice(0, 3) + ") " + d.slice(3)
                : d.length     ? "(" + d
                : "";
  });

  zip.addEventListener("input", function () {
    zip.value = zip.value.replace(/\D/g, "").slice(0, 5);
  });

  /* =====================================================
     ONLINE-QUOTE INVITE (old-prospect campaign)
     go.guttermaxx.com/?i=CODE prefills the form from the person's
     existing GHL contact. They still confirm the checkboxes and go
     through every gate like ad traffic. Their in-home calendar is the
     one they originally came through; Zoom is the 5ME/landing Zoom.
     Normal visitors (no ?i=) are unaffected.
  ===================================================== */
  var INVITE = null;
  var INVITE_CODE = (function () {
    try {
      var c = new URLSearchParams(window.location.search).get("i") || "";
      return /^[A-Za-z0-9]{10}$/.test(c) ? c : "";
    } catch (e) { return ""; }
  })();
  if (INVITE_CODE) {
    fetch(WORKER_BASE + "/api/invite?c=" + encodeURIComponent(INVITE_CODE))
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data || !data.ok) { INVITE_CODE = ""; return; }
        INVITE = data;
        if (data.lead_source) LEAD_SOURCE = data.lead_source;
        var phoneDigits = String(data.phone || "").replace(/\D/g, "");
        var addr = String(data.address || "");
        if (addr && data.city && addr.toLowerCase().indexOf(String(data.city).toLowerCase()) === -1) addr = addr + ", " + data.city;
        var fill = { first_name: data.first_name, last_name: data.last_name, phone: phoneDigits, email: data.email, address: addr, zip: data.zip };
        Object.keys(fill).forEach(function (id) {
          var el = document.getElementById(id);
          if (!el || !fill[id] || el.value) return;
          el.value = fill[id];
          el.dispatchEvent(new Event("input", { bubbles: true }));
        });
        var note = document.createElement("p");
        note.id = "inviteWelcome";
        note.setAttribute("role", "status");
        note.style.cssText = "margin:0 0 14px;padding:12px 14px;border-radius:10px;background:#eaf5ee;color:#0d2f21;font-size:15px;line-height:1.45;font-weight:600;";
        note.textContent = "Welcome back" + (data.first_name ? ", " + data.first_name : "") + "! We filled in your info from before. Check it, tick the 2 boxes, and tap GET ESTIMATE.";
        if (form) form.insertBefore(note, form.firstChild);
        window.setTimeout(function () {
          var card = form && (form.closest(".form-card") || form);
          if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 400);
      })
      .catch(function () { INVITE_CODE = ""; });
  }
  // Invite applies only while the address stays in the invite's territory.
  function activeInvite() {
    if (!INVITE) return null;
    var t = leadData && leadData.zip ? territoryFor(leadData.zip) : null;
    if (t && t !== INVITE.territory) return null;
    return INVITE;
  }

  function showError(field, show) {
    var msg = $('.error[data-for="' + field.id + '"]');
    field.classList.toggle("invalid", show);
    field.setAttribute("aria-invalid", String(show));
    if (msg) msg.classList.toggle("show", show);
  }

  function isValid(field) {
    var v = field.value.trim();
    if (!v) return false;
    if (field.id === "phone") return v.replace(/\D/g, "").length === 10;
    if (field.id === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
    if (field.id === "zip")   return /^\d{5}$/.test(v);
    return true;
  }

  // Once the banner/status message has been shown for an incomplete
  // submit attempt, drop it the moment every field + checkbox is valid
  // again — so fixing the last highlighted problem clears the message
  // without requiring another button click.
  function maybeClearValidationBanner() {
    var stillBad = fields.some(function (f) { return !isValid(f); }) || !consent.checked || !homeownerCertify.checked;
    if (!stillBad) {
      if (formValidationBanner) formValidationBanner.classList.remove("show");
      setStatus("");
    }
  }

  var fields = ["first_name", "last_name", "phone", "email", "address", "zip"].map(function (id) { return $("#" + id); });
  var formStartedAt = 0;
  function noteFormStart() {
    if (!formStartedAt) formStartedAt = Date.now();
    loadSecurityScripts();
    trackStep("form_start");
  }
  form.addEventListener("focusin", noteFormStart);
  form.addEventListener("touchstart", noteFormStart, { passive: true });
  fields.forEach(function (f) {
    f.addEventListener("blur", function () { showError(f, !isValid(f)); });
    f.addEventListener("input", function () { if (f.classList.contains("invalid") && isValid(f)) { showError(f, false); maybeClearValidationBanner(); } });
    f.addEventListener("change", function () { if (isValid(f)) { showError(f, false); maybeClearValidationBanner(); } });
  });

  var consentWrap = consent.closest(".consent-row");
  consent.addEventListener("change", function () {
    if (consent.checked) {
      consentWrap.classList.remove("invalid");
      $('.error[data-for="consent"]').classList.remove("show");
      maybeClearValidationBanner();
    }
  });

  var homeownerCertifyWrap = homeownerCertify.closest(".consent-row");
  homeownerCertify.addEventListener("change", function () {
    if (homeownerCertify.checked) {
      homeownerCertifyWrap.classList.remove("invalid");
      $('.error[data-for="homeownerCertify"]').classList.remove("show");
      maybeClearValidationBanner();
    }
  });

  // Validates every field + consent. Returns a plain data object on success,
  // or null (and focuses/highlights the first problem) on failure.
  function validateLeftForm() {
    // The hidden "Company" spam trap was removed (owner, Nov 20 2026): phone
    // autofill could fill it and the form then silently did nothing. Bots are
    // still stopped by the Cloudflare Turnstile check on the server.
    var firstBad = null;
    var badFields = [];
    fields.forEach(function (f) {
      var ok = isValid(f);
      showError(f, !ok);
      if (!ok) badFields.push(f.id + (f.value.trim() ? ":bad" : ":empty"));
      if (!ok && !firstBad) firstBad = f;
    });

    var consentOk = consent.checked;
    consentWrap.classList.toggle("invalid", !consentOk);
    $('.error[data-for="consent"]').classList.toggle("show", !consentOk);
    if (!consentOk && !firstBad) firstBad = consent;

    var homeownerOk = homeownerCertify.checked;
    homeownerCertifyWrap.classList.toggle("invalid", !homeownerOk);
    $('.error[data-for="homeownerCertify"]').classList.toggle("show", !homeownerOk);
    if (!homeownerOk && !firstBad) firstBad = homeownerCertify;
    if (!consentOk) badFields.push("consent");
    if (!homeownerOk) badFields.push("homeownerCertify");

    if (firstBad) {
      // Record which field(s) stopped this tap (field names only, never
      // what was typed) so we can see where visitors get stuck.
      trackStep("form_invalid", { detail: { fields: badFields } });
      // Guaranteed scroll-to-error: don't rely on the browser's own
      // focus()-triggered scroll (inconsistent across browsers, and a
      // no-op if the field is technically "in" a tall viewport but not
      // comfortably visible). Center it explicitly, then focus once the
      // scroll has had a beat to start so focus doesn't fight/cancel the
      // smooth-scroll animation.
      firstBad.scrollIntoView({ behavior: "smooth", block: "center" });
      window.setTimeout(function () { firstBad.focus({ preventScroll: true }); }, 260);

      // Clear validation message — a single always-visible banner at the
      // top of the form, so the "why didn't that button do anything?"
      // moment has an obvious, attention-grabbing answer regardless of
      // which field is missing or where the user scrolled to.
      if (formValidationBanner) {
        formValidationBanner.textContent = "Please complete the highlighted field(s) below to continue.";
        formValidationBanner.classList.add("show");
      }
      setStatus("Please complete the highlighted field(s) above to continue.", true);
      return null;
    }

    if (formValidationBanner) formValidationBanner.classList.remove("show");
    setStatus("");

    return {
      first_name: $("#first_name").value.trim(),
      last_name:  $("#last_name").value.trim(),
      phone:      phone.value.trim(),
      email:      $("#email").value.trim(),
      address:    $("#address").value.trim(),
      zip:        zip.value.trim(),
      color_preference: $("#colorPreference").value || ""
    };
  }

  // Everything typed on the form, saved with the code request so the team
  // gets a "Phone Number Code Issue" email if the visitor doesn't reach the
  // deck within 5 minutes (owner, Nov 14 2026).
  function otpLeadPayload() {
    if (!leadData) return null;
    return {
      first_name: leadData.first_name, last_name: leadData.last_name, phone: leadData.phone,
      email: leadData.email, address: leadData.address, zip: leadData.zip,
      color_preference: leadData.color_preference, territory: leadData.territory,
      lead_source: leadData.lead_source, source: leadData.source,
      consent: true, homeowner_certified: true,
      page_url: String(location.href || "").slice(0, 500)
    };
  }

  function toE164(phoneDisplay) {
    return "+1" + phoneDisplay.replace(/\D/g, "");
  }

  function setStatus(msg, isErr) {
    formStatus.textContent = msg || "";
    formStatus.classList.toggle("is-error", Boolean(isErr));
  }

  function setBtnLoading(btn, loading, label) {
    if (loading) {
      if (!btn.dataset.originalHtml) btn.dataset.originalHtml = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner" aria-hidden="true"></span> ' + (label || "Please wait\u2026");
    } else {
      btn.disabled = false;
      if (btn.dataset.originalHtml) btn.innerHTML = btn.dataset.originalHtml;
    }
  }

  function showCtaError(id, message) {
    var el = $("#" + id);
    if (!el) return;
    if (message) { el.textContent = message; el.classList.add("show"); }
    else { el.textContent = ""; el.classList.remove("show"); }
  }

  // Best-effort — a CRM/DB hiccup on our side should never block the visitor.
  function submitLead(payload) {
    return getTurnstileToken().then(function (token) {
      return fetch(LEAD_CAPTURE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.assign({}, payload, { turnstile_token: token }, INVITE_CODE ? { invite_code: INVITE_CODE } : {}))
      });
    });
  }

  // ---------------------------------------------------------------------
  // Submission tracker — the "sure fire connection" between this one
  // browser tab and the ONE canopy/measurement commit that belongs to it.
  //
  // How correct assignment is guaranteed with multiple people hitting the
  // site at the same time:
  //   1. submission_id is minted server-side (never client-side, never
  //      derived from name/phone/address — two "John Smith" submissions,
  //      or the same person quoting twice, never collide on identity).
  //   2. It's returned ONLY in this tab's own quote-start HTTP response.
  //      No other open tab, and no other prospect's browser, ever sees it.
  //      Each browser tab already has its own isolated JS state, so two
  //      concurrent shoppers can never cross-read each other's tracker.
  //   3. Every poll to quote-status is scoped by that exact id, and the
  //      response is double-checked to echo the SAME id before this tab
  //      accepts it (belt-and-suspenders — protects against a caching
  //      proxy or a copy/paste bug ever mixing up two responses).
  //   4. On the backend, submission_id is the database PRIMARY KEY behind
  //      quote_submissions / canopy_packets / measurement_reports, so a
  //      canopy commit can only ever attach to the one row it names —
  //      never to a different prospect's row, even under heavy concurrent
  //      traffic. See worker_repo/api/canopy-callback.js and
  //      worker_repo/api/quote-start.js for the write-side half of this
  //      guarantee.
  //
  // Usage (for the slide deck once built):
  //   activeTracker = createSubmissionTracker(submissionId, function (s) {
  //     // s.canopy_status: "pending" | "succeeded" | "failed"
  //     // s.measurement_status: "pending" | "succeeded" | "failed"
  //     // s.canopy / s.measurement: the row data once succeeded
  //   });
  //   activeTracker.start();   // begins polling
  //   activeTracker.stop();    // call when the deck navigates away
  // ---------------------------------------------------------------------
  // ---------------------------------------------------------------------
  // Deck -> worker bridge (5ME). The slide deck calls ONLY this; it never
  // builds its own requests. Bound to this tab's own submission_id (same
  // guarantee as the tracker above). The worker moves the GHL opportunity
  // forward-only and fills the 5ME fields, so repeats are harmless; the
  // dedupe here just avoids needless traffic.
  //
  //   GM5ME.priceShown()                 Price Rollout rendered with the real number
  //   GM5ME.action("price_locked")       Lock In My Price
  //   GM5ME.action("financing_started")  Qualify for Payments
  //   GM5ME.action("savings_inquiry")    Click to Call card
  //   GM5ME.callMeNow(["senior", ...], otherText)   Call Me Now! on Check Qualifying Discounts
  //     (otherText = customer's 15-char note when "other" is picked)
  // ---------------------------------------------------------------------
  var DECK_ACTIONS = ["price_viewed", "price_locked", "financing_started", "savings_inquiry", "book_zoom", "book_in_home", "discounts_viewed"];
  var DISCOUNT_IDS = ["senior", "military", "first-responder", "teacher-healthcare", "neighbor-referral", "pay-in-full", "other"];

  function createDeckReporter(submissionId) {
    var sent = {};
    function post(body, key) {
      if (sent[key]) return Promise.resolve({ skipped: true });
      sent[key] = true;
      return fetch(QUOTE_VIEWED_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.assign({ submission_id: submissionId }, body)),
        keepalive: true // finishes even if the click opens tel: or leaves the page
      }).then(function (res) {
        if (!res.ok) sent[key] = false; // allow a later retry
        return res.json().catch(function () { return null; });
      }).catch(function (err) {
        sent[key] = false;
        console.error("[GM5ME] report failed", body.action, err);
        return null;
      });
    }
    function action(name) {
      if (DECK_ACTIONS.indexOf(name) === -1) return Promise.resolve({ skipped: true, reason: "unknown_action" });
      return post({ action: name }, name);
    }
    function callMeNow(discounts, otherText) {
      var picked = (Array.isArray(discounts) ? discounts : []).map(function (d) { return String(d).toLowerCase(); })
        .filter(function (d, i, a) { return DISCOUNT_IDS.indexOf(d) !== -1 && a.indexOf(d) === i; })
        .sort(function (a, b) { return DISCOUNT_IDS.indexOf(a) - DISCOUNT_IDS.indexOf(b); });
      var body = { action: "savings_inquiry", callback: true, discounts: picked };
      var other = picked.indexOf("other") !== -1 ? String(otherText || "").replace(/\s+/g, " ").trim().slice(0, 15) : "";
      if (other) body.discount_other = other;
      return post(body, "callme:" + picked.join(",") + (other ? "|" + other : ""));
    }
    return {
      submissionId: submissionId,
      priceShown: function () {
        return post({
          action: "price_viewed",
          fbc: readCookie("_fbc") || undefined,
          fbp: readCookie("_fbp") || undefined,
          event_source_url: window.location.href
        }, "price_viewed").then(function (r) {
          if (r && r.meta_pixel_id && r.meta_event_id) metaTrackPriceViewed(r.meta_pixel_id, r.meta_event_id);
          return r;
        });
      },
      action: action,
      callMeNow: callMeNow
    };
  }

  function createSubmissionTracker(submissionId, onUpdate) {
    var POLL_MS = 3000;
    var MAX_WAIT_MS = 120000; // stop polling after 2 minutes either way
    var timer = null;
    var startedAt = Date.now();
    var stopped = false;
    var lastStatus = null;

    function pollOnce() {
      if (stopped) return;
      fetch(QUOTE_STATUS_URL + "?submission_id=" + encodeURIComponent(submissionId))
        .then(function (res) { return res.json().catch(function () { return null; }); })
        .then(function (body) {
          if (stopped || !body) return;
          // Never accept a response for a different submission_id than the
          // one this tracker was built for — the assignment guarantee.
          if (body.submission_id !== submissionId) {
            console.error("[submissionTracker] id mismatch, ignoring response", body.submission_id, "!==", submissionId);
            return;
          }
          lastStatus = body;
          // Original deck replaced by the rep's in-home deck (owner, Nov 21 2026).
          if (body.replaced && toRepDeck(body.rep_url)) { stop(); return; }
          if (typeof onUpdate === "function") onUpdate(body);

          var bothTerminal = body.canopy_status !== "pending" && body.measurement_status !== "pending";
          if (bothTerminal || Date.now() - startedAt > MAX_WAIT_MS) {
            stop();
            return;
          }
          timer = setTimeout(pollOnce, POLL_MS);
        })
        .catch(function (err) {
          console.error("[submissionTracker] poll failed:", err.message);
          if (!stopped && Date.now() - startedAt <= MAX_WAIT_MS) {
            timer = setTimeout(pollOnce, POLL_MS);
          }
        });
    }

    function start() {
      if (timer || stopped) return;
      pollOnce();
    }

    function stop() {
      stopped = true;
      if (timer) { clearTimeout(timer); timer = null; }
    }

    return {
      submissionId: submissionId,
      start: start,
      stop: stop,
      getLastStatus: function () { return lastStatus; },
    };
  }

  /* Original deck disabled / replaced by the rep's in-home deck (owner,
     Nov 21 2026): every link to it opens the rep deck instead. */
  function toRepDeck(url) {
    // No rep deck yet (disabled at the appointment time): holding message.
    if (url === null || url === undefined || url === "") { showRepDeckHold(); return true; }
    if (!/^https:\/\/go\.guttermaxx\.com\/deck-rep\/rep\.html\?rep=[A-Za-z0-9]{12}$/.test(String(url || ""))) return false;
    window.location.replace(url);
    return true;
  }

  function showRepDeckHold() {
    var d = document.createElement("div");
    d.setAttribute("role", "dialog");
    d.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#0b1f33;color:#fff;display:flex;align-items:center;justify-content:center;padding:24px;font-family:inherit;text-align:center";
    d.innerHTML = '<div style="max-width:440px"><h1 style="font-size:24px;margin:0 0 12px">Your GutterMaxx\u2122 estimate is with your GutterMaxx Pro</h1>'
      + '<p style="font-size:16px;line-height:1.5;margin:0;opacity:.9">Your Pro is preparing your personalized GutterMaxx\u2122 Deck. Once it\u2019s ready, this link will open it.</p></div>';
    document.body.appendChild(d);
  }

  /* ---------- Customer deck: full-window overlay for this tab's submission ---------- */
  /* ---------- Device lock for personal deck links (owner, Nov 17 2026) ----------
     A random id kept on this device. The worker trusts the device the form
     was filled on + the first device that opens a link; any other device
     must enter a code texted to the phone on file. */
  function deckDeviceId() {
    try {
      var k = "gm_deck_device", v = localStorage.getItem(k);
      if (!v || !/^[A-Za-z0-9-]{16,64}$/.test(v)) {
        v = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
          : "d" + Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
        localStorage.setItem(k, v);
        if (localStorage.getItem(k) !== v) return "";
      }
      return v;
    } catch (e) { return ""; }
  }
  function registerFormDevice(submissionId) {
    var rid = pendingRequest && pendingRequest.request_id, dev = deckDeviceId();
    if (!rid || !dev || !submissionId) return;
    try {
      fetch(WORKER_BASE + "/api/deck-resume", {
        method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ register: true, submission_id: submissionId, request_id: rid, device_id: dev })
      }).catch(function () {});
    } catch (e) {}
  }
  /* Code screen. post(extra) -> Promise<{ ok, status, body }> re-sends the
     link request with { unlock, otp_code, channel }. Resolves with the
     successful body once this device is unlocked. */
  function deviceUnlock(show, first, post) {
    var e = function (t) { return String(t || "").replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
    return new Promise(function (resolve) {
      var last4 = (first && first.phone_last4) || "";
      if (first && first.error === "DEVICE_NO_PHONE") {
        show("Please open this on your own device", '<p style="margin:0;font-size:15px;line-height:1.5">For your privacy, this estimate only opens on the device it was sent to. Give GutterMaxx a call and we&rsquo;ll help you right away.</p>');
        return;
      }
      var busy = false;
      function msg(t, bad) { var m = $("#devMsg"); if (m) { m.textContent = t || ""; m.style.color = bad ? "#c1442d" : "#5f6a63"; } }
      function askScreen() {
        show("Confirm it&rsquo;s you",
          '<p style="margin:0 0 8px;font-size:16px;line-height:1.5">For your privacy, your <b>GutterMaxx <span style="white-space:nowrap">5&#8209;Minute</span> Estimate</b> only opens on your own device. We&rsquo;ll text a 6-digit code to the phone number ending in <b>' + e(last4) + '</b>.</p>' +
          '<p style="margin:14px 0 0"><button type="button" class="cta-btn cta-btn-primary" id="devSend" style="max-width:320px">Text Me My Code</button></p>' +
          '<p style="margin:12px 0 0;font-size:14px"><a href="#" id="devCall" style="color:#0d2f21;font-weight:700;text-decoration:underline">Call me with the code instead</a></p>' +
          '<p id="devMsg" role="alert" style="margin:10px 0 0;font-size:13px;font-weight:700;color:#5f6a63"></p>');
        $("#devSend").addEventListener("click", function () { send("sms", $("#devSend")); });
        $("#devCall").addEventListener("click", function (ev) { ev.preventDefault(); send("call", $("#devSend")); });
      }
      function codeScreen(channel) {
        show("Enter your code",
          '<p style="margin:0 0 8px;font-size:16px;line-height:1.5">' + (channel === "call" ? "We&rsquo;re calling" : "We just texted") + ' the phone number ending in <b>' + e(last4) + '</b>. Enter the 6-digit code to open your estimate.</p>' +
          '<input type="text" id="devCode" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="6-digit code" aria-label="6-digit code" style="width:100%;max-width:220px;height:50px;border:1px solid #d5ddd8;border-radius:12px;padding:0 14px;font-size:22px;letter-spacing:.2em;text-align:center;margin-top:8px">' +
          '<p style="margin:12px 0 0"><button type="button" class="cta-btn cta-btn-primary" id="devVerify" style="max-width:320px">Open My Estimate</button></p>' +
          '<p style="margin:12px 0 0;font-size:14px"><a href="#" id="devResend" style="color:#0d2f21;font-weight:700;text-decoration:underline">Send a new code</a></p>' +
          '<p id="devMsg" role="alert" style="margin:10px 0 0;font-size:13px;font-weight:700;color:#5f6a63"></p>');
        var input = $("#devCode"), btn = $("#devVerify");
        try { input.focus(); } catch (x) {}
        input.addEventListener("input", function () {
          input.value = String(input.value).replace(/\D/g, "").slice(0, 10);
          if (input.value.length === 6 && !busy) verify(input.value, btn);
        });
        btn.addEventListener("click", function () {
          var c = String(input.value).replace(/\D/g, "");
          if (c.length < 4) { msg("Enter the 6-digit code we sent you.", true); return; }
          verify(c, btn);
        });
        $("#devResend").addEventListener("click", function (ev) { ev.preventDefault(); askScreen(); });
      }
      function problem(b) {
        if (b.too_many) return "Too many tries. Please try again later, or give GutterMaxx a call.";
        if (b.send_failed) return "We couldn\u2019t send the code. Please try again in a minute.";
        if (b.check_failed) return "We couldn\u2019t check the code. Please try again.";
        if (b.needs_new_code) return "That code expired. Tap \u201cSend a new code.\u201d";
        if (b.wrong) return "That code didn\u2019t match. Check your texts and try again.";
        if (b.error === "DEVICE_STORAGE_BLOCKED") return "Your browser is blocking this page from remembering your device (private mode?). Open the link in your regular browser.";
        return "That didn\u2019t go through. Please try again.";
      }
      function send(channel, btn) {
        if (busy) return; busy = true;
        setBtnLoading(btn, true, "Sending\u2026");
        post({ unlock: "send", channel: channel }).then(function (r) {
          busy = false; setBtnLoading(btn, false);
          var b = r.body || {};
          if (b.sent) codeScreen(b.channel || channel); else msg(problem(b), true);
        }).catch(function () { busy = false; setBtnLoading(btn, false); msg("That didn\u2019t go through. Check your connection and try again.", true); });
      }
      function verify(code, btn) {
        if (busy) return; busy = true;
        setBtnLoading(btn, true, "Checking\u2026");
        post({ unlock: "verify", otp_code: code }).then(function (r) {
          busy = false; setBtnLoading(btn, false);
          var b = r.body || {};
          if (r.ok && b.ok) { resolve(b); return; }
          msg(problem(b), true);
          var i = $("#devCode"); if (i) { i.value = ""; try { i.focus(); } catch (x) {} }
        }).catch(function () { busy = false; setBtnLoading(btn, false); msg("That didn\u2019t go through. Check your connection and try again.", true); });
      }
      askScreen();
    });
  }

  function openDeck(submissionId) {
    registerFormDevice(submissionId);
    var existing = $("#deckOverlay");
    if (existing) existing.parentNode.removeChild(existing);
    var addr = (pendingRequest && pendingRequest.formatted_address) || (leadData && leadData.address) || "";
    addr = String(addr).replace(/,\s*USA$/, "");
    var overlay = document.createElement("div");
    overlay.id = "deckOverlay";
    overlay.className = "deck-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-label", "Your GutterMaxx estimate");
    var frame = document.createElement("iframe");
    frame.id = "deckFrame";
    frame.title = "Your GutterMaxx estimate";
    frame.setAttribute("allow", "autoplay; fullscreen");
    frame.src = DECK_URL + "?sid=" + encodeURIComponent(submissionId) + (addr ? "&addr=" + encodeURIComponent(addr) : "") + (document.getElementById("gmWebMode") ? "&site=web" : "");
    overlay.appendChild(frame);
    document.body.appendChild(overlay);
    document.body.classList.add("deck-open");
    try { frame.focus(); } catch (e) {}
  }

  // Deck -> page bridges (the deck runs in a same-origin iframe).
  // Booking: same GHL calendars as the landing-page Zoom / In-Home Demo CTAs,
  // routed by the customer's ZIP.
  // `booking` (from the deck / worker quote-status) = { demo_calendar_id,
  // zoom_calendar_id, territory }: in-home = the lead source's calendar,
  // Zoom = the territory's. Missing -> this page's defaults, as before.
  var TERRITORY_KEY = { DFW: "dfw", HOU: "houston", SAA: "sanaus" };
  window.GM5MEBook = function (step, booking) {
    if (step !== "virtual-15-min" && step !== "in-home-demo") return;
    var b = booking || {};
    var cal = step === "in-home-demo" ? b.demo_calendar_id : b.zoom_calendar_id;
    if (!/^[A-Za-z0-9]{15,30}$/.test(String(cal || ""))) cal = null;
    var key = (cal && TERRITORY_KEY[b.territory]) || territoryFor(leadData && leadData.zip);
    openBooking(step, cal, key);
  };
  // MANUAL_REVIEW screen's "Submit for Review" -> ManualReview@ alias.
  window.GM5MEManualReview = function () {
    var sid = window.GM5ME && window.GM5ME.submissionId;
    return getTurnstileToken().then(function (turnstileToken) {
      return fetch(MANUAL_REVIEW_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outcome: "MANUAL_REVIEW",
          request_id: pendingRequest && pendingRequest.request_id,
          submission_id: sid,
          first_name: leadData && leadData.first_name,
          last_name: leadData && leadData.last_name,
          phone: leadData && leadData.phone,
          email: leadData && leadData.email,
          address: leadData && leadData.address,
          zip: leadData && leadData.zip,
          territory: leadData && leadData.territory,
          invite_code: INVITE_CODE || undefined,
          turnstile_token: turnstileToken
        })
      });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) { return Boolean(res.ok && body && body.ok); });
    }).catch(function (err) { console.error(err); return false; });
  };

  /* ---------- Website: inside our area, but no aerial imagery ---------- */
  // quote-start flags imagery:"none" when the ZIP is in our service area but
  // Vexcel imagery covers less than 50% of it (owner, 2026-12-05). The lead is
  // already held for manual review and the team emailed; the customer gets
  // this message instead of the deck.
  function showNoImageryNotice() {
    var first = (leadData && leadData.first_name) ? ", " + leadData.first_name : "";
    var html =
      '<div class="gm-noimg-card" role="document">' +
        '<div class="gm-noimg-icon" aria-hidden="true">&#10003;</div>' +
        '<h3 id="gmNoImgTitle">Good news' + first.replace(/[<>&"]/g, "") + ' \u2014 you\u2019re definitely inside our service area.</h3>' +
        '<p>Our aerial imagery doesn\u2019t cover this address yet, so your estimate needs a quick <b>manual review</b>. A GutterMaxx team member will reach out shortly with your estimate.</p>' +
        '<button type="button" class="cta-btn cta-btn-primary" id="gmNoImgOk">OK, got it</button>' +
      '</div>';
    var m = document.createElement("div");
    m.className = "gm-noimg-modal open";
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.setAttribute("aria-labelledby", "gmNoImgTitle");
    m.innerHTML = html;
    document.body.appendChild(m);
    formContainer.classList.add("hide");
    var done = document.createElement("div");
    done.className = "gm-noimg-inline";
    done.innerHTML = '<h3>You\u2019re inside our service area.</h3><p>Your estimate needs a quick manual review because our aerial imagery doesn\u2019t cover this address yet. We\u2019ll reach out shortly.</p>';
    formContainer.parentNode.insertBefore(done, formContainer);
    var cta = $("#mobileCta");
    if (cta) { cta.classList.remove("show"); cta.dataset.done = "true"; }
    var ok = m.querySelector("#gmNoImgOk");
    ok.addEventListener("click", function () { m.parentNode && m.parentNode.removeChild(m); done.scrollIntoView({ block: "center" }); });
    ok.focus();
  }

  function showQuoteTransition() {
    formContainer.classList.add("hide");
    quoteTransition.classList.add("show");
    $("#transitionName").textContent = (leadData && leadData.first_name) ? ", " + leadData.first_name : "";
    $("#transitionAddress").textContent = (leadData && leadData.address) ? " for " + leadData.address : "";
    quoteTransition.scrollIntoView({ block: "center" });
    var cta = $("#mobileCta");
    if (cta) { cta.classList.remove("show"); cta.dataset.done = "true"; }
  }

  /* ---------- Gate 7: ATTOM_NOT_FOUND retry panel ---------- */
  // Replaces the 3 CTA cards in place with a message + "Update & try again"
  // (non-final attempts) or a terminal message with no retry offered (the
  // 3rd/final attempt) — the Manual Review button and local-number Call
  // link are shown on every attempt's failure panel per the user's Sept 6
  // instruction, not just the last one.
  function showAttomRetryPanel() {
    if (!attomRetry) return;

    $$(".cta-stack > .cta-card").forEach(function (card) {
      if (card.id !== "attomRetryPanel") card.hidden = true;
    });
    var panel = $("#attomRetryPanel");
    panel.hidden = false;

    var retrySubmit = $("#attomRetrySubmit");
    if (attomRetry.final) {
      $("#attomRetryHeadline").textContent = "We Can\u2019t Verify This Property\u2019s Information";
      $("#attomRetryMessage").textContent = "We\u2019re still not finding a property that matches the information you entered. Please request a manual review, or call us directly and we\u2019ll help you get an accurate estimate.";
      retrySubmit.hidden = true;
      formContainer.classList.add("hide"); // no more retries — only the 2 buttons remain
    } else {
      $("#attomRetryHeadline").textContent = "We Need to Verify a Few Property Details";
      $("#attomRetryMessage").textContent = "Please retry entering your information in case the information was invalid. We are not finding a property with the info you originally submitted.";
      retrySubmit.hidden = false;
      formContainer.classList.remove("hide"); // keep the form open/editable for correction
    }

    var phoneDigits = attomRetry.phone_digits || "";
    $("#attomCallBtn").href = phoneDigits ? "tel:+1" + phoneDigits : "tel:";
    $("#attomCallBtn").style.display = phoneDigits ? "" : "none"; // no local line -> no call button
    $("#attomCallPhone").textContent = attomRetry.phone_display || "our local team";

    showCtaError("attomRetryError", "");
    panel.scrollIntoView({ block: "center" });
  }

  // Calls quote-start with everything collected so far (pendingRequest +
  // leadData). Used both right after OTP verification (fresh attempt) and
  // after a Gate-7 in-place address correction (retry attempt, OTP skipped).
  // Resolves once the outcome (success transition, ATTOM_NOT_FOUND panel,
  // or thrown error) has been handled.
  /* Plain-language message for every gate / limit / failure, so the
     visitor always knows what happened and what to do next. */
  var GATE_MESSAGES = {
    RATE_LIMITED: "You\u2019ve reached the limit of instant estimates for this phone number or device. Give us a call and we\u2019ll price it for you.",
    OUT_OF_AREA: "That address is outside our current service area right now \u2014 we\u2019ll still reach out to see how we can help.",
    NOT_VERIFIED: "We couldn\u2019t confirm your phone number. Tap \u201cResend code\u201d and enter the newest code.",
    TURNSTILE: "We couldn\u2019t confirm you\u2019re not a robot. Refresh the page and try again.",
    OTP_SEND_FAILED: "We couldn\u2019t text a code to that number. Check the number and try again.",
    INVALID_PHONE: "That phone number doesn\u2019t look right. Please check it and try again.",
    QUOTE_START_FAILED: "We couldn\u2019t start your estimate just now. Please try again in a minute.",
    ADDRESS_LOOKUP_FAILED: "We couldn\u2019t look up that address. Check the street and ZIP and try again.",
    NETWORK: "That didn\u2019t go through. Check your connection and try again."
  };
  // Local number for the limit message. The worker includes it in every 429
  // reply (by ZIP; never the toll-free line). Set by noteLimitPhone().
  var limitPhone = null;
  // Website-only phone rules (Dec 5 2026): the worker sends its own wording
  // for an app number or a second address; show that instead.
  var websiteGateMsg = "";
  function noteLimitPhone(body) {
    if (body && body.phone_display) limitPhone = { display: body.phone_display, digits: body.phone_digits };
    websiteGateMsg = body && (body.error === "app_number" || body.error === "second_address") && body.message ? String(body.message) : "";
  }
  function gateMessage(err) {
    var code = err && err.message;
    if ((code === "RATE_LIMITED" || code === "WEBSITE_GATE") && websiteGateMsg) return websiteGateMsg;
    if (code === "RATE_LIMITED" && limitPhone) {
      return "You\u2019ve reached the limit of instant estimates for this phone number or device. Call us at " + limitPhone.display + " and we\u2019ll price it for you.";
    }
    return GATE_MESSAGES[code] || GATE_MESSAGES.NETWORK;
  }

  function runQuoteStart() {
    if (!pendingRequest || !leadData) return Promise.reject(new Error("MISSING_STATE"));

    var payload = {
      request_id: pendingRequest.request_id,
      address_key: pendingRequest.address_key,
      formatted_address: pendingRequest.formatted_address,
      lat: pendingRequest.lat,
      lng: pendingRequest.lng,
      zip: pendingRequest.zip,
      first_name: leadData.first_name,
      last_name: leadData.last_name,
      phone_e164: toE164(leadData.phone),
      email: leadData.email,
      lead_source: LEAD_SOURCE
    };
    // Deck-first (owner, 2026-11-20): the worker answers as soon as the
    // estimate record exists, so the deck starts in ~1 s; the research check,
    // ATTOM, house check and measurement order run while slides 1-2 play.
    payload.fast_deck = true;
    if (TEST_KEY) payload.test_key = TEST_KEY;
    if (INVITE_CODE) payload.invite_code = INVITE_CODE;
    payload.fbc = readCookie("_fbc") || undefined;
    payload.fbp = readCookie("_fbp") || undefined;
    payload.event_source_url = window.location.origin + window.location.pathname;

    return fetch(QUOTE_START_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { ok: res.ok, status: res.status, body: body };
      });
    }).then(function (result) {
      if (result.body && result.body.error === "ATTOM_NOT_FOUND") {
        attomRetry = {
          request_id: result.body.request_id || pendingRequest.request_id,
          submission_id: result.body.submission_id,
          attempt: result.body.attempt,
          max_attempts: result.body.max_attempts || 3,
          final: Boolean(result.body.final),
          phone_display: result.body.phone_display,
          phone_digits: result.body.phone_digits
        };
        showAttomRetryPanel();
        return;
      }

      if (!result.ok) {
        if (result.status === 429) noteLimitPhone(result.body);
        throw new Error(
          result.status === 429 ? "RATE_LIMITED" :
          result.status === 422 ? "OUT_OF_AREA" :
          result.status === 403 ? "NOT_VERIFIED" :
          "QUOTE_START_FAILED"
        );
      }

      attomRetry = null;
      submitLead(Object.assign({}, leadData, {
        next_step: "quote-5-min",
        next_step_chosen_at: new Date().toISOString()
      })).catch(function (err) { console.error(err); });

      // Cache hits and bypassed submissions never trigger a Vexcel job, so
      // there's no canopy/measurement commit to ever wait on for those. Only
      // start the tracker on the real "processing" path — this is exactly
      // the moment this tab's own submission_id exists and a Vexcel job has
      // just been triggered for it.
      if (activeTracker) { activeTracker.stop(); }
      if (result.body && result.body.submission_id && result.body.status === "processing") {
        activeTracker = createSubmissionTracker(result.body.submission_id, function (status) {
          // The slide deck reads canopy_status/measurement_status here to
          // pick its path. Price/click reporting goes through window.GM5ME
          // (createDeckReporter above): call GM5ME.priceShown() the instant
          // the real price is on screen — never earlier.
          console.log("[submissionTracker] status update", status.submission_id, status.canopy_status, status.measurement_status);
        });
        activeTracker.start();
        window.GM5ME = createDeckReporter(result.body.submission_id);
        trackStep("estimate", { request_id: pendingRequest && pendingRequest.request_id, territory: pendingRequest && pendingRequest.territory });
        metaTrackLead(result.body.meta_pixel_id, result.body.meta_event_id);
        googleAdsTrackLead(result.body.submission_id);
        if (result.body.imagery === "none") { showNoImageryNotice(); return; }
        showQuoteTransition();
        openDeck(result.body.submission_id);
        return;
      }
      // Gate 6 manual review: the deck still plays its opening, then
      // quote-status hands back MANUAL_REVIEW at the fork and the deck shows
      // the "Submit for Review" screen (window.GM5MEManualReview).
      if (result.body && result.body.submission_id && result.body.status === "manual_review") {
        window.GM5ME = createDeckReporter(result.body.submission_id);
        trackStep("estimate", { request_id: pendingRequest && pendingRequest.request_id, territory: pendingRequest && pendingRequest.territory });
        metaTrackLead(result.body.meta_pixel_id, result.body.meta_event_id);
        googleAdsTrackLead(result.body.submission_id);
        if (result.body.imagery === "none") { showNoImageryNotice(); return; }
        showQuoteTransition();
        openDeck(result.body.submission_id);
        return;
      }

      showQuoteTransition();
    });
  }


  /* ---------- device fingerprint (FingerprintJS, with a light fallback) ---------- */
  function fallbackFingerprint() {
    try {
      var raw = [
        navigator.userAgent, navigator.language,
        screen.width, screen.height, screen.colorDepth,
        new Date().getTimezoneOffset()
      ].join("|");
      var hash = 0;
      for (var i = 0; i < raw.length; i++) { hash = ((hash << 5) - hash + raw.charCodeAt(i)) | 0; }
      return "fallback-" + Math.abs(hash).toString(36);
    } catch (e) {
      return "fallback-unknown";
    }
  }

  function getDeviceFingerprint() {
    return new Promise(function (resolve) {
      var tries = 0;
      (function attempt() {
        if (window.FingerprintJS) {
          window.FingerprintJS.load()
            .then(function (fp) { return fp.get(); })
            .then(function (result) { resolve(result.visitorId); })
            .catch(function () { resolve(fallbackFingerprint()); });
        } else if (tries++ < 20) {
          setTimeout(attempt, 100);
        } else {
          resolve(fallbackFingerprint());
        }
      })();
    });
  }


  /* ---------- Cloudflare Turnstile (invisible bot check) ---------- */
  // Rendered once in explicit+execute mode: the widget stays inert until we
  // call turnstile.execute(), which mints one fresh, single-use token per
  // call — exactly what we need since each protected request (address
  // lookup, OTP send, lead capture) must present its own token server-side.
  var turnstileWidgetId = null;
  var turnstilePending = null;
  var turnstileUsedOnce = false;

  function ensureTurnstileWidget() {
    if (turnstileWidgetId !== null || !window.turnstile || !$("#cf-turnstile")) return;
    turnstileWidgetId = window.turnstile.render("#cf-turnstile", {
      sitekey: TURNSTILE_SITE_KEY,
      size: "invisible",
      execution: "execute",
      callback: function (token) {
        if (turnstilePending) { turnstilePending.resolve(token); turnstilePending = null; }
      },
      "error-callback": function () {
        if (turnstilePending) { turnstilePending.resolve(null); turnstilePending = null; }
      },
      "timeout-callback": function () {
        if (turnstilePending) { turnstilePending.resolve(null); turnstilePending = null; }
      }
    });
  }

  // Resolves to a token string, or null if Turnstile never loaded/responded
  // (e.g. blocked by an extension, slow network, or a stalled challenge).
  // Callers send null through as-is — the worker treats a missing token as
  // a hard block, by design. A hard 10s safety timeout guarantees this
  // promise always settles, so a submit button can never hang forever
  // waiting on a Cloudflare callback that fails to fire.
  function getTurnstileToken() {
    return new Promise(function (resolve) {
      var settled = false;
      var safety = setTimeout(function () {
        if (settled) return;
        settled = true;
        turnstilePending = null;
        resolve(null);
      }, 10000);

      function settle(token) {
        if (settled) return;
        settled = true;
        clearTimeout(safety);
        resolve(token);
      }

      var tries = 0;
      (function wait() {
        if (settled) return;
        if (window.turnstile) {
          ensureTurnstileWidget();
          if (turnstileWidgetId === null) { settle(null); return; }
          turnstilePending = { resolve: settle };
          try {
            // Oct 29 2026: without reset(), execute() hands back the SAME
            // already-used token, which Cloudflare rejects as a duplicate on
            // the next step (OTP send) or on any retry -> visitor blocked.
            if (turnstileUsedOnce) { try { window.turnstile.reset(turnstileWidgetId); } catch (e) {} }
            turnstileUsedOnce = true;
            window.turnstile.execute(turnstileWidgetId);
          } catch (e) {
            turnstilePending = null;
            settle(null);
          }
        } else if (tries++ < 40) {
          setTimeout(wait, 100);
        } else {
          settle(null);
        }
      })();
    });
  }


  // Gate 7 (ATTOM_NOT_FOUND) in-place retry: the customer corrects their
  // address and resubmits without another OTP round trip. address-lookup
  // updates the SAME quote_requests row (retry_of_request_id) so it never
  // touches the 2-per-6-months rate limiter, then quote-start re-runs the
  // ATTOM check directly — no otp-send/otp-verify in between.
  function handleAttomRetrySubmit(data) {
    var btn = $("#attomRetrySubmit");
    showCtaError("attomRetryError", "");
    setBtnLoading(btn, true, "Checking address\u2026");

    var fullAddress = data.address + ", " + data.zip;

    Promise.all([getDeviceFingerprint(), getTurnstileToken()]).then(function (results) {
      return fetch(ADDRESS_LOOKUP_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: fullAddress,
          device_fingerprint: results[0],
          turnstile_token: results[1],
          retry_of_request_id: attomRetry.request_id
        })
      });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { ok: res.ok, status: res.status, body: body };
      });
    }).then(function (result) {
      if (!result.ok || result.body.in_service_area === false) {
        var outOfArea = result.status === 422 || result.body.in_service_area === false;
        if (result.status === 429) noteLimitPhone(result.body);
        throw new Error(outOfArea ? "OUT_OF_AREA" : (result.body.error || "ADDRESS_LOOKUP_FAILED"));
      }

      var lookup = result.body;
      pendingRequest = {
        request_id: lookup.request_id,
        territory: lookup.territory,
        zip: lookup.zip || data.zip,
        address_key: lookup.address_key,
        formatted_address: lookup.formatted_address,
        lat: lookup.lat,
        lng: lookup.lng
      };
      leadData = Object.assign({}, data, {
        territory: lookup.territory || territoryFor(data.zip) || FALLBACK_TERRITORY,
        source: "GutterMaxx website",
        lead_source: LEAD_SOURCE,
        submitted_at: new Date().toISOString()
      });

      return runQuoteStart();
    }).then(function () {
      setBtnLoading(btn, false);
    }).catch(function (err) {
      setBtnLoading(btn, false);
      console.error(err);
      if (err && err.message === "OUT_OF_AREA") {
        showCtaError("attomRetryError", "That address is outside our current service area right now \u2014 we\u2019ll still reach out to see how we can help.");
      } else {
        showCtaError("attomRetryError", "That didn\u2019t go through. Check your connection and try again.");
      }
    });
  }

  /* ---------- GET ESTIMATE: validate -> address-lookup -> otp-send -> OTP modal ---------- */
  form.addEventListener("submit", function (event) {
    event.preventDefault();

    // 5-MIN ESTIMATE TEMP-DISABLE GUARD — this build hides the 5-Minute
    // Estimate CTA card (see app/page.js) while the slide deck it depends
    // on is still being built. #ctaEstimate no longer exists in the DOM,
    // so bail out before any of the address-lookup/OTP flow below runs
    // (it would otherwise throw on the null button). Remove this block
    // when the 3rd CTA is restored.
    if (!$("#ctaEstimate")) return;

    var data = validateLeftForm();
    if (!data) return;

    // Already in an open Gate-7 retry (not yet final) — skip OTP entirely.
    if (attomRetry && !attomRetry.final) {
      handleAttomRetrySubmit(data);
      return;
    }

    showCtaError("ctaEstimateError", "");
    var btn = $("#ctaEstimate");
    setBtnLoading(btn, true, "Checking address\u2026");

    var fullAddress = data.address + ", " + data.zip;

    trackStep("form_submit");
    loadSecurityScripts();
    Promise.all([getDeviceFingerprint(), getTurnstileToken()]).then(function (results) {
      var fingerprint = results[0];
      var turnstileToken = results[1];
      return fetch(ADDRESS_LOOKUP_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.assign(
          { address: fullAddress, device_fingerprint: fingerprint, turnstile_token: turnstileToken },
          TEST_KEY ? { test_key: TEST_KEY } : {}
        ))
      });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { ok: res.ok, status: res.status, body: body };
      });
    }).then(function (result) {
      if (!result.ok || result.body.in_service_area === false) {
        var outOfArea = result.status === 422 || result.body.in_service_area === false;
        if (result.status === 429) noteLimitPhone(result.body);
        var err = new Error(outOfArea ? "OUT_OF_AREA" : (result.status === 429 ? "RATE_LIMITED" : (result.status === 403 ? "TURNSTILE" : "ADDRESS_LOOKUP_FAILED")));
        throw err;
      }

      var lookup = result.body;
      pendingRequest = {
        request_id: lookup.request_id,
        territory: lookup.territory,
        zip: lookup.zip || data.zip,
        address_key: lookup.address_key,
        formatted_address: lookup.formatted_address,
        lat: lookup.lat,
        lng: lookup.lng
      };
      leadData = Object.assign({}, data, {
        territory: lookup.territory || territoryFor(data.zip) || FALLBACK_TERRITORY,
        source: "GutterMaxx website",
        lead_source: LEAD_SOURCE,
        submitted_at: new Date().toISOString()
      });

      return getTurnstileToken().then(function (turnstileToken) {
        return fetch(OTP_SEND_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ request_id: lookup.request_id, phone_e164: toE164(data.phone), turnstile_token: turnstileToken, zip: lookup.zip || data.zip, lead: otpLeadPayload(), fill_ms: formStartedAt ? Date.now() - formStartedAt : null })
        });
      });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { ok: res.ok, status: res.status, body: body };
      });
    }).then(function (result) {
      // Code only when flagged (owner, Nov 17 2026): a clean visitor is
      // already verified by the worker — go straight to the estimate.
      if (result.ok && result.body.verified && result.body.risk_pass) {
        trackStep("risk_pass", { request_id: pendingRequest && pendingRequest.request_id });
        setBtnLoading(btn, true, "Getting your estimate\u2026");
        return runQuoteStart().then(function () { setBtnLoading(btn, false); });
      }
      if (result.status === 422 && result.body && result.body.error === "app_number") {
        noteLimitPhone(result.body);
        throw new Error("WEBSITE_GATE");
      }
      if (result.status === 422 && result.body && result.body.error === "invalid_phone") {
        throw new Error("INVALID_PHONE");
      }
      if (!result.ok || !result.body.sent) {
        if (result.status === 429) noteLimitPhone(result.body);
        throw new Error(result.status === 429 ? "RATE_LIMITED" : (result.status === 403 ? "TURNSTILE" : "OTP_SEND_FAILED"));
      }
      setBtnLoading(btn, false);
      trackStep("code_shown", { request_id: pendingRequest && pendingRequest.request_id });
      openOtpModal();
    }).catch(function (err) {
      setBtnLoading(btn, false);
      console.error(err);
      showCtaError("ctaEstimateError", gateMessage(err));
    });
  });


  /* ---------- In-Home Demo only: block booking until the visitor confirms
     all homeowners/decision-makers will be present for the full 60 minutes.
     Mirrors the existing consent/homeownerCertify invalid-state pattern. ---------- */
  function bindConfirmGate(checkboxId) {
    var box = $("#" + checkboxId);
    if (!box) return;
    var wrap = box.closest(".consent-row");
    var err = $('.error[data-for="' + checkboxId + '"]');
    box.addEventListener("change", function () {
      if (box.checked) {
        if (wrap) wrap.classList.remove("invalid");
        if (err) err.classList.remove("show");
      }
    });
  }

  function checkConfirmGate(checkboxId) {
    if (!checkboxId) return true;
    var box = $("#" + checkboxId);
    if (!box) return true;
    if (box.checked) return true;
    var wrap = box.closest(".consent-row");
    if (wrap) wrap.classList.add("invalid");
    var err = $('.error[data-for="' + checkboxId + '"]');
    if (err) err.classList.add("show");
    box.focus();
    return false;
  }

  bindConfirmGate("ctaDemoConfirm");

  /* ---------- 15-min Zoom / In-Home Demo: validate -> lead-capture -> booking modal ---------- */
  function bindBookingCta(buttonId, errorId, step, confirmCheckboxId) {
    var btn = $("#" + buttonId);
    if (!btn) return;
    btn.addEventListener("click", function () {
      if (!checkConfirmGate(confirmCheckboxId)) return;

      var data = validateLeftForm();
      if (!data) return;

      showCtaError(errorId, "");
      var territory = territoryFor(data.zip) || FALLBACK_TERRITORY;
      leadData = Object.assign({}, data, {
        territory: territory,
        source: "GutterMaxx website",
        lead_source: LEAD_SOURCE,
        submitted_at: new Date().toISOString()
      });

      // Open the calendar immediately with the territory's default
      // booking link — it's already known client-side, so the visitor
      // never waits on the CRM round trip just to see available times.
      // Lead capture (GHL contact/opportunity sync + Supabase row) still
      // runs, just in the background; if it comes back with a
      // lead-source-specific calendar override (e.g. NextDoor), swap it
      // into the still-open modal behind the scenes.
      openBooking(step);

      submitLead(Object.assign({}, leadData, {
        next_step: step,
        next_step_chosen_at: new Date().toISOString()
      })).then(function (res) {
        return res.json().catch(function () { return {}; });
      }).catch(function (err) {
        console.error(err); // best-effort — booking is already open
        return {};
      }).then(function (body) {
        if (body && body.booking_calendar_id && bookingModal.classList.contains("open")) {
          openBooking(step, body.booking_calendar_id);
        }
      });
    });
  }


  /* =====================================================
     TERRITORY ROUTING
     ZIP ranges decide which office's calendar is shown.
  ===================================================== */
  var TERRITORIES = {
    dfw:     { label: "Dallas-Fort Worth",   ranges: [[75000,75849],[75900,75949],[76000,76499],[76600,76799],[76900,76999]] },
    houston: { label: "Houston",             ranges: [[75850,75899],[75950,75999],[77000,77999],[78930,78939]] },
    sanaus:  { label: "San Antonio/Austin",  ranges: [[76500,76599],[76800,76899],[78000,78929],[78940,78999]] }
  };

  // Used when a ZIP falls outside every territory (out of area or mistyped).
  var FALLBACK_TERRITORY = "dfw";

  // Per-territory widget base URL, plus each step's DEFAULT calendar ID —
  // used whenever the worker returns no lead-source-specific override (see
  // bindBookingCta above). Defaults are the Website/organic calendar for
  // in-home-demo and the Landing Page calendar for the 15-min Zoom, i.e.
  // exactly what an untagged, direct site visitor should land on.
  var BOOKING_BASE = {
    dfw:     "https://dfw.tx.guttermaxx.com/widget/booking/",
    houston: "https://houston.tx.guttermaxx.com/widget/booking/",
    sanaus:  "https://sanantonio.austin.tx.guttermaxx.com/widget/booking/"
  };

  var BOOKINGS = {
    dfw: {
      "in-home-demo":   "RtqzGzNDTC5AwAVjVCof",
      "virtual-15-min": "S2hBljugiSYRwa6fE6Ns"
    },
    houston: {
      "in-home-demo":   "Wnhl8qtYy5mVkHBiKFSb",
      "virtual-15-min": "XP5kYxruHd2Rdyg0c70O"
    },
    sanaus: {
      "in-home-demo":   "gK2b1DLDWd40ZYQHWJRQ",
      "virtual-15-min": "WwMyfr31G7Cv3jTOFpqY"
    }
  };

  function territoryFor(zipValue) {
    var n = parseInt(String(zipValue || "").replace(/\D/g, ""), 10);
    if (isNaN(n)) return null;
    for (var key in TERRITORIES) {
      var ranges = TERRITORIES[key].ranges;
      for (var i = 0; i < ranges.length; i++) {
        if (n >= ranges[i][0] && n <= ranges[i][1]) return key;
      }
    }
    return null;
  }


  /* =====================================================
     BOOKING MODAL
  ===================================================== */
  var STEP_TITLES = {
    "in-home-demo":   "Book your free in-home demo",
    "virtual-15-min": "Book your 15-minute virtual meeting"
  };

  var bookingModal = $("#bookingModal");
  var bookingFrame = $("#bookingFrame");
  var bookingTitle = $("#bookingTitle");
  var bookingTerritory = $("#bookingTerritory");
  var bookingNewTab = $("#bookingNewTab");
  var lastFocus = null;

  function withPrefill(base) {
    if (!leadData) return base;
    var params = {
      first_name: leadData.first_name,
      last_name:  leadData.last_name,
      email:      leadData.email,
      phone:      leadData.phone
    };
    var qs = Object.keys(params)
      .filter(function (k) { return params[k]; })
      .map(function (k) { return k + "=" + encodeURIComponent(params[k]); })
      .join("&");
    if (!qs) return base;
    return base + (base.indexOf("?") === -1 ? "?" : "&") + qs;
  }

  function openBooking(step, calendarIdOverride, territoryKey) {
    var key = territoryKey || (leadData && leadData.territory) || FALLBACK_TERRITORY;
    if (!BOOKINGS[key]) key = FALLBACK_TERRITORY;
    var inv = activeInvite();
    if (inv && BOOKINGS[inv.territory]) {
      key = inv.territory;
      calendarIdOverride = step === "in-home-demo" ? inv.demo_calendar_id : inv.zoom_calendar_id;
    }
    var calendarId = calendarIdOverride || BOOKINGS[key][step];
    var url = withPrefill(BOOKING_BASE[key] + calendarId);

    lastFocus = document.activeElement;
    bookingTitle.textContent = STEP_TITLES[step] || "Book your appointment";
    bookingTerritory.textContent = TERRITORIES[key].label + " team";
    bookingNewTab.href = url;
    bookingFrame.src = url;
    bookingModal.classList.add("open");
    document.body.style.overflow = "hidden";
    $("#bookingClose").focus();
  }

  function closeBooking() {
    if (!bookingModal.classList.contains("open")) return;
    bookingModal.classList.remove("open");
    bookingFrame.src = "";                 // stops the widget when closed
    document.body.style.overflow = "";
    if (lastFocus) lastFocus.focus();
  }

  $("#bookingClose").addEventListener("click", closeBooking);
  $$("[data-close]", bookingModal).forEach(function (el) {
    el.addEventListener("click", closeBooking);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeBooking();
  });


  /* =====================================================
     OTP VERIFICATION MODAL
     Opened right after address-lookup + otp-send succeed for the
     GET ESTIMATE flow. On a verified code: capture the lead, then
     move into the (temporary) quote transition state.
  ===================================================== */
  var otpModal = $("#otpModal");
  var otpCode = $("#otpCode");
  var otpVerifyBtn = $("#otpVerifyBtn");
  var otpResend = $("#otpResend");
  var otpPhoneDisplay = $("#otpPhoneDisplay");
  var otpCallMe = $("#otpCallMe");
  var otpSubtitleText = $("#otpSubtitleText");
  var otpLastFocus = null;

  function showOtpError(msg) {
    var el = $("#otpError");
    if (msg) { el.textContent = msg; el.classList.add("show"); }
    else { el.textContent = ""; el.classList.remove("show"); }
  }

  function openOtpModal() {
    otpCode.value = "";
    showOtpError("");
    otpPhoneDisplay.textContent = (leadData && leadData.phone) || "your phone";
    if (otpSubtitleText) otpSubtitleText.textContent = "We just texted a 6-digit code to ";
    if (otpCallMe) { otpCallMe.disabled = false; otpCallMe.textContent = "Call me with the code instead"; }
    otpLastFocus = document.activeElement;
    otpModal.classList.add("open");
    document.body.style.overflow = "hidden";
    setTimeout(function () { otpCode.focus(); }, 50);
  }

  function closeOtpModal() {
    if (!otpModal.classList.contains("open")) return;
    otpModal.classList.remove("open");
    document.body.style.overflow = "";
    if (otpLastFocus) otpLastFocus.focus();
  }

  otpCode.addEventListener("input", function () {
    otpCode.value = otpCode.value.replace(/\D/g, "").slice(0, 6);
  });
  otpCode.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); otpVerifyBtn.click(); }
  });

  $("#otpClose").addEventListener("click", closeOtpModal);
  $$("[data-otp-close]", otpModal).forEach(function (el) {
    el.addEventListener("click", closeOtpModal);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeOtpModal();
  });

  otpVerifyBtn.addEventListener("click", function () {
    var code = otpCode.value.trim();
    if (!/^\d{6}$/.test(code)) {
      showOtpError("Enter the 6-digit code we sent you.");
      otpCode.focus();
      return;
    }
    if (!pendingRequest) {
      showOtpError("Something went wrong. Please close this and try again.");
      return;
    }

    showOtpError("");
    setBtnLoading(otpVerifyBtn, true, "Verifying\u2026");

    fetch(OTP_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        request_id: pendingRequest.request_id,
        phone_e164: toE164(leadData.phone),
        code: code
      })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { ok: res.ok, body: body };
      });
    }).then(function (result) {
      if (!result.ok || !result.body.verified) {
        setBtnLoading(otpVerifyBtn, false);
        if (result.body && result.body.needs_new_code) {
          otpCode.value = "";
          showOtpError("That code is no longer active. Tap \u201cResend code\u201d for a new one.");
        } else if (!result.ok) {
          showOtpError("We couldn't check that code. Tap \u201cResend code\u201d for a new one.");
        } else {
          showOtpError("That code didn't match. Check it and try again, or tap \u201cResend code\u201d.");
        }
        otpCode.focus();
        return;
      }
      trackStep("verified", { request_id: pendingRequest && pendingRequest.request_id });
      // Verified — hand off to quote-start, which runs the ATTOM gate
      // (Gate 7). Keep the modal in a loading state until we know whether
      // that succeeded or came back ATTOM_NOT_FOUND.
      setBtnLoading(otpVerifyBtn, true, "Getting your estimate\u2026");
      return runQuoteStart().then(function () {
        setBtnLoading(otpVerifyBtn, false);
        closeOtpModal();
      });
    }).catch(function (err) {
      console.error(err);
      setBtnLoading(otpVerifyBtn, false);
      var msg = gateMessage(err);
      showOtpError(msg);
      showCtaError("ctaEstimateError", msg);
    });
  });

  otpResend.addEventListener("click", function () {
    if (!pendingRequest || !leadData) return;
    otpResend.disabled = true;
    var original = otpResend.textContent;
    otpResend.textContent = "Sending\u2026";

    getTurnstileToken().then(function (turnstileToken) {
      return fetch(OTP_SEND_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_id: pendingRequest.request_id, phone_e164: toE164(leadData.phone), turnstile_token: turnstileToken, zip: pendingRequest.zip, lead: otpLeadPayload(), resend: true })
      });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { ok: res.ok, status: res.status, body: body };
      });
    }).then(function (result) {
      otpResend.disabled = false;
      otpResend.textContent = original;
      if (result.ok && result.body.sent) {
        otpCode.value = "";
        showOtpError("New code sent. Use the newest text.");
        otpCode.focus();
      } else if (result.status === 429) {
        noteLimitPhone(result.body);
        showOtpError(gateMessage(new Error("RATE_LIMITED")));
      } else {
        showOtpError("Couldn't send a new code. Check your connection and tap \u201cResend code\u201d again.");
      }
    }).catch(function () {
      otpResend.disabled = false;
      otpResend.textContent = original;
      showOtpError("Couldn't send a new code. Check your connection and tap \u201cResend code\u201d again.");
    });
  });


  /* "Call me with the code instead" — for landlines / texts that never
     arrive. Same otp-send endpoint, channel "call" (Twilio Verify voice). */
  if (otpCallMe) otpCallMe.addEventListener("click", function () {
    if (!pendingRequest || !leadData) return;
    otpCallMe.disabled = true;
    var original = otpCallMe.textContent;
    otpCallMe.textContent = "Calling\u2026";
    getTurnstileToken().then(function (turnstileToken) {
      return fetch(OTP_SEND_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_id: pendingRequest.request_id, phone_e164: toE164(leadData.phone), turnstile_token: turnstileToken, zip: pendingRequest.zip, channel: "call", lead: otpLeadPayload(), resend: true })
      });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { ok: res.ok, status: res.status, body: body };
      });
    }).then(function (result) {
      otpCallMe.disabled = false;
      otpCallMe.textContent = original;
      if (result.ok && result.body.sent) {
        otpCode.value = "";
        if (otpSubtitleText) otpSubtitleText.textContent = "We\u2019re calling now with your 6-digit code at ";
        showOtpError("Answer the call from us and enter the code it reads to you.");
        otpCode.focus();
      } else if (result.status === 429) {
        noteLimitPhone(result.body);
        showOtpError(gateMessage(new Error("RATE_LIMITED")));
      } else {
        showOtpError("We couldn\u2019t place the call. Please try again in a moment.");
      }
    }).catch(function () {
      otpCallMe.disabled = false;
      otpCallMe.textContent = original;
      showOtpError("We couldn\u2019t place the call. Check your connection and try again.");
    });
  });


  /* =====================================================
     WIRE THE 15-MIN ZOOM / IN-HOME DEMO CTAs
  ===================================================== */
  bindBookingCta("ctaZoom", "ctaZoomError", "virtual-15-min");
  bindBookingCta("ctaDemo", "ctaDemoError", "in-home-demo", "ctaDemoConfirm");


  /* =====================================================
     GATE 7 (ATTOM_NOT_FOUND) RETRY PANEL: Manual Review
     button. The Call button (#attomCallBtn) is a plain tel:
     anchor -- its href/text are set in showAttomRetryPanel(),
     no click handler needed.
  ===================================================== */
  $("#attomManualReviewBtn").addEventListener("click", function () {
    if (!attomRetry) return;
    var btn = this;
    showCtaError("attomRetryError", "");
    setBtnLoading(btn, true, "Sending\u2026");

    getTurnstileToken().then(function (turnstileToken) {
      return fetch(MANUAL_REVIEW_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request_id: attomRetry.request_id,
          submission_id: attomRetry.submission_id,
          attempt: attomRetry.attempt,
          first_name: leadData && leadData.first_name,
          last_name: leadData && leadData.last_name,
          phone: leadData && leadData.phone,
          email: leadData && leadData.email,
          address: leadData && leadData.address,
          zip: leadData && leadData.zip,
          territory: leadData && leadData.territory,
          invite_code: INVITE_CODE || undefined,
          turnstile_token: turnstileToken
        })
      });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { ok: res.ok, body: body };
      });
    }).then(function (result) {
      if (!result.ok || !result.body || !result.body.ok) {
        throw new Error((result.body && result.body.error) || "MANUAL_REVIEW_FAILED");
      }
      btn.textContent = "Request sent \u2014 we\u2019ll follow up shortly";
      btn.disabled = true;
    }).catch(function (err) {
      console.error(err);
      setBtnLoading(btn, false);
      showCtaError("attomRetryError", "That didn't go through. Try again, or call us directly.");
    });
  });


  /* =====================================================
     MINI COMPARE (before/after, above the CTA stack) —
     static side-by-side image pair with a fixed center
     divider. No drag/auto-sweep interaction by design.
  ===================================================== */


  /* =====================================================
     FACEBOOK INSTANT FORM -> 5ME (Oct 16 2026, 2nd FB campaign)
     ?fb=CODE   personal link texted after the Meta form. Starts the
                deck right away: /api/fb-start (gate + verified request,
                no text code: Meta verified the phone and the link went
                to it) then the normal runQuoteStart() -> Vexcel -> deck.
     ?fb=thanks the Meta form's thank-you button: "check your texts",
                plus "text me my link again".
     Normal visitors (no ?fb=) are unaffected.
  ===================================================== */
  (function facebookInstantForm() {
    var fbParam = "", formSource = "facebook";
    try {
      var qs0 = new URLSearchParams(window.location.search);
      fbParam = qs0.get("fb") || "";
      // ?nd=go&t=HOU — the Nextdoor Lead Gen form's success-page button
      // (owner, Oct 26 2026). Same flow, but only ever Nextdoor forms.
      if (!fbParam && qs0.get("nd")) { fbParam = qs0.get("nd"); formSource = "nextdoor"; }
      // ?tt=go&t=HOU — the TikTok Instant Form's thank-you button (owner, Oct 29 2026).
      if (!fbParam && qs0.get("tt")) { fbParam = qs0.get("tt"); formSource = "tiktok"; }
    } catch (e) {}
    var formPlatform = formSource === "nextdoor" ? "Nextdoor" : formSource === "tiktok" ? "TikTok" : "Facebook";
    // ?fb=go&t=HOU (and the older ?fb=thanks): the Meta form's thank-you
    // button. Opens the deck of whoever just submitted that territory's form,
    // nothing to type (owner, Oct 26 2026). Phone only if 2 submitted at once.
    var isGo = fbParam === "go" || fbParam === "thanks";
    var fbTerr = "", askNow = false;
    try { var sp = new URLSearchParams(window.location.search); fbTerr = (sp.get("t") || "").toUpperCase(); askNow = sp.get("ask") === "1"; } catch (e) {}
    if (!/^(DFW|HOU|SAA)$/.test(fbTerr)) fbTerr = "";
    var fbCode = /^[A-Za-z0-9]{12}$/.test(fbParam) ? fbParam : "";
    if (!isGo && !fbCode) return;

    var card = form && (form.closest(".form-card") || form.parentNode);
    if (!card) return;
    var panel = document.createElement("div");
    panel.id = "fbPanel";
    panel.setAttribute("role", "status");
    panel.style.cssText = "padding:6px 2px 4px;text-align:center;";
    card.insertBefore(panel, card.firstChild);
    if (formContainer) formContainer.classList.add("hide");

    function esc(t) { return String(t || "").replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
    function show(title, body) {
      panel.innerHTML = '<h3 style="margin:8px 0 10px;font-size:22px;line-height:1.25">' + title + '</h3>' + (body || "");
      panel.scrollIntoView({ block: "center" });
    }
    function callLine(digits, display) {
      return digits ? '<p style="margin:14px 0 0"><a class="cta-btn cta-btn-primary" style="text-decoration:none" href="tel:+1' + esc(digits) + '">Call ' + esc(display || "us") + '</a></p>' : "";
    }

    function textsPanel() {
      show("You&rsquo;re all set!",
        '<p style="margin:0 0 6px;font-size:16px;line-height:1.5">We just texted you a personal link to start your <b>GutterMaxx 5-Minute Estimate</b>. Open your texts and tap the link.</p>' +
        '<p style="margin:18px 0 6px;font-size:14px;font-weight:700;color:#5f6a63">Didn&rsquo;t get it?</p>' +
        '<input type="tel" id="fbResendPhone" inputmode="tel" autocomplete="tel" placeholder="Your mobile number" style="width:100%;max-width:320px;height:46px;border:1px solid #d5ddd8;border-radius:12px;padding:0 14px;font-size:16px">' +
        '<p style="margin:10px 0 0"><button type="button" class="cta-btn cta-btn-secondary" id="fbResendBtn" style="max-width:320px">Text me my link</button></p>' +
        '<p id="fbResendMsg" style="margin:10px 0 0;font-size:13px;font-weight:700;color:#5f6a63"></p>');
      var btn = $("#fbResendBtn");
      btn.addEventListener("click", function () {
        var digits = String($("#fbResendPhone").value || "").replace(/\D/g, "");
        if (digits.length < 10) { $("#fbResendMsg").textContent = "Enter the 10-digit mobile number you used on " + formPlatform + "."; return; }
        setBtnLoading(btn, true, "Sending\u2026");
        getTurnstileToken().then(function (token) {
          return fetch(WORKER_BASE + "/api/fb-resend", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ phone: digits, turnstile_token: token })
          });
        }).then(function () {
          setBtnLoading(btn, false);
          $("#fbResendMsg").textContent = "If that number just filled out our form, your link is on its way. It can take a minute.";
        }).catch(function () {
          setBtnLoading(btn, false);
          $("#fbResendMsg").textContent = "That didn\u2019t go through. Check your connection and try again.";
        });
      });
    }

    function claim(body) {
      return getTurnstileToken().then(function (token) {
        return fetch(WORKER_BASE + "/api/fb-claim", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Object.assign({ territory: fbTerr, source: formSource, turnstile_token: token }, body || {}))
        });
      }).then(function (res) { return res.json().catch(function () { return {}; }); });
    }

    function phonePanel(note) {
      show("Your estimate is ready",
        '<p style="margin:0 0 6px;font-size:16px;line-height:1.5">' + (note || "Tap the box and pick the mobile number you just used on " + formPlatform + ". Your <b>GutterMaxx 5-Minute Estimate</b> opens automatically.") + '</p>' +
        '<input type="tel" id="fbClaimPhone" inputmode="tel" autocomplete="tel" placeholder="Your mobile number" style="width:100%;max-width:320px;height:46px;border:1px solid #d5ddd8;border-radius:12px;padding:0 14px;font-size:16px;margin-top:10px">' +
        '<p style="margin:10px 0 0"><button type="button" class="cta-btn cta-btn-primary" id="fbClaimBtn" style="max-width:320px">Open My Estimate</button></p>' +
        '<p id="fbClaimMsg" style="margin:10px 0 0;font-size:13px;font-weight:700;color:#5f6a63"></p>');
      var btn = $("#fbClaimBtn"), input = $("#fbClaimPhone"), busy = false, autoTimer = null;
      try { input.focus(); } catch (e) {}
      // Owner, Oct 26: no button press. The moment their phone's autofill (or
      // their typing) completes a full number, open the estimate by itself.
      // The number is still the lock: only that number's own form opens.
      function fullNumber() {
        var d = String(input.value || "").replace(/\D/g, "");
        if (d.length === 11 && d.charAt(0) === "1") d = d.slice(1);
        return d.length === 10 ? d : "";
      }
      function onValue() {
        clearTimeout(autoTimer);
        if (!busy && fullNumber()) autoTimer = setTimeout(function () { if (!busy && fullNumber()) btn.click(); }, 350);
      }
      ["input", "change", "keyup", "blur"].forEach(function (ev) { input.addEventListener(ev, onValue); });
      // Some in-app browsers fill the box without firing any event — check briefly.
      var polls = 0, poller = setInterval(function () { if (busy || ++polls > 240) { clearInterval(poller); return; } onValue(); }, 500);
      btn.addEventListener("click", function () {
        if (busy) return;
        var digits = fullNumber();
        if (!digits) { $("#fbClaimMsg").textContent = "Enter the 10-digit mobile number you used on " + formPlatform + "."; return; }
        busy = true;
        setBtnLoading(btn, true, "Opening\u2026");
        var tries = 0;
        (function ask() {
          claim({ phone: digits }).then(function (b) {
            b = b || {};
            if (b.ok && b.code) { setBtnLoading(btn, false); return startWithCode(b.code); }
            if (b.pending && tries++ < 1) return ask(); // their form may still be on its way
            setBtnLoading(btn, false);
            if (b.reason && b.phone_digits) {
              // No link was ever sent for this form (e.g. address not found) — call, not texts.
              show("We need a hand with your property details", '<p style="margin:0;font-size:15px;line-height:1.5">We couldn&rsquo;t start your estimate online. Give us a call and we&rsquo;ll finish it with you.</p>' + callLine(b.phone_digits, b.phone_display));
              return;
            }
            textsPanel();
          }).catch(function () { busy = false; setBtnLoading(btn, false); $("#fbClaimMsg").textContent = "That didn\u2019t go through. Check your connection and try again."; });
        })();
      });
    }

    // Owner, Oct 26: no clicks. Open the deck of the ONE form that just came
    // in for this territory. If two came in at once (or none arrives), fall
    // back to the number screen, which opens by itself once the number fills.
    function goFlow() {
      if (askNow) { phonePanel(); return; }
      show("Loading your GutterMaxx <span style=\"white-space:nowrap\">5&#8209;Minute</span> Estimate\u2026",
        '<p style="margin:0;font-size:15px;color:#5f6a63">One moment while we read your address.</p>');
      claim().then(function (b) {
        b = b || {};
        if (b.ok && b.code) {
          var first = String(b.first_name || "").trim();
          var notYou = "?" + (formSource === "nextdoor" ? "nd" : formSource === "tiktok" ? "tt" : "fb") + "=go&ask=1" + (fbTerr ? "&t=" + fbTerr : "");
          show("Opening " + (first ? esc(first) + "&rsquo;s" : "your") + " estimate\u2026",
            '<p style="margin:0;font-size:15px;color:#5f6a63">One moment while we read your address.</p>' +
            (first ? '<p style="margin:12px 0 0;font-size:13px"><a href="' + notYou + '" style="color:#5f6a63">Not ' + esc(first) + '? Tap here</a></p>' : ""));
          return startWithCode(b.code, true);
        }
        if (b.reason && b.phone_digits) {
          show("We need a hand with your property details", '<p style="margin:0;font-size:15px;line-height:1.5">We couldn&rsquo;t start your estimate online. Give us a call and we&rsquo;ll finish it with you.</p>' + callLine(b.phone_digits, b.phone_display));
          return;
        }
        phonePanel();
      }).catch(function () { phonePanel(); });
    }

    function startWithCode(code, keepPanel) {
    if (!keepPanel) show("Starting your GutterMaxx <span style=\"white-space:nowrap\">5&#8209;Minute</span> Estimate\u2026",
      '<p style="margin:0;font-size:15px;color:#5f6a63">One moment while we read your address.</p>');

    function postStart(extra) {
      return Promise.all([getDeviceFingerprint(), getTurnstileToken()]).then(function (r) {
        return fetch(WORKER_BASE + "/api/fb-start", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Object.assign({ code: code, device_fingerprint: r[0], turnstile_token: r[1], device_id: deckDeviceId() }, TEST_KEY ? { test_key: TEST_KEY } : {}, extra || {}))
        });
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (b) { return { ok: res.ok, status: res.status, body: b }; });
      });
    }
    return postStart().then(function (r) {
      var b = r.body || {};
      // Device lock (already-quoted link on a new device) -> text code first.
      if (b.error === "DEVICE_CODE_REQUIRED" || b.error === "DEVICE_NO_PHONE") {
        return deviceUnlock(show, b, postStart).then(function (ok) { return { ok: true, status: 200, body: ok }; });
      }
      return r;
    }).then(function (r) {
      var b = r.body || {};
      if (b.error === "REPLACED" && toRepDeck(b.rep_url)) return;
      if (!r.ok || !b.ok) {
        if (b.error === "RATE_LIMITED") {
          show("You&rsquo;ve reached the limit of instant estimates", '<p style="margin:0;font-size:15px;line-height:1.5">This phone number or device has already had its 2 free instant estimates. Give us a call and we&rsquo;ll price it for you.</p>' + callLine(b.phone_digits, b.phone_display));
        } else if (b.error === "NEEDS_HELP") {
          show("We need a hand with your property details", '<p style="margin:0;font-size:15px;line-height:1.5">We couldn&rsquo;t verify this property online. Give us a call and we&rsquo;ll finish your estimate with you.</p>' + callLine(b.phone_digits, b.phone_display));
        } else if (b.error === "LINK_EXPIRED" || b.error === "LINK_NOT_FOUND") {
          show("This link has expired", '<p style="margin:0;font-size:15px;line-height:1.5">No problem. Fill out the form below and we&rsquo;ll start your estimate.</p>');
          if (formContainer) formContainer.classList.remove("hide");
        } else {
          show("That didn&rsquo;t go through", '<p style="margin:0;font-size:15px;line-height:1.5">Please refresh this page to try again.</p>');
        }
        return;
      }

      // Same state the website form builds, so quote-start, the deck, the
      // ATTOM retry panel and the deck's booking buttons all work unchanged.
      var isNd = b.lead_source === "nextdoor", isTt = b.lead_source === "tiktok";
      LEAD_SOURCE = isNd ? "nextdoor" : isTt ? "tiktok" : "facebook";
      var digits = String(b.phone_e164 || "").replace(/\D/g, "").slice(-10);
      leadData = {
        first_name: b.first_name, last_name: b.last_name, phone: digits, email: b.email,
        address: b.street, zip: b.zip, color_preference: "",
        territory: b.territory || territoryFor(b.zip) || FALLBACK_TERRITORY,
        source: isNd ? "Nextdoor Lead Form" : isTt ? "TikTok Instant Form" : "Facebook Instant Form", lead_source: LEAD_SOURCE, submitted_at: new Date().toISOString()
      };
      pendingRequest = {
        request_id: b.request_id, territory: b.territory, zip: b.zip, address_key: b.address_key,
        formatted_address: b.formatted_address, lat: b.lat, lng: b.lng
      };
      // Pre-fill the (hidden) form so an address correction is possible if
      // the property check asks for one.
      var fill = { first_name: b.first_name, last_name: b.last_name, phone: digits, email: b.email, address: b.street, zip: b.zip };
      Object.keys(fill).forEach(function (id) {
        var el = document.getElementById(id);
        if (el && fill[id]) { el.value = fill[id]; el.dispatchEvent(new Event("input", { bubbles: true })); }
      });
      ["consent", "homeownerCertify"].forEach(function (id) { var el = document.getElementById(id); if (el) el.checked = true; });

      if (b.resume && b.submission_id) {
        if (activeTracker) activeTracker.stop();
        activeTracker = createSubmissionTracker(b.submission_id, function () {});
        activeTracker.start();
        window.GM5ME = createDeckReporter(b.submission_id);
        panel.innerHTML = "";
        showQuoteTransition();
        openDeck(b.submission_id);
        return;
      }

      return runQuoteStart().then(function () {
        panel.innerHTML = "";
        if (attomRetry && formContainer) formContainer.classList.remove("hide");
      });
    }).catch(function (err) {
      console.error(err);
      show("That didn&rsquo;t go through", '<p style="margin:0;font-size:15px;line-height:1.5">' + esc(gateMessage(err)) + '</p>');
    });
    }

    if (fbCode) startWithCode(fbCode); else goFlow();
  })();


  /* =====================================================
     5ME FOLLOW-UP JOURNEY LINK (Oct 18 2026) — every drip text/email
     (Stage 1 price-ready reminder, Stage 2 Fall Specials, later stages)
     ?r=CODE  texted/emailed ~30 min after someone left the deck before
              the price. Replays THEIR saved deck (their address, their
              price) from slide 1. Reuses the existing quote: no new
              attempt, no limit used, no new imagery.
  ===================================================== */
  (function reminderLink() {
    var rCode = "", cbPass = "";
    try { var rq = new URLSearchParams(window.location.search); rCode = rq.get("r") || ""; cbPass = rq.get("cb") || ""; } catch (e) {}
    // ?cb= : opened from the Connector's Contract Builder (signed by the worker) -> no device code.
    if (!/^\d{9,11}\.[A-Za-z0-9_-]{32}$/.test(cbPass)) cbPass = "";
    if (!/^(?:[A-Za-z0-9]{6}|[A-Za-z0-9]{12})$/.test(rCode)) return; // journey (6) or legacy (12)
    var card = form && (form.closest(".form-card") || form.parentNode);
    if (!card) return;
    var panel = document.createElement("div");
    panel.id = "reminderPanel";
    panel.setAttribute("role", "status");
    panel.style.cssText = "padding:6px 2px 4px;text-align:center;";
    card.insertBefore(panel, card.firstChild);
    if (formContainer) formContainer.classList.add("hide");
    function show(title, body) {
      panel.innerHTML = '<h3 style="margin:8px 0 10px;font-size:22px;line-height:1.25">' + title + '</h3>' + (body || "");
      panel.scrollIntoView({ block: "center" });
    }
    show("Pulling up your GutterMaxx <span style=\"white-space:nowrap\">5&#8209;Minute</span> Estimate\u2026",
      '<p style="margin:0;font-size:15px;color:#5f6a63">One moment while we load your home.</p>');

    function postResume(extra) {
      return getTurnstileToken().then(function (token) {
        return fetch(WORKER_BASE + "/api/deck-resume", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Object.assign({ code: rCode, turnstile_token: token, device_id: deckDeviceId() }, cbPass ? { cb: cbPass } : {}, extra || {}))
        });
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (b) { return { ok: res.ok, status: res.status, body: b }; });
      });
    }
    postResume().then(function (r) {
      var b = r.body || {};
      // Device lock: not a trusted device -> text code first.
      if (b.error === "DEVICE_CODE_REQUIRED" || b.error === "DEVICE_NO_PHONE") {
        return deviceUnlock(show, b, postResume).then(function (ok) { return { ok: true, body: ok }; });
      }
      return r;
    }).then(function (r) {
      var b = r.body || {};
      if (b.error === "REPLACED" && toRepDeck(b.rep_url)) return;
      if (!r.ok || !b.ok || !b.submission_id) {
        if (b.error === "LINK_EXPIRED" || b.error === "LINK_NOT_FOUND") {
          show("This link has expired", '<p style="margin:0;font-size:15px;line-height:1.5">No problem. Fill out the form below to start a new estimate.</p>');
          if (formContainer) formContainer.classList.remove("hide");
        } else {
          show("That didn&rsquo;t go through", '<p style="margin:0;font-size:15px;line-height:1.5">Please refresh this page to try again.</p>');
        }
        return;
      }
      var digits = String(b.phone_e164 || "").replace(/\D/g, "").slice(-10);
      leadData = {
        first_name: b.first_name, last_name: b.last_name, phone: digits, email: b.email,
        address: b.street, zip: b.zip, color_preference: "",
        territory: b.territory || territoryFor(b.zip) || FALLBACK_TERRITORY,
        source: "Reminder link", submitted_at: new Date().toISOString()
      };
      pendingRequest = {
        request_id: null, territory: b.territory, zip: b.zip, address_key: b.address_key,
        formatted_address: b.formatted_address, lat: b.lat, lng: b.lng
      };
      if (activeTracker) activeTracker.stop();
      activeTracker = createSubmissionTracker(b.submission_id, function () {});
      activeTracker.start();
      window.GM5ME = createDeckReporter(b.submission_id);
      panel.innerHTML = "";
      showQuoteTransition();
      openDeck(b.submission_id);
    }).catch(function (err) {
      console.error(err);
      show("That didn&rsquo;t go through", '<p style="margin:0;font-size:15px;line-height:1.5">Please refresh this page to try again.</p>');
    });
  })();


  /* =====================================================
     MISC
  ===================================================== */
  $("#year").textContent = new Date().getFullYear();

})();

/* Desktop fit-to-screen (owner, Oct 28 2026): on short laptop screens or
   browser zoom, the assessment block is taller than the space between header
   and footer and was clipped top & bottom. Shrink it just enough to fit. */
(function () {
  function fit() {
    var sec = document.querySelector("section.assessment");
    var box = sec && sec.querySelector(":scope > .container");
    var main = document.getElementById("main");
    if (!box || !main) return;
    box.style.zoom = "";
    if (window.innerWidth <= 900) return;
    var cs = getComputedStyle(sec);
    var avail = main.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 4;
    var need = box.offsetHeight;
    if (need > avail && avail > 0) box.style.zoom = String(Math.max(0.6, avail / need));
  }
  var raf = 0;
  function queue() { cancelAnimationFrame(raf); raf = requestAnimationFrame(fit); }
  window.addEventListener("resize", queue);
  window.addEventListener("load", queue);
  if (document.readyState !== "loading") queue(); else document.addEventListener("DOMContentLoaded", queue);
  if (window.ResizeObserver) {
    var last = "";
    new ResizeObserver(function () {
      var box = document.querySelector("section.assessment > .container");
      var key = box ? box.scrollHeight + "x" + window.innerHeight : "";
      if (key !== last) { last = key; queue(); }
    }).observe(document.documentElement);
  }
  document.addEventListener("input", queue, true);
  document.addEventListener("click", function () { setTimeout(queue, 50); }, true);
})();
