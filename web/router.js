// Hash routes. A route the session cannot open is the same as one that does not exist.

// A label puts a route in the account menu; Home is in the app switcher.
const ROUTES = {
  "/": { view: "home", title: "Home", needs: [] },
  "/account": { view: "account", title: "Account", label: "Account", needs: ["api"] },
  "/people": { view: "people", title: "People", label: "People", needs: ["api", "admin"] },
};

const NOT_FOUND = { view: "not-found", title: "Page not found" };

const allowed = (route, session) => route.needs.every((need) => session[need]);

// Other apps link here, so it works with or without a session.
export const isSignOut = (hash) => hash === "#/sign-out";

export function resolveRoute(hash, session) {
  const path = hash === "" || hash === "#" ? "#/" : hash;
  const route = path.startsWith("#/") ? ROUTES[path.slice(1)] : undefined;
  if (!route || !allowed(route, session)) {
    return NOT_FOUND;
  }
  return { view: route.view, title: route.title };
}

export function navLinks(session) {
  return Object.entries(ROUTES)
    .filter(([, route]) => route.label && allowed(route, session))
    .map(([path, route]) => ({ href: `#${path}`, label: route.label }));
}
