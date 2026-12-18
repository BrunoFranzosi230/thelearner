// Applies the saved light/dark choice before the page paints, so there is no flash of the wrong theme.
(function () {
  try {
    var t = localStorage.getItem("thelearner.theme");
    if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  } catch (e) {
    /* storage may be blocked: follow the device */
  }
})();
