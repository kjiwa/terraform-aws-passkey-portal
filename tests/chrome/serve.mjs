// Serves web/ as the module does: templated HTML, the CSP read from locals.tf,
// and fixtures for the API, with strings long enough to expose overflow.
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const AUTH = "auth.example.com";
const SUITE = "Example Suite";
const HANDLE = "kai";
export const STATUS_URL = "https://status.example.net/";

const TYPES = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", svg: "image/svg+xml", json: "application/json" };

export const APPS = [
  { name: "Documents and spreadsheets for the whole household", url: "https://docs.example.net/", description: "Write, calculate and plan together, with a very long description that has to wrap inside its tile without widening it.", privacy: "Saved encrypted. Your sign-in unlocks it, so the person who runs this suite could unlock it too, and so could anyone who takes over that person's account." },
  { name: "Mail", url: "https://mail.example.net/", description: null, privacy: "Encrypted between mail servers and stored by the mail provider, who can read it. Share private things in Documents instead." },
  { name: "Photographs-of-the-extended-family-reunion-in-the-mountains", url: "https://photos.example.net/", privacy: "Kept-at-https://photos.example.net/a-single-unbroken-run-of-text-that-is-longer-than-the-card-is-wide-at-any-phone-width" },
  { name: "Calendars and contacts", url: "https://cal.example.net/", description: "Shared calendars." },
  { name: "Wiki", url: "https://wiki.example.net/" },
];

// A household-sized suite: three apps whose text mostly fits one line, for the layout checks.
export const SUITE_APPS = [
  { name: "Chat", url: "https://chat.example.net/", description: "Chat with everyone here.", privacy: "Encrypted on your devices. Site administrators can't read it." },
  { name: "Docs", url: "https://docs.example.net/", description: "Documents, boards and shared folders.", privacy: "Encrypted. Your sign-in unlocks them, so site administrators could open them too." },
  { name: "Mail", url: "https://mail.example.net/", description: "Mail, contacts and calendar.", privacy: "Our mail provider and site administrators can read it. Open it in webmail only, and put sensitive things in Docs." },
];

const PEOPLE = [
  { handle: "bartholomew-featherstonehaugh-x", status: "invited", admin: true, mailbox: false, recovery_email: "bartholomew.featherstonehaugh.the.third+recovery@a-very-long-subdomain.example.org" },
  { handle: HANDLE, status: "active", admin: true, mailbox: true, recovery_email: "kai@example.org" },
];

function contentSecurityPolicy() {
  const locals = readFileSync(`${ROOT}/locals.tf`, "utf8");
  return [...locals.match(/csp = join\("; ", \[([\s\S]*?)\]\)/)[1].matchAll(/"([^"]*)"/g)]
    .map((match) => match[1].replace("${local.auth_host}", AUTH))
    .join("; ");
}

export const ALIASES = ["shop.k7f3q", `${"a".repeat(24)}.zz9zz`].map((local_part) => ({ local_part, address: `${local_part}@example.com` }));

export const PASSKEYS = [
  { id: "short-one", name: "KeePassDX", created_at: "2026-01-15T12:00:00.000Z", attachment: "cross-platform" },
  { id: "long_two=", name: `Security key ${"inthedrawerbythefrontdoor".repeat(5)}`, created_at: "2026-03-20T12:00:00.000Z", attachment: null },
];

function fixture(path, { apps, mailApps, theme }) {
  const json = (value) => ["json", JSON.stringify(value)];
  const icon = () => ["svg", readFileSync(`${ROOT}/web/brand/icon.svg`)];
  const fixed = {
    "/config.json": () => json({ authHost: AUTH, clientId: "client123", apps }),
    "/api/me": () => json({ admin: true, address: `${HANDLE}@example.com`, mail_apps: mailApps }),
    "/api/me/aliases": () => json({ aliases: ALIASES }),
    "/api/me/passkeys": () => json({ passkeys: PASSKEYS }),
    "/api/me/mail-password": () => json({ address: `${HANDLE}@example.com`, password: "x".repeat(64), imap: "imap.example.net:993", smtp: "smtp.example.net:465", dav: "dav.example.net:443" }),
    "/api/people": () => json({ people: PEOPLE }),
    "/fonts.css": () => ["css", ""],
    "/theme.css": () => ["css", `${readFileSync(`${ROOT}/web/brand/theme.css`)}\n${theme}`],
    "/icon.svg": icon,
    "/logo": icon,
  };
  return fixed[path]?.() ?? null;
}

// The one template directive the pages use.
const STATUS_BLOCK = /%\{ if status_url != null ~\}\n([\s\S]*?)%\{ endif ~\}\n/g;

const render = (body, statusUrl) =>
  body.replace(STATUS_BLOCK, (_, block) => (statusUrl ? block : "")).replaceAll("${suite_name}", SUITE).replaceAll("${status_url}", statusUrl ?? "");

function page(path, statusUrl) {
  const name = path === "/" ? "index.html" : path.slice(1);
  if (!/^[a-z0-9-]+\.(html|js|css)$/.test(name) || !existsSync(`${ROOT}/web/${name}`)) {
    return null;
  }
  const type = name.split(".").pop();
  const body = readFileSync(`${ROOT}/web/${name}`, "utf8");
  return [type, type === "html" ? render(body, statusUrl) : body];
}

export function serve(port = 0, { statusUrl = STATUS_URL, apps = APPS, mailApps = true, theme = "" } = {}) {
  const csp = contentSecurityPolicy();
  const server = createServer((request, response) => {
    const path = new URL(request.url, "http://x").pathname;
    const found = fixture(path, { apps, mailApps, theme }) ?? page(path, statusUrl);
    const [type, body] = found ?? ["html", "not found"];
    response.writeHead(found ? 200 : 404, { "Content-Type": TYPES[type], "Content-Security-Policy": csp, "X-Content-Type-Options": "nosniff" });
    response.end(body);
  });
  return new Promise((done) => server.listen(port, "127.0.0.1", () => done({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

export const fakeSession = () => {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${part({ alg: "none" })}.${part({ "cognito:username": HANDLE, email: "kai@example.org", exp: 4102444800 })}.x`;
  return `localStorage.setItem("signed_in", "yes"); sessionStorage.setItem("id_token", ${JSON.stringify(token)}); sessionStorage.setItem("access_token", "a");`;
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await serve(Number(process.env.PORT) || 8701);
  console.log(url);
}
