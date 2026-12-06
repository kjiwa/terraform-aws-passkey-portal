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
  const items = [...list.querySelectorAll("button")];
  items[(items.indexOf(from) + direction + items.length) % items.length].focus();
}

// A disclosure: the trigger reveals a list of buttons, Escape closes it and
// returns focus to the trigger.
export function createMenu({ id, label, items, onSelect }) {
  const trigger = el("button", {
    type: "button",
    class: "button menu-trigger",
    "aria-expanded": "false",
    "aria-controls": id,
    "aria-label": label,
  }, "Actions");
  const list = el("ul", { class: "menu-list", id, hidden: true });
  for (const item of items) {
    const button = el("button", { type: "button", class: "menu-item", "data-key": item.key }, item.label);
    button.addEventListener("click", () => {
      close(trigger);
      trigger.focus();
      onSelect(item.key);
    });
    list.append(el("li", {}, button));
  }
  const menu = el("div", { class: "menu" }, trigger, list);

  trigger.addEventListener("click", () => {
    const opening = trigger.getAttribute("aria-expanded") !== "true";
    closeAll(trigger);
    if (opening) {
      trigger.setAttribute("aria-expanded", "true");
      list.hidden = false;
      list.querySelector("button").focus();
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
