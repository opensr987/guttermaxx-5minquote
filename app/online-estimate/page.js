import Script from "next/script";
import "./web-estimate.css";

// Website estimate page (owner, Dec 5 2026). Embedded on
// guttermaxx.com/online-estimate/ via /embed.js. Same form, gating, deck,
// financing, discounts, booking and GHL placement as the go.guttermaxx.com
// landing page (it runs the same landing.js); only the wrapper copy, the
// LeafGuard guarantee + upload, and the prominent insurance notice differ.
// #gmWebMode tells landing.js to open the deck with ?site=web.

export const metadata = {
  title: "Get Your Online Estimate In Under 5 Minutes | GutterMaxx\u2122",
  robots: { index: false, follow: false },
};

const BODY_HTML = `
<div id="gmWebMode" hidden></div>
<div class="progress" id="progress" aria-hidden="true"></div>
<header id="siteHeader" class="we-hidden-header" aria-hidden="true"><div class="links" id="navLinks"></div><button class="menu" id="menuBtn" hidden aria-label="Open menu"><span></span></button></header>

<main id="main" class="we-main">
<div id="home"></div>

<section class="we-hero">
<div class="container">
  <div class="we-timer">
    <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5"/><path d="M9.5 2.5h5"/><path d="M12 2.5V5"/></svg>
    <span>Your estimate in <b>under 5 minutes</b></span>
  </div>
  <h1>Get Your Online Estimate <span>In Under 5 Minutes.</span></h1>
  <p class="we-lead">Fill in your info, confirm the text code we send you, and your custom GutterMaxx price plays right here on screen. Please allow up to 5 minutes while we measure your home from aerial imagery.</p>
  <ol class="we-steps" aria-label="How it works">
    <li><b>1</b><span>Your info</span><small>about 1 min</small></li>
    <li><b>2</b><span>Text code</span><small>about 30 sec</small></li>
    <li><b>3</b><span>We measure your home</span><small>up to 3 min</small></li>
    <li><b>4</b><span>See your price</span><small>right here</small></li>
  </ol>
</div>
</section>

<section class="we-guarantee" id="guarantee">
<div class="container">
  <div class="we-g-card">
    <div class="we-g-badge" aria-hidden="true"><b>10%</b><span>below</span></div>
    <div class="we-g-body">
      <h2>We Guarantee At Least 10% Below LeafGuard<sup>&reg;</sup>&rsquo;s Price!</h2>
      <p class="we-g-fine">To qualify, provide a written LeafGuard estimate for your home, dated within the last 30 days, before signing with GutterMaxx. Our price will be at least 10% below LeafGuard&rsquo;s for the same scope of work: same footage, downspouts, and components. Your online estimate may be adjusted to match that scope.</p>
    </div>
  </div>

  <div class="we-upload">
    <label class="we-drop" id="lgDrop" for="lgFile">
      <input type="file" id="lgFile" accept=".pdf,application/pdf,image/jpeg,image/png,.heic,.heif,image/heic,image/heif">
      <svg viewBox="0 0 24 24" width="54" height="54" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 17v-6"/><path d="m9.5 13.5 2.5-2.5 2.5 2.5"/></svg>
      <span class="we-drop-title">Upload your LeafGuard estimate</span>
      <span class="we-drop-sub">Drag and drop it here, or tap to choose a file. PDF or a photo of the estimate, up to 25 MB.</span>
      <span class="we-drop-btn">Choose file</span>
      <span class="we-drop-file" id="lgFileName" hidden></span>
    </label>
    <label class="we-lg-consent">
      <input type="checkbox" id="lgConsent">
      <span>I am providing this LeafGuard estimate voluntarily and of my own free will. GutterMaxx did not request or solicit it.</span>
    </label>
    <p class="we-lg-status" id="lgStatus" role="status" aria-live="polite"></p>
  </div>
</div>
</section>

<section id="assessment" class="assessment">
<div class="container">

  <div class="assessment-head">
    <div class="kicker">Step 1 &middot; Your information</div>
    <h2>Tell us about your home.</h2>
    <p>Takes about a minute. Your custom estimate plays right here on this page in <b>under 5 minutes</b>.</p>
  </div>

  <div class="assessment-grid">

    <!-- LEFT: lead form -->
    <div class="form-card">

      <div id="formContainer">

        <div class="form-title">
          <img class="form-logo" src="/assets/logo.png">
          <span>YOUR INFORMATION</span>
          <h3>Tell us about your home.</h3>
          <p>Fill this out, then tap <b>Get My Estimate</b> below.</p>
        </div>

        <form id="assessmentForm" novalidate>

          <p class="form-validation-banner" id="formValidationBanner" role="alert" tabindex="-1">Please complete the highlighted field(s) below to continue.</p>

          <div class="form-row">
            <div>
              <label for="first_name">First name <span class="req-mark" aria-hidden="true">*</span></label>
              <input type="text" id="first_name" name="first_name" placeholder="First name" autocomplete="given-name" required aria-required="true">
              <p class="error" data-for="first_name">Enter your first name.</p>
            </div>
            <div>
              <label for="last_name">Last name <span class="req-mark" aria-hidden="true">*</span></label>
              <input type="text" id="last_name" name="last_name" placeholder="Last name" autocomplete="family-name" required aria-required="true">
              <p class="error" data-for="last_name">Enter your last name.</p>
            </div>
          </div>

          <div class="form-field">
            <label for="phone">Phone <span class="req-mark" aria-hidden="true">*</span></label>
            <input type="tel" id="phone" name="phone" placeholder="+1 (555) 000-0000" autocomplete="tel" inputmode="tel" required aria-required="true">
            <p class="error" data-for="phone">Enter a 10-digit phone number.</p>
          </div>

          <div class="form-field">
            <label for="email">Email <span class="req-mark" aria-hidden="true">*</span></label>
            <input type="email" id="email" name="email" placeholder="you@example.com" autocomplete="email" required aria-required="true">
            <p class="error" data-for="email">Enter a valid email address.</p>
          </div>

          <div class="form-field">
            <label for="address">Street address <span class="req-mark" aria-hidden="true">*</span></label>
            <input type="text" id="address" name="address" placeholder="Enter your full address" autocomplete="street-address" required aria-required="true">
            <p class="error" data-for="address">Enter your full property address.</p>
          </div>

          <div class="form-field">
            <label for="zip">ZIP code <span class="req-mark" aria-hidden="true">*</span></label>
            <input type="text" id="zip" name="zip" placeholder="Enter ZIP code" autocomplete="postal-code"
                   inputmode="numeric" maxlength="5" required aria-required="true">
            <p class="error" data-for="zip">Enter your 5-digit ZIP code.</p>
          </div>

          <!-- Cloudflare Turnstile — invisible bot check, no visitor interaction -->
          <div id="cf-turnstile" aria-hidden="true"></div>


          <input type="hidden" name="color_preference" id="colorPreference" value="">

          <div class="consent-group">
            <label class="consent-row">
              <input type="checkbox" id="consent" name="consent" required>
              <span>
                I agree to receive automated calls or texts from GutterMaxx&trade;. Consent isn&rsquo;t required to buy.
                Msg/data rates may apply. Reply STOP to opt out. By continuing, you accept our
                <a href="https://guttermaxx.com/terms-of-use/" target="_blank" rel="noopener">Terms of Use</a> and
                <a href="https://guttermaxx.com/privacy-policy/" target="_blank" rel="noopener">Privacy Policy</a>.
              </span>
            </label>
            <label class="consent-row">
              <input type="checkbox" id="homeownerCertify" name="homeowner_certify" required>
              <span>I certify that I am a homeowner at the address provided above.</span>
            </label>
          </div>
          <p class="error" data-for="consent">Please agree to continue before choosing an option.</p>
          <p class="error" data-for="homeownerCertify">Please confirm you're the homeowner to continue.</p>

          <p class="we-ins-note" role="note"><b>Please note:</b> This online estimate in no way suffices for an insurance estimate which requires onsite survey.</p>

          <div class="form-cta" id="formCta">
            <button type="submit" class="cta-btn cta-btn-primary" id="ctaEstimate" data-step="quote-5-min">
              GET MY ESTIMATE <span class="arw" aria-hidden="true">&rarr;</span>
            </button>
            <p class="form-cta-note">Your price appears on this page in under 5 minutes.</p>
            <p class="cta-trust-chip"><b>4.9&#9733;</b> Rated &middot; Licensed &amp; Insured &middot; No obligation</p>
            <p class="cta-error" id="ctaEstimateError" role="alert"></p>
          </div>

          <p class="form-status" id="formStatus" role="status" aria-live="polite"></p>

        </form>
      </div>

      <div id="quoteTransition" class="quote-transition" role="status" aria-live="polite" hidden>
        <div class="success-circle" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" width="30" height="30"><path d="m5 12 4.5 4.5L19 7"/></svg>
        </div>
        <h3>You&rsquo;re verified!</h3>
        <p>Thanks<span id="transitionName"></span> &mdash; we&rsquo;ve got your details<span id="transitionAddress"></span>. Our team will follow up shortly by phone and text with your custom GutterMaxx pricing.</p>
      </div>

    </div>

    <!-- RIGHT: trust slider (desktop) + ATTOM retry panel. Zoom / In-Home Demo
         are offered only from the Price Rollout slide onward, after the deck. -->
    <div class="right-col">

      <!-- Before/after compare slider — desktop-only sizzle, sits above the
           CTAs. Hidden below 901px so it never competes with the form/CTAs
           for the tight mobile zero-scroll budget. -->
      <div class="front-pitch">
        <div class="cta-kicker">Your free estimate</div>
        <div class="cta-head">
          <img class="cta-avatar" src="/assets/cta-woman-phone.jpg" loading="lazy" decoding="async" alt="" aria-hidden="true">
          <h3>Get Your Home&rsquo;s GutterMaxx Estimate In Under 5 Minutes!</h3>
        </div>
        <ul class="front-pitch-list">
          <li>Measured to your home&rsquo;s actual roofline</li>
          <li>Real pricing for your home &mdash; not a ballpark</li>
          <li>No obligation &mdash; see your price on your own time</li>
        </ul>
      </div>

      <div class="mini-compare" id="miniCompare">
        <div class="mc-frame" id="mcFrame">
          <img class="mc-img mc-before" src="/assets/gutter-before.jpg" loading="lazy" decoding="async" alt="Clogged gutter before GutterMaxx" draggable="false" style="clip-path:inset(0 50% 0 0)">
          <img class="mc-img mc-after" src="/assets/gutter-after.jpg" loading="lazy" decoding="async" alt="Real GutterMaxx no-clog gutter cover installed on a home" draggable="false" style="clip-path:inset(0 0 0 50%)">
          <div class="mc-tag mc-tag-before">BEFORE</div>
          <div class="mc-tag mc-tag-after">AFTER</div>
          <div class="mc-divider" aria-hidden="true"></div>
        </div>
        <p class="mc-caption"><b>4.9&#9733;</b> rated, 40,000+ homes protected</p>
      </div>

      <div class="cta-stack">

      <div class="cta-card cta-retry" id="attomRetryPanel" role="alert" hidden>
        <div class="cta-kicker cta-kicker-warn">We need a bit more info</div>
        <h3 id="attomRetryHeadline">We Need to Verify a Few Property Details</h3>
        <p id="attomRetryMessage">Please retry entering your information in case the information was invalid. We are not finding a property with the info you originally submitted.</p>
        <button type="submit" form="assessmentForm" class="cta-btn cta-btn-primary" id="attomRetrySubmit">
          Update &amp; try again <span class="arw" aria-hidden="true">&rarr;</span>
        </button>
        <div class="cta-retry-actions">
          <button type="button" class="cta-btn cta-btn-secondary" id="attomManualReviewBtn">
            Request Manual Review <span class="arw" aria-hidden="true">&rarr;</span>
          </button>
          <a class="cta-btn cta-btn-secondary" id="attomCallBtn" href="tel:">
            Call <span id="attomCallPhone"></span>
          </a>
        </div>
        <p class="cta-error" id="attomRetryError" role="alert"></p>
      </div>

      </div>

    </div>

  </div>
</div>
</section>
</main>
<span id="year" hidden>2026</span>
<div class="mobile-cta" id="mobileCta" hidden><a class="btn" href="#assessment">Get my estimate</a></div>

<!-- Lightbox -->
<div class="lightbox" id="lightbox" role="dialog" aria-modal="true" aria-label="Project photo">
  <button type="button" id="lightboxClose" aria-label="Close photo">&times;</button>
  <img src="" alt="" id="lightboxImg">
</div>

<!-- OTP verification modal -->
<div class="otp-modal" id="otpModal" role="dialog" aria-modal="true" aria-labelledby="otpTitle">
  <div class="otp-backdrop" data-otp-close></div>
  <div class="otp-panel">
    <button type="button" class="otp-close" id="otpClose" aria-label="Close verification window">&times;</button>
    <div class="otp-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="26" height="26"><rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M9 18h6"/></svg>
    </div>
    <h3 id="otpTitle">Verify your number</h3>
    <p id="otpSubtitle"><span id="otpSubtitleText">We just texted a 6-digit code to </span><strong id="otpPhoneDisplay"></strong>.</p>
    <div class="otp-input-row">
      <input type="text" id="otpCode" inputmode="numeric" maxlength="6" placeholder="000000" autocomplete="one-time-code" aria-label="6-digit verification code">
    </div>
    <p class="otp-error" id="otpError" role="alert"></p>
    <button type="button" class="otp-verify-btn" id="otpVerifyBtn">Verify &amp; continue</button>
    <button type="button" class="otp-resend" id="otpResend">Resend code</button>
    <button type="button" class="otp-resend otp-callme" id="otpCallMe">Call me with the code instead</button>
  </div>
</div>

<!-- Booking modal -->
<div class="booking-modal" id="bookingModal" role="dialog" aria-modal="true" aria-labelledby="bookingTitle">
  <div class="booking-backdrop" data-close></div>
  <div class="booking-panel">
    <div class="booking-head">
      <div>
        <h3 id="bookingTitle">Book your appointment</h3>
        <p id="bookingTerritory"></p>
        <a href="#" id="bookingNewTab" target="_blank" rel="noopener">Open in a new tab</a>
      </div>
      <button type="button" class="booking-close" id="bookingClose" aria-label="Close booking window">&times;</button>
    </div>
    <div class="booking-body">
      <iframe id="bookingFrame" title="GutterMaxx booking calendar" src="" scrolling="yes"></iframe>
    </div>
  </div>
</div>



`;

const LANDING_VERSION = (process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || Date.now().toString(36)).slice(-8);

export default function OnlineEstimate() {
  return (
    <>
      <div dangerouslySetInnerHTML={{ __html: BODY_HTML }} />
      <Script src={`/web-estimate.js?v=${LANDING_VERSION}`} strategy="afterInteractive" />
      <Script src={`/landing.js?v=${LANDING_VERSION}`} strategy="afterInteractive" />
    </>
  );
}
