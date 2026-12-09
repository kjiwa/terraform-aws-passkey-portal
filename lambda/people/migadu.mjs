const BASE_URL = "https://api.migadu.com/v1";
const TIMEOUT_MS = 10_000;

export class MigaduError extends Error {
  constructor(status) {
    super(`Migadu answered with status ${status}.`);
    this.name = "MigaduError";
    this.status = status;
  }
}

export function createMigadu({ fetch = globalThis.fetch, username, tokens, domain }) {
  const base = `${BASE_URL}/domains/${encodeURIComponent(domain)}`;

  async function send(method, path, body) {
    const authorization = `Basic ${Buffer.from(`${username}:${await tokens.get()}`).toString("base64")}`;
    return fetch(`${base}${path}`, {
      method,
      headers: { authorization, "content-type": "application/json", accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  async function call(method, path, body) {
    let response = await send(method, path, body);
    if (response.status === 401) {
      tokens.drop();
      response = await send(method, path, body);
    }
    if (!response.ok) {
      throw new MigaduError(response.status);
    }
    const text = await response.text();
    return text ? JSON.parse(text) : {};
  }

  const mailbox = (handle) => `/mailboxes/${encodeURIComponent(handle)}`;

  const identities = (handle) => `${mailbox(handle)}/identities`;

  return {
    getMailbox: (handle) => call("GET", mailbox(handle)),
    createMailbox: (fields) => call("POST", "/mailboxes", fields),
    updateMailbox: (handle, fields) => call("PUT", mailbox(handle), fields),
    deleteMailbox: (handle) => call("DELETE", mailbox(handle)),
    listMailboxes: async () => (await call("GET", "/mailboxes")).mailboxes ?? [],
    listAliases: async () => (await call("GET", "/aliases")).address_aliases ?? [],
    listIdentities: async (handle) => (await call("GET", identities(handle))).identities ?? [],
    createIdentity: (handle, fields) => call("POST", identities(handle), fields),
    deleteIdentity: (handle, localPart) => call("DELETE", `${identities(handle)}/${encodeURIComponent(localPart)}`),
  };
}
