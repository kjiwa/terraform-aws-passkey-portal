import { challengeFor, randomToken } from "./pkce.js";
import { decodeClaims, isExpired } from "./token.js";

const STORAGE = { verifier: "pkce_verifier", state: "oauth_state", token: "id_token" };
const SCOPES = "openid email profile";

const byId = (id) => document.getElementById(id);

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

function storedClaims() {
  const token = sessionStorage.getItem(STORAGE.token);
  if (!token) {
    return null;
  }
  try {
    const claims = decodeClaims(token);
    return isExpired(claims) ? null : claims;
  } catch {
    return null;
  }
}

async function signIn(config) {
  const verifier = randomToken();
  const state = randomToken();
  sessionStorage.setItem(STORAGE.verifier, verifier);
  sessionStorage.setItem(STORAGE.state, state);
  const query = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: redirectUri(),
    scope: SCOPES,
    state,
    code_challenge: await challengeFor(verifier),
    code_challenge_method: "S256",
  });
  location.assign(`https://${config.authHost}/oauth2/authorize?${query}`);
}

function signOut(config) {
  sessionStorage.removeItem(STORAGE.token);
  const query = new URLSearchParams({ client_id: config.clientId, logout_uri: redirectUri() });
  location.assign(`https://${config.authHost}/logout?${query}`);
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

async function completeSignIn(config, params) {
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
  if (!tokens.id_token) {
    throw new Error("The sign-in response had no ID token. Start again.");
  }
  sessionStorage.setItem(STORAGE.token, tokens.id_token);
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

function showSignedIn(config, claims) {
  const name = claims["cognito:username"] ?? claims.email ?? "there";
  byId("greeting").textContent = `Welcome, ${name}`;
  byId("account").textContent = claims.email ?? "";
  renderTiles(config.apps);
  show("signed-in");
}

function showError(error, retry) {
  byId("error-text").textContent = error.message;
  byId("retry").onclick = retry;
  show("error");
}

async function start() {
  byId("host").textContent = location.hostname;
  show("loading");
  try {
    const config = await loadConfig();
    byId("sign-in").onclick = () => signIn(config).catch((error) => showError(error, start));
    byId("sign-out").onclick = () => signOut(config);

    const params = new URLSearchParams(location.search);
    if (params.has("error")) {
      takePendingSignIn();
      throw new Error("Sign-in did not complete. Try again.");
    }
    if (params.has("code")) {
      await completeSignIn(config, params);
    }
    const claims = storedClaims();
    if (claims) {
      showSignedIn(config, claims);
    } else {
      show("signed-out");
    }
  } catch (error) {
    showError(error, start);
  }
}

start();
