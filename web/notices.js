import { byId } from "./dom.js";

export function announce(text) {
  const region = byId("status");
  region.textContent = "";
  requestAnimationFrame(() => {
    region.textContent = text;
  });
}

export function showProblem(text) {
  byId("problem").textContent = text;
}

export function clearNotices() {
  byId("status").textContent = "";
  byId("problem").textContent = "";
}
