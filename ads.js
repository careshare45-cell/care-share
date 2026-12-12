/* Care & Share ad loader — Adsterra, Monetag and Infolinks only. */
(function () {
  "use strict";
  var settings = window.CARESHARE_ADS || {};
  var placements = [
    ["adsterra", "adsterra-slot"],
    ["monetag", "monetag-slot"],
    ["infolinks", "infolinks-slot"]
  ];
  function addSnippet(target, code) {
    var template = document.createElement("template");
    template.innerHTML = String(code || "").trim();
    var fragment = template.content;
    var scripts = Array.prototype.slice.call(fragment.querySelectorAll("script"));
    scripts.forEach(function (oldScript) { oldScript.parentNode.removeChild(oldScript); });
    target.appendChild(fragment);
    scripts.forEach(function (oldScript) {
      var script = document.createElement("script");
      Array.prototype.slice.call(oldScript.attributes).forEach(function (attr) {
        script.setAttribute(attr.name, attr.value);
      });
      if (oldScript.src) { script.src = oldScript.src; script.async = true; }
      else { script.text = oldScript.textContent || ""; }
      target.appendChild(script);
    });
  }
  placements.forEach(function (entry) {
    var item = settings[entry[0]];
    var target = document.getElementById(entry[1]);
    if (!target || !item || item.enabled !== true || !item.code) return;
    try { addSnippet(target, item.code); target.classList.add("ad-active"); }
    catch (error) { console.warn("Care & Share ad placement failed:", entry[0]); }
  });
})();
