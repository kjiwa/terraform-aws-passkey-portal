const BASE_URL = "https://api.migadu.com/v1";
const TIMEOUT_MS = 10_000;

export class MigaduError extends Error {
  constructor(status) {
    super(`Migadu answered with status ${status}.`);
    this.name = "MigaduError";
    this.status = status;
  }
}

export function createMigadu({ fetch = globalThis.fetch, username, token, domain }) {
  const authorization = `Basic ${Buffer.from(`${username}:${token}`).toString("base64")}`;
  const base = `${BASE_URL}/domains/${encodeURIComponent(domain)}`;

  async function call(method, path, body) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { authorization, "content-type": "application/json", accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new MigaduError(response.status);
    }
    const text = await response.text();
    return text ? JSON.parse(text) : {};
  }

  const mailbox = (handle) => `/mailboxes/${encodeURIComponent(handle)}`;

  return {
    getMailbox: (handle) => call("GET", mailbox(handle)),
    createMailbox: (fields) => call("POST", "/mailboxes", fields),
    updateMailbox: (handle, fields) => call("PUT", mailbox(handle), fields),
    deleteMailbox: (handle) => call("DELETE", mailbox(handle)),
    listMailboxes: async () => (await call("GET", "/mailboxes")).mailboxes ?? [],
    listAliases: async () => (await call("GET", "/aliases")).address_aliases ?? [],
  };
}
