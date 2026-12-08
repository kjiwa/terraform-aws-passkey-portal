import { el } from "./dom.js";

const OPEN = '.menu-trigger[aria-expanded="true"]';

function close(trigger) {
  trigger.setAttribute("aria-expanded", "false");
  trigger.nextElementSibling.hidden = true;
}

function closeAll(except) {
  for (const trigger of document.querySelectorAll(OPEN)) {
    if (trigger !== except) {
      close(trigger);
    }
  }
}

document.addEventListener("pointerdown", (event) => {
  closeAll(event.target.closest(".menu")?.querySelector(".menu-trigger"));
});

function step(list, from, direction) {
  const items = [...list.querySelectorAll(".menu-item")];
  items[(items.indexOf(from) + direction + items.length) % items.length].focus();
}

function identityRow({ name, detail }) {
  return el("li", { class: "menu-identity" },
    el("span", { class: "menu-identity-name" }, name),
    detail && el("span", { class: "menu-identity-detail" }, detail),
  );
}

function menuItem(item, trigger, onSelect) {
  if (item.identity) {
    return identityRow(item.identity);
  }
  const node = item.href
    ? el("a", { class: "menu-item", href: item.href, rel: item.rel, "aria-current": item.current === true ? "page" : item.current || null }, item.label)
    : el("button", { type: "button", class: "menu-item", "data-key": item.key }, item.label);
  node.addEventListener("click", () => {
    close(trigger);
    trigger.focus();
    if (!item.href) {
      onSelect(item.key);
    }
  });
  return el("li", {}, node);
}

// A disclosure: the trigger reveals a list of links and buttons, Escape closes
// it and returns focus to the trigger. An identity item is a row that names who
// is signed in and takes no focus.
export function createMenu({ id, label, text = "Actions", triggerClass = "button", items, onSelect }) {
  const trigger = el("button", {
    type: "button",
    class: `${triggerClass} menu-trigger`,
    "aria-expanded": "false",
    "aria-controls": id,
    "aria-label": label,
  }, el("span", { class: "menu-text" }, text));
  const list = el("ul", { class: "menu-list", id, hidden: true }, ...items.map((item) => menuItem(item, trigger, onSelect)));
  const menu = el("div", { class: "menu" }, trigger, list);
  // Safari does not focus a clicked item, so focusout would hide it first.
  list.addEventListener("mousedown", (event) => event.preventDefault());

  trigger.addEventListener("click", () => {
    const opening = trigger.getAttribute("aria-expanded") !== "true";
    closeAll(trigger);
    if (opening) {
      trigger.setAttribute("aria-expanded", "true");
      list.hidden = false;
      list.querySelector(".menu-item").focus();
    } else {
      close(trigger);
    }
  });
  menu.addEventListener("keydown", (event) => {
    if (trigger.getAttribute("aria-expanded") !== "true") {
      return;
    }
    if (event.key === "Escape") {
      close(trigger);
      trigger.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      step(list, document.activeElement, event.key === "ArrowDown" ? 1 : -1);
    }
  });
  menu.addEventListener("focusout", (event) => {
    if (!menu.contains(event.relatedTarget)) {
      close(trigger);
    }
  });
  return menu;
}
