// Hash routes. A route the session cannot open is the same as one that does not exist.

const ROUTES = {
  "/": { view: "home", title: "Home", label: "Home", needs: [] },
  "/account": { view: "account", title: "Account", label: "Account", needs: ["api"] },
  "/people": { view: "people", title: "People", label: "People", needs: ["api", "admin"] },
};

const NOT_FOUND = { view: "not-found", title: "Page not found" };

const allowed = (route, session) => route.needs.every((need) => session[need]);

export function resolveRoute(hash, session) {
  const path = hash === "" || hash === "#" ? "#/" : hash;
  const route = path.startsWith("#/") ? ROUTES[path.slice(1)] : undefined;
  if (!route || !allowed(route, session)) {
    return NOT_FOUND;
  }
  return { view: route.view, title: route.title };
}

export function navLinks(session) {
  if (!session.api) {
    return [];
  }
  return Object.entries(ROUTES)
    .filter(([, route]) => allowed(route, session))
    .map(([path, route]) => ({ href: `#${path}`, label: route.label }));
}
