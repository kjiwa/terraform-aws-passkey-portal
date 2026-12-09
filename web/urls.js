// URLs on the Cognito managed login domain.

const SCOPES = "openid email profile aws.cognito.signin.user.admin";

function authUrl(config, path, params) {
  return `https://${config.authHost}${path}?${new URLSearchParams(params)}`;
}

export function authorizeUrl(config, redirectUri, state, challenge, prompt) {
  return authUrl(config, "/oauth2/authorize", {
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: redirectUri,
    scope: SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...(prompt && { prompt }),
  });
}

export function logoutUrl(config, redirectUri) {
  return authUrl(config, "/logout", { client_id: config.clientId, logout_uri: redirectUri });
}

// Managed login prompts for a passkey only at sign-up, so an account created by
// an administrator registers one here, from a signed-in session.
export function passkeyUrl(config, redirectUri) {
  return authUrl(config, "/passkeys/add", {
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: redirectUri,
    scope: SCOPES,
  });
}
