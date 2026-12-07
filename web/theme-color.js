// The browser chrome follows the header background, so a theme override cannot
// leave the two disagreeing. The HTML carries the default colours for the
// moment before this runs.
const scheme = matchMedia("(prefers-color-scheme: dark)");

function syncThemeColor() {
  const color = getComputedStyle(document.querySelector(".suite-bar")).backgroundColor;
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.content = color;
  }
}

syncThemeColor();
scheme.addEventListener("change", syncThemeColor);
