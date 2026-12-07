// The signed-in half of the suite bar: the app switcher and the account menu.

import { byId, el } from "./dom.js";
import { createMenu } from "./menu.js";

// The switcher is links in the bar, and one menu where the bar is narrow; the
// stylesheet shows one of the two.
function switcher(apps, atHome) {
  // The portal is always the current app; only its home is the current page.
  const current = atHome ? "page" : "true";
  const items = [
    { href: "#/", label: "Home", current },
    ...apps.map((app) => ({ href: app.url, label: app.name, rel: "noopener" })),
  ];
  const links = items.map(({ href, label, rel, current }) =>
    el("li", {}, el("a", { class: "navlink", href, rel, "aria-current": current }, el("span", {}, label))),
  );
  return [
    el("ul", { class: "suite-links" }, ...links),
    createMenu({ id: "switcher-menu", label: "Home, switch app", text: "Home", items }),
  ];
}

function accountMenu({ handle, links, onSignOut }) {
  return createMenu({
    id: "account-menu",
    label: handle ? `Account menu for ${handle}` : "Account menu",
    text: handle || "Account",
    items: [...links, { key: "sign-out", label: "Sign out" }],
    onSelect: onSignOut,
  });
}

export function showSuiteBar({ apps, atHome, handle, links, onSignOut }) {
  byId("switcher").replaceChildren(...switcher(apps, atHome));
  byId("account-nav").replaceChildren(accountMenu({ handle, links, onSignOut }));
  byId("switcher").hidden = false;
  byId("account-nav").hidden = false;
}

export function hideSuiteBar() {
  byId("switcher").hidden = true;
  byId("account-nav").hidden = true;
}
