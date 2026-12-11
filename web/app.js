import { mountAccount } from "./account-view.js";
import { bindAddPerson } from "./add-person.js";
import { createApi } from "./api.js";
import { byId, el } from "./dom.js";
import { clearNotices, showProblem } from "./notices.js";
import { challengeFor, randomToken } from "./pkce.js";
import { createPeopleView } from "./people-view.js";
import { profileOf } from "./profile.js";
import { createRestore } from "./restore.js";
import { isSignOut, navLinks, resolveRoute } from "./router.js";
import { hideSuiteBar, showSuiteBar } from "./suite-bar.js";
import { decodeClaims, isExpired } from "./token.js";
import { authorizeUrl, logoutUrl, passkeyUrl } from "./urls.js";

const STORAGE = {
  verifier: "pkce_verifier",
  state: "oauth_state",
  token: "id_token",
  access: "access_token",
  route: "return_route",
};

const suiteName = document.querySelector(".suite-name").textContent;
const restore = createRestore({ local: localStorage, tab: sessionStorage });

let config;
let signedIn = false;
let profile;
let session = { api: false, admin: false, address: "" };
let peopleView;

function show(viewId) {
  for (const view of document.querySelectorAll("[data-view]")) {
    view.hidden = view.id !== viewId;
  }
  byId(viewId).querySelector("h1").focus();
}

function setTitle(page) {
  document.title = `${page} - ${suiteName}`;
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

async function authorize(prompt) {
  const verifier = randomToken();
  const state = randomToken();
  sessionStorage.setItem(STORAGE.verifier, verifier);
  sessionStorage.setItem(STORAGE.state, state);
  sessionStorage.setItem(STORAGE.route, location.hash);
  return authorizeUrl(config, redirectUri(), state, await challengeFor(verifier), prompt);
}

async function signIn() {
  restore.prompted();
  location.assign(await authorize());
}

// replace, so Back does not return to a page that only redirects.
async function restoreSession() {
  restore.attempt();
  location.replace(await authorize("none"));
}

function signOut() {
  clearTokens();
  restore.signedOut();
  location.replace(logoutUrl(config, redirectUri()));
}

function leaveSignedIn() {
  signedIn = false;
  hideSuiteBar();
}

function showSignedOut(action = "Sign in") {
  leaveSignedIn();
  setTitle("Sign in");
  byId("sign-in").textContent = action;
  show("signed-out");
}

function expire(banner) {
  clearTokens();
  showSignedOut("Sign in again");
  showProblem(banner);
}

function takePendingSignIn() {
  const pending = {
    state: sessionStorage.getItem(STORAGE.state),
    verifier: sessionStorage.getItem(STORAGE.verifier),
  };
  // The redirect URI carries no fragment, so the route travels in the tab.
  const route = sessionStorage.getItem(STORAGE.route) ?? "";
  sessionStorage.removeItem(STORAGE.state);
  sessionStorage.removeItem(STORAGE.verifier);
  sessionStorage.removeItem(STORAGE.route);
  history.replaceState(null, "", `${location.pathname}${route}`);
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
  restore.signedIn();
}

function tile(app) {
  return el(
    "li",
    {},
    el(
      "a",
      { class: "tile", href: app.url, rel: "noopener" },
      el("span", { class: "tile-name" }, app.name),
      app.description && el("span", { class: "tile-description" }, app.description),
    ),
  );
}

function renderTiles(apps) {
  byId("tiles").replaceChildren(...apps.map(tile));
  byId("no-apps").hidden = apps.length > 0;
}

function privacyLine(app) {
  return el("li", {}, el("strong", {}, app.name), `: ${app.privacy}`);
}

function renderPrivacy(apps) {
  const lines = apps.filter((app) => app.privacy).map(privacyLine);
  byId("privacy-lines").replaceChildren(...lines);
  byId("privacy").hidden = lines.length === 0;
}

// Without the API, or when the list cannot be read, nothing says whether the
// person has one, so the note shows. Only the latest answer counts.
let passkeyCheck = 0;

async function offerPasskey() {
  const check = ++passkeyCheck;
  let missing = true;
  if (session.api) {
    try {
      missing = (await session.client.passkeys()).passkeys.length === 0;
    } catch {
      missing = true;
    }
  }
  if (check === passkeyCheck) {
    byId("passkey-note").hidden = !missing;
  }
}

function renderSuiteBar(route) {
  showSuiteBar({
    apps: config.apps,
    atHome: route.view === "home",
    handle: profile.handle,
    address: session.address || profile.recovery || "",
    links: navLinks(session).map((link) => ({ ...link, current: resolveRoute(link.href, session).view === route.view })),
    onSignOut: signOut,
  });
}

const VIEWS = {
  home: () => {
    show("home");
    offerPasskey();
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
  setTitle(route.title);
  clearNotices();
  renderSuiteBar(route);
  VIEWS[route.view]();
}

async function enterSignedIn(claims) {
  const client = createApi({ getToken: () => sessionStorage.getItem(STORAGE.access), onExpired: expire });
  const me = await client.me();
  // Another tab may have signed out while this one waited.
  if (restore.isSignedOut()) {
    endSession();
    return;
  }
  profile = profileOf(claims);
  session = { api: me !== null, admin: me?.admin === true, address: me?.address ?? "", mailApps: me?.mail_apps !== false, client };
  byId("greeting").textContent = `Welcome, ${profile.handle || "there"}`;
  renderTiles(config.apps);
  renderPrivacy(config.apps);
  for (const link of document.querySelectorAll("[data-passkey]")) {
    link.href = passkeyUrl(config, redirectUri());
  }
  if (session.admin) {
    peopleView = createPeopleView({ api: client, mailApps: session.mailApps });
    bindAddPerson({ api: client, onAdded: () => peopleView.load() });
  }
  signedIn = true;
  renderRoute();
}

function endSession() {
  clearTokens();
  for (const dialog of document.querySelectorAll("dialog[open]")) {
    dialog.close();
  }
  clearNotices();
  showSignedOut();
}

function showError(error, retry) {
  byId("error-text").textContent = error.message;
  byId("retry").onclick = retry;
  leaveSignedIn();
  setTitle("Something went wrong");
  show("error");
}

async function start() {
  show("loading");
  try {
    config = await loadConfig();
    config.apps = config.apps.filter((app) => app.url.startsWith("https://"));
    byId("sign-in").onclick = () => signIn().catch((error) => showError(error, start));
    if (isSignOut(location.hash)) {
      signOut();
      return;
    }

    const params = new URLSearchParams(location.search);
    if (params.has("error")) {
      takePendingSignIn();
      if (!restore.refused(params.get("error"))) {
        throw new Error("Sign-in did not complete. Try again.");
      }
    }
    if (params.has("code")) {
      await completeSignIn(params);
    }
    if (restore.isSignedOut()) {
      clearTokens();
    }
    const claims = storedClaims();
    if (claims) {
      await enterSignedIn(claims);
    } else if (restore.shouldAttempt()) {
      await restoreSession();
    } else {
      showSignedOut();
    }
  } catch (error) {
    // The API client has already shown the sign-in card.
    if (error.code !== "session_expired") {
      showError(error, start);
    }
  }
}

window.addEventListener("hashchange", () => {
  if (config && isSignOut(location.hash)) {
    signOut();
  } else if (signedIn) {
    renderRoute();
  }
});

window.addEventListener("storage", (event) => {
  if (signedIn && restore.endedElsewhere(event)) {
    endSession();
  }
});

start();
