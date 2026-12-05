/* Website estimate page helpers (guttermaxx.com/online-estimate).
   1. Pre-fill the form from the website form hand-off (?first_name=...).
   2. Tell the guttermaxx.com page (embed.js) how tall we are, and when a
      popup or the deck is open so it can go full screen.
   3. LeafGuard estimate upload with consent, sent once the estimate starts. */
(function () {
  "use strict";
  var WORKER = "https://guttermaxx-5minquote-worker.vercel.app";
  var UPLOAD_URL = WORKER + "/api/leafguard-upload";
  var MAX = 25 * 1024 * 1024;
  var STORE = "gm_web_lead_v1";

  /* ---------- 1. Pre-fill ---------- */
  var FIELDS = ["first_name", "last_name", "phone", "email", "address", "zip"];
  var ALIAS = { first_name: ["first_name", "firstname", "first"], last_name: ["last_name", "lastname", "last"], phone: ["phone", "phone_number"], email: ["email"], address: ["address", "address1", "street"], zip: ["zip", "postal_code", "postalcode", "zip_code"] };
  function readParams() {
    var q = new URLSearchParams(location.search), out = {};
    FIELDS.forEach(function (f) { ALIAS[f].some(function (k) { var v = q.get(k); if (v && v.trim()) { out[f] = v.trim().slice(0, 160); return true; } return false; }); });
    var full = q.get("full_name") || q.get("name");
    if (full && !out.first_name) { var p = full.trim().split(/\s+/); out.first_name = p.shift(); if (p.length && !out.last_name) out.last_name = p.join(" "); }
    if (out.zip) out.zip = (out.zip.match(/\d{5}/) || [""])[0];
    if (out.phone) out.phone = out.phone.replace(/\D/g, "").slice(-10);
    return out;
  }
  function saved() { try { return JSON.parse(localStorage.getItem(STORE) || "{}") || {}; } catch (e) { return {}; } }
  function prefill() {
    var data = Object.assign({}, saved(), readParams());
    FIELDS.forEach(function (id) {
      var el = document.getElementById(id);
      if (el && data[id] && !el.value) { el.value = data[id]; el.dispatchEvent(new Event("input", { bubbles: true })); }
    });
    FIELDS.forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("change", function () { var s = saved(); s[id] = el.value.trim().slice(0, 160); try { localStorage.setItem(STORE, JSON.stringify(s)); } catch (e) {} });
    });
  }

  /* ---------- 2. Frame bridge ---------- */
  var embedded = window.parent && window.parent !== window;
  function post(msg) { if (embedded) try { window.parent.postMessage(Object.assign({ gm: "online-estimate" }, msg), "*"); } catch (e) {} }
  function fullNow() {
    return document.body.classList.contains("deck-open") || !!document.querySelector(".otp-modal.open,.booking-modal.open,.lightbox.open,.gm-noimg-modal.open,[role=dialog][style*='position:fixed']");
  }
  var lastH = 0, lastFull = null;
  function report() {
    var full = fullNow();
    if (full !== lastFull) { lastFull = full; post({ type: "full", on: full }); }
    var m = document.getElementById("main"); var h = Math.ceil(m ? m.getBoundingClientRect().bottom + window.scrollY : document.body.scrollHeight);
    if (!full && Math.abs(h - lastH) > 2) { lastH = h; post({ type: "height", h: h }); }
  }
  if (embedded) {
    document.documentElement.classList.add("we-embedded");
    new MutationObserver(report).observe(document.body, { attributes: true, childList: true, subtree: true, attributeFilter: ["class", "style", "hidden"] });
    window.addEventListener("resize", report);
    setInterval(report, 1000);
    // Scroll requests (form errors, transition) -> parent scrolls to the frame.
    document.addEventListener("focusin", function (e) { if (e.target && e.target.closest && e.target.closest("#assessmentForm")) post({ type: "focus", y: e.target.getBoundingClientRect().top + window.scrollY }); });
  }

  /* ---------- 3. LeafGuard upload ---------- */
  var file = null, sentFor = null, busy = false;
  var $ = function (id) { return document.getElementById(id); };
  function status(t, cls) { var s = $("lgStatus"); if (!s) return; s.textContent = t || ""; s.className = "we-lg-status" + (cls ? " " + cls : ""); }
  function okType(f) { return /\.(pdf|jpe?g|png|heic|heif)$/i.test(f.name) || /^(application\/pdf|image\/(jpeg|png|heic|heif))$/i.test(f.type); }
  function choose(f) {
    if (!f) return;
    if (!okType(f)) { status("Please choose a PDF or a photo (JPG, PNG or HEIC).", "err"); return; }
    if (f.size > MAX) { status("That file is over 25 MB. Please choose a smaller file or a photo.", "err"); return; }
    file = f; sentFor = null;
    var n = $("lgFileName"); if (n) { n.hidden = false; n.textContent = f.name; }
    $("lgDrop").classList.add("has-file");
    afterChange();
  }
  function submissionId() { return window.GM5ME && window.GM5ME.submissionId; }
  function afterChange() {
    if (!file) return;
    var c = $("lgConsent");
    if (!c.checked) { c.closest("label").classList.add("needs"); status("Please tick the box below to confirm before we can accept your estimate.", "err"); return; }
    c.closest("label").classList.remove("needs");
    if (submissionId()) send(); else status("Attached. We\u2019ll send it to our team when you tap Get My Estimate below.", "ok");
  }
  function send() {
    var sid = submissionId();
    if (!file || !sid || busy || sentFor === file) return;
    if (!$("lgConsent").checked) return;
    busy = true; status("Sending your LeafGuard estimate\u2026");
    var consentAt = new Date().toISOString(), f = file;
    fetch(UPLOAD_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "sign", submission_id: sid, file_name: f.name, content_type: f.type, size: f.size, consent: true }) })
      .then(function (r) { return r.json(); })
      .then(function (b) {
        if (!b || !b.ok) throw new Error((b && b.error) || "sign");
        return fetch(b.signed_url, { method: "PUT", headers: { "Content-Type": b.content_type, "x-upsert": "false" }, body: f }).then(function (r) {
          if (!r.ok) throw new Error("put");
          return fetch(UPLOAD_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "done", submission_id: sid, path: b.path, file_name: f.name, consent: true, consent_at: consentAt }) });
        });
      })
      .then(function (r) { return r.json(); })
      .then(function (b) {
        if (!b || !b.ok) throw new Error((b && b.error) || "done");
        sentFor = f; status("Received. Our team has your LeafGuard estimate.", "ok");
      })
      .catch(function (e) {
        var m = String(e && e.message);
        status(m === "TOO_MANY" ? "We already have your LeafGuard estimate. Call us if you need to send another." : "That didn\u2019t go through. Please try again, or text a photo of it to your local office.", "err");
      })
      .then(function () { busy = false; });
  }
  function initUpload() {
    var drop = $("lgDrop"), input = $("lgFile"), c = $("lgConsent");
    if (!drop || !input) return;
    input.addEventListener("change", function () { choose(input.files && input.files[0]); });
    ["dragenter", "dragover"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("is-over"); }); });
    ["dragleave", "drop"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("is-over"); }); });
    drop.addEventListener("drop", function (e) { choose(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]); });
    c.addEventListener("change", afterChange);
    // Send as soon as the estimate has a submission (deck opening / resume).
    setInterval(function () { if (file && submissionId() && sentFor !== file && c.checked) send(); }, 1500);
  }

  function init() { prefill(); initUpload(); report(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
