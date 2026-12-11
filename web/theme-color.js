// The browser chrome follows the header background, so a theme override cannot
// leave the two disagreeing. A classic script after the header, so the colour is
// set before the first paint.
(() => {
  const meta = document.createElement("meta");
  meta.name = "theme-color";
  const sync = () => {
    meta.content = getComputedStyle(document.querySelector(".suite-bar")).backgroundColor;
  };
  sync();
  document.head.append(meta);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", sync);
})();
