/* GutterMaxx online estimate embed for guttermaxx.com.
   WordPress: <div id="gm-online-estimate"></div><script src="https://go.guttermaxx.com/embed.js" async></script>
   Passes the page's query string (website form hand-off: ?first_name=...&phone=...)
   to the estimate, sizes the frame to its content, and goes full screen
   for the text-code popup, booking calendar and the estimate deck. */
(function () {
  var me = document.currentScript;
  var ORIGIN = me && me.src ? new URL(me.src).origin : "https://go.guttermaxx.com";
  function mount() {
    var host = document.getElementById("gm-online-estimate");
    if (!host || host.getAttribute("data-mounted")) return;
    host.setAttribute("data-mounted", "1");
    var f = document.createElement("iframe");
    f.src = ORIGIN + "/online-estimate" + (location.search || "");
    f.title = "GutterMaxx online estimate";
    f.allow = "autoplay; fullscreen; clipboard-write";
    f.setAttribute("scrolling", "no");
    f.style.cssText = "display:block;width:100%;border:0;height:2400px;background:#fff";
    host.appendChild(f);
    var inline = f.style.cssText, prevOverflow = "", isFull = false, lastH = 2400;
    window.addEventListener("message", function (e) {
      if (e.origin !== ORIGIN || !e.data || e.data.gm !== "online-estimate") return;
      var d = e.data;
      if (d.type === "height" && !isFull) { lastH = Math.max(600, d.h | 0); f.style.height = lastH + "px"; }
      if (d.type === "full") {
        if (d.on && !isFull) {
          isFull = true; prevOverflow = document.documentElement.style.overflow;
          document.documentElement.style.overflow = "hidden";
          f.setAttribute("scrolling", "yes");
          f.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;height:100dvh;border:0;z-index:2147483646;background:#fff";
        } else if (!d.on && isFull) {
          isFull = false; document.documentElement.style.overflow = prevOverflow;
          f.setAttribute("scrolling", "no");
          f.style.cssText = inline; f.style.height = lastH + "px";
        }
      }
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
