import assert from "node:assert/strict";
import { test } from "node:test";

import { authorizeUrl, logoutUrl, passkeyUrl } from "../urls.js";

const config = { authHost: "auth.example.com", clientId: "client123" };
const redirect = "https://example.com/";

test("authorizeUrl carries the PKCE challenge and state", () => {
  const url = new URL(authorizeUrl(config, redirect, "s1", "c1"));
  assert.equal(`${url.origin}${url.pathname}`, "https://auth.example.com/oauth2/authorize");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    response_type: "code",
    client_id: "client123",
    redirect_uri: redirect,
    scope: "openid email profile aws.cognito.signin.user.admin",
    state: "s1",
    code_challenge: "c1",
    code_challenge_method: "S256",
  });
});

test("authorizeUrl asks Cognito not to prompt when told", () => {
  const url = new URL(authorizeUrl(config, redirect, "s1", "c1", "none"));
  assert.equal(url.searchParams.get("prompt"), "none");
});

test("logoutUrl returns to the portal", () => {
  const url = new URL(logoutUrl(config, redirect));
  assert.equal(url.pathname, "/logout");
  assert.equal(url.searchParams.get("logout_uri"), redirect);
});

test("passkeyUrl uses the managed login passkey page with the authorize parameters", () => {
  const url = new URL(passkeyUrl(config, redirect));
  assert.equal(`${url.origin}${url.pathname}`, "https://auth.example.com/passkeys/add");
  // Managed login returns to redirect_uri with ?result=success and no code,
  // so the page needs no callback handling for it.
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    response_type: "code",
    client_id: "client123",
    redirect_uri: redirect,
    scope: "openid email profile aws.cognito.signin.user.admin",
  });
});
