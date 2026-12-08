// The signed-in half of the suite bar: the app switcher and the account menu.

import { byId } from "./dom.js";
import { createMenu } from "./menu.js";

function switcher(apps, atHome) {
  // The portal is always the current app; only its home is the current page.
  const current = atHome ? "page" : "true";
  return createMenu({
    id: "switcher-menu",
    label: "Home, switch app",
    text: "Home",
    triggerClass: "suite-switch",
    items: [
      { href: "#/", label: "Home", current },
      ...apps.map((app) => ({ href: app.url, label: app.name, rel: "noopener" })),
    ],
  });
}

const initials = (handle) => Array.from(handle).slice(0, 2).join("") || "?";

function accountMenu({ handle, address, links, onSignOut }) {
  const identity = handle || address ? [{ identity: { name: handle || address, detail: handle && address } }] : [];
  return createMenu({
    id: "account-menu",
    label: handle ? `Account menu for ${handle}` : "Account menu",
    text: initials(handle),
    triggerClass: "suite-avatar",
    items: [...identity, ...links, { key: "sign-out", label: "Sign out" }],
    onSelect: onSignOut,
  });
}

export function showSuiteBar({ apps, atHome, handle, address, links, onSignOut }) {
  byId("switcher").replaceChildren(switcher(apps, atHome));
  byId("account-nav").replaceChildren(accountMenu({ handle, address, links, onSignOut }));
  byId("switcher").hidden = false;
  byId("account-nav").hidden = false;
}

export function hideSuiteBar() {
  byId("switcher").hidden = true;
  byId("account-nav").hidden = true;
}
