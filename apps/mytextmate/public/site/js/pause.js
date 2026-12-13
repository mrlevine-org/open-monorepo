// "Pause animations" in the footer stops everything that moves on its own: the stats ticker, the carousels, and the
// home page's typing headline with its blinking cursor (WCAG 2.2.2; one footer link, decided 2026-11-05). The choice is
// remembered across pages, and a device set to reduce motion starts paused.
(function () {
  var KEY = "pauseMotion";
  var stored = null;
  try {
    stored = localStorage.getItem(KEY);
  } catch (e) {}
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var paused = stored ? stored === "1" : !!reduce;
  var buttons = document.querySelectorAll(".pause-motion");

  // Webflow keeps each carousel's timer in its own jQuery's data (".wSlider"), not the page's later jQuery, so it's read
  // off the element. With no timer, hovering off a carousel doesn't restart it either.
  function sliderData(el) {
    var keys = Object.keys(el);
    for (var i = 0; i < keys.length; i++) {
      var store = keys[i].indexOf("jQuery") === 0 && el[keys[i]];
      if (store && store[".wSlider"]) return store[".wSlider"];
    }
    return null;
  }
  function eachSlider(fn) {
    var sliders = document.querySelectorAll(".w-slider");
    for (var i = 0; i < sliders.length; i++) {
      var data = sliderData(sliders[i]);
      if (data && data.config && data.config.autoplay) fn(data);
    }
  }

  function apply() {
    if (paused) {
      eachSlider(function (data) {
        clearTimeout(data.timerId);
        data.timerId = null;
        data.hasTimer = false;
      });
      if (window.typed) {
        window.typed.destroy();
        window.typed = null;
        var first = document.querySelector("#typed-strings p");
        var headline = document.getElementById("typed-text");
        if (first && headline) headline.textContent = first.textContent;
      }
    } else {
      // Webflow's redraw starts a timer for each carousel that has none.
      if (window.Webflow && window.Webflow.require) window.Webflow.require("slider").redraw();
      if (window.Typed && window.typedOptions && !window.typed && document.getElementById("typed-text")) {
        document.getElementById("typed-text").textContent = "";
        window.typed = new window.Typed("#typed-text", window.typedOptions);
      }
    }
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].textContent = paused ? "Play animations" : "Pause animations";
      buttons[i].setAttribute("aria-pressed", paused ? "true" : "false");
    }
  }

  for (var i = 0; i < buttons.length; i++) {
    buttons[i].addEventListener("click", function () {
      paused = !paused;
      try {
        localStorage.setItem(KEY, paused ? "1" : "0");
      } catch (e) {}
      apply();
    });
  }

  // After Webflow has set up the carousels.
  if (window.Webflow && window.Webflow.push) window.Webflow.push(apply);
  else apply();
})();
