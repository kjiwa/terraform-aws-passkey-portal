export function profileOf(claims) {
  return {
    handle: claims["cognito:username"] ?? "",
    recovery: claims.email || null,
  };
}

export function hostAndPort(endpoint) {
  const [host, port] = endpoint.split(":");
  return port ? `${host}, port ${port}` : host;
}
