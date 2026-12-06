import "./theme-color.js";
import { mountAccount } from "./account-view.js";
import { bindAddPerson } from "./add-person.js";
import { createApi } from "./api.js";
import { byId, el } from "./dom.js";
import { clearNotices, showProblem } from "./notices.js";
import { challengeFor, randomToken } from "./pkce.js";
import { createPeopleView } from "./people-view.js";
import { profileOf } from "./profile.js";
import { navLinks, resolveRoute } from "./router.js";
import { decodeClaims, isExpired } from "./token.js";
import { authorizeUrl, logoutUrl, passkeyUrl } from "./urls.js";

const STORAGE = {
  verifier: "pkce_verifier",
  state: "oauth_state",
  token: "id_token",
  access: "access_token",
};

let config;
let profile;
let session = { api: false, admin: false, address: "" };
let peopleView;

function show(viewId) {
  for (const view of document.querySelectorAll("[data-view]")) {
    view.hidden = view.id !== viewId;
  }
  byId(viewId).querySelector("h1").focus();
}

async function loadConfig() {
  const response = await fetch("/config.json", { cache: "no-cache" });
  if (!response.ok) {
    throw new Error("The portal settings could not be loaded.");
  }
  return response.json();
}

function redirectUri() {
  return `${location.origin}/`;
}

function clearTokens() {
  sessionStorage.removeItem(STORAGE.token);
  sessionStorage.removeItem(STORAGE.access);
}

function storedClaims() {
  const token = sessionStorage.getItem(STORAGE.token);
  if (!token || !sessionStorage.getItem(STORAGE.access)) {
    return null;
  }
  try {
    const claims = decodeClaims(token);
    return isExpired(claims) ? null : claims;
  } catch {
    return null;
  }
}

async function signIn() {
  const verifier = randomToken();
  const state = randomToken();
  sessionStorage.setItem(STORAGE.verifier, verifier);
  sessionStorage.setItem(STORAGE.state, state);
  location.assign(authorizeUrl(config, redirectUri(), state, await challengeFor(verifier)));
}

function signOut() {
  clearTokens();
  location.assign(logoutUrl(config, redirectUri()));
}

function expire() {
  clearTokens();
  byId("nav").hidden = true;
  show("signed-out");
  showProblem("Your session has ended. Sign in again.");
}

function takePendingSignIn() {
  const pending = {
    state: sessionStorage.getItem(STORAGE.state),
    verifier: sessionStorage.getItem(STORAGE.verifier),
  };
  sessionStorage.removeItem(STORAGE.state);
  sessionStorage.removeItem(STORAGE.verifier);
  history.replaceState(null, "", location.pathname);
  return pending;
}

async function completeSignIn(params) {
  const { state: expectedState, verifier } = takePendingSignIn();

  if (!expectedState || !verifier || params.get("state") !== expectedState) {
    throw new Error("The sign-in did not start in this browser tab. Start again.");
  }
  const response = await fetch(`https://${config.authHost}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: config.clientId,
      code: params.get("code"),
      redirect_uri: redirectUri(),
      code_verifier: verifier,
    }),
  });
  if (!response.ok) {
    throw new Error("The sign-in code was rejected. Start again.");
  }
  const tokens = await response.json();
  if (!tokens.id_token || !tokens.access_token) {
    throw new Error("The sign-in response was incomplete. Start again.");
  }
  sessionStorage.setItem(STORAGE.token, tokens.id_token);
  sessionStorage.setItem(STORAGE.access, tokens.access_token);
}

function renderTiles(apps) {
  const tiles = byId("tiles");
  tiles.replaceChildren();
  for (const app of apps) {
    if (!app.url.startsWith("https://")) {
      continue;
    }
    const link = document.createElement("a");
    link.className = "tile";
    link.href = app.url;
    link.rel = "noopener";
    link.textContent = app.name;
    const item = document.createElement("li");
    item.append(link);
    tiles.append(item);
  }
  byId("no-apps").hidden = tiles.childElementCount > 0;
}

function renderNav(route) {
  const links = navLinks(session).map(({ href, label }) => {
    const link = el("a", { class: "navlink", href }, label);
    if (resolveRoute(href, session).view === route.view) {
      link.setAttribute("aria-current", "page");
    }
    return el("li", {}, link);
  });
  byId("nav-links").replaceChildren(...links);
  byId("nav").hidden = false;
}

const VIEWS = {
  home: () => {
    byId("home-account").textContent = session.address || profile.recovery || "";
    show("home");
  },
  account: () => {
    show("account");
    mountAccount(byId("account-body"), { api: session.client, session, profile, passkeyHref: passkeyUrl(config, redirectUri()) });
  },
  people: () => {
    show("people");
    peopleView.load();
  },
  "not-found": () => show("not-found"),
};

function renderRoute() {
  const route = resolveRoute(location.hash, session);
  document.title = `${route.title} - ${location.hostname}`;
  clearNotices();
  renderNav(route);
  VIEWS[route.view]();
}

async function enterSignedIn(claims) {
  const client = createApi({ getToken: () => sessionStorage.getItem(STORAGE.access), onExpired: expire });
  const me = await client.me();
  profile = profileOf(claims);
  session = { api: me !== null, admin: me?.admin === true, address: me?.address ?? "", client };
  byId("greeting").textContent = `Welcome, ${profile.handle || "there"}`;
  renderTiles(config.apps);
  for (const link of document.querySelectorAll("[data-passkey]")) {
    link.href = passkeyUrl(config, redirectUri());
  }
  if (session.admin) {
    peopleView = createPeopleView({ api: client });
    bindAddPerson({ api: client, onAdded: () => peopleView.load() });
  }
  renderRoute();
}

function showError(error, retry) {
  byId("error-text").textContent = error.message;
  byId("retry").onclick = retry;
  byId("nav").hidden = true;
  show("error");
}

async function start() {
  document.title = location.hostname;
  byId("host").textContent = location.hostname;
  show("loading");
  try {
    config = await loadConfig();
    byId("sign-in").onclick = () => signIn().catch((error) => showError(error, start));
    byId("sign-out").onclick = signOut;

    const params = new URLSearchParams(location.search);
    if (params.has("error")) {
      takePendingSignIn();
      throw new Error("Sign-in did not complete. Try again.");
    }
    if (params.has("code")) {
      await completeSignIn(params);
    }
    const claims = storedClaims();
    if (claims) {
      await enterSignedIn(claims);
    } else {
      show("signed-out");
    }
  } catch (error) {
    showError(error, start);
  }
}

window.addEventListener("hashchange", () => {
  if (session.client && !byId("nav").hidden) {
    renderRoute();
  }
});

start();
