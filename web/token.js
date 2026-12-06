// Reads an ID token for display only. The page gates nothing secret, so it
// does not verify the signature: Cognito already did when it issued the token.

export function decodeClaims(token) {
  const payload = token.split(".")[1];
  if (!payload) {
    throw new Error("The ID token is not a JWT.");
  }
  const padded = payload.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function isExpired(claims, nowSeconds = Date.now() / 1000) {
  return typeof claims.exp !== "number" || claims.exp <= nowSeconds;
}
