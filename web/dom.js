export const byId = (id) => document.getElementById(id);

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value == null) {
      continue;
    }
    node.setAttribute(name, value === true ? "" : value);
  }
  node.append(...children.filter((child) => child !== false && child != null));
  return node;
}

export function skeletonRows(count, { short = false } = {}) {
  return el(
    "ul",
    { class: short ? "rows short" : "rows", "aria-hidden": "true" },
    ...Array.from({ length: count }, () => el("li", { class: "row skeleton" })),
  );
}

export function errorState(message, retry) {
  const button = el("button", { type: "button", class: "button primary" }, "Try again");
  button.addEventListener("click", retry);
  return el("div", { class: "card" }, el("p", { class: "problem-text", role: "alert" }, message), button);
}
