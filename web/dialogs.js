import { byId, el } from "./dom.js";

export function confirmAction({ title, paragraphs, confirmLabel }) {
  const dialog = byId("confirm-dialog");
  byId("confirm-title").textContent = title;
  byId("confirm-body").replaceChildren(...paragraphs.map((text) => el("p", {}, text)));
  byId("confirm-ok").textContent = confirmLabel;
  dialog.returnValue = "";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true });
    dialog.showModal();
  });
}
