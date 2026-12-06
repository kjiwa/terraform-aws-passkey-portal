import { confirmAction } from "./dialogs.js";
import { el, errorState } from "./dom.js";
import { hostAndPort } from "./profile.js";

const HIDDEN = "Hidden";

function facts(rows) {
  return el(
    "dl",
    { class: "facts" },
    ...rows.flatMap(([term, value]) => [el("dt", {}, term), el("dd", {}, value)]),
  );
}

function signInCard({ session, profile, passkeyHref }) {
  return el(
    "section",
    { class: "card", "aria-labelledby": "signin-title" },
    el("h2", { id: "signin-title" }, "Sign-in"),
    facts([
      ["Mailbox address", session.address],
      ["Recovery email", profile.recovery ?? "Not set"],
    ]),
    el("p", { class: "hint" }, "Your recovery email is where invitations and password resets are sent."),
    el("p", { class: "actions" }, el("a", { class: "link", href: passkeyHref }, "Add a passkey"), " to sign in without a password."),
  );
}

// The password lives in this closure until Show swaps it into the page; it is
// never written to the URL, storage or console.
function mailDetails(access, api) {
  let password = access.password;
  let shown = false;

  const secret = el("code", { class: "secret" }, HIDDEN);
  const toggle = el("button", { type: "button", class: "button" }, "Show password");
  const copy = el("button", { type: "button", class: "button" }, "Copy password");
  const regenerate = el("button", { type: "button", class: "button" }, "Make a new password");
  const result = el("p", { class: "hint", role: "status" });
  const problem = el("p", { class: "problem-text", role: "alert" });

  const render = () => {
    secret.textContent = shown ? password : HIDDEN;
    toggle.textContent = shown ? "Hide password" : "Show password";
  };
  const say = (text) => {
    result.textContent = "";
    requestAnimationFrame(() => {
      result.textContent = text;
    });
  };

  toggle.addEventListener("click", () => {
    shown = !shown;
    render();
  });
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(password);
      say("Copied");
    } catch {
      say("Could not copy. Show the password and copy it by hand.");
    }
  });
  regenerate.addEventListener("click", async () => {
    const confirmed = await confirmAction({
      title: "Make a new mail password?",
      paragraphs: [
        "The old password stops working everywhere, including mail apps on your phone and computer.",
        "You will need to enter the new password in each of them.",
      ],
      confirmLabel: "Make a new password",
    });
    if (!confirmed) {
      return;
    }
    problem.textContent = "";
    try {
      password = (await api.rotateMailPassword()).password;
      shown = false;
      render();
      say("New password made. The old one no longer works.");
    } catch (error) {
      problem.textContent = error.message;
    }
  });

  return el(
    "div",
    {},
    facts([
      ["Incoming mail (IMAP)", hostAndPort(access.imap)],
      ["Outgoing mail (SMTP)", hostAndPort(access.smtp)],
      ["Calendar and contacts (CalDAV and CardDAV)", hostAndPort(access.dav)],
      ["Username", access.address],
      ["Password", secret],
    ]),
    el("p", { class: "buttons" }, toggle, copy, regenerate),
    result,
    problem,
  );
}

function mailCard(api) {
  const body = el("div", {});
  const load = async () => {
    body.replaceChildren(el("div", { class: "skeleton", "aria-hidden": "true" }));
    try {
      body.replaceChildren(mailDetails(await api.mailPassword(), api));
    } catch (error) {
      body.replaceChildren(errorState(error.message, load));
    }
  };
  load();
  return el(
    "section",
    { class: "card", "aria-labelledby": "mail-title" },
    el("h2", { id: "mail-title" }, "Mail on your devices"),
    el("p", { class: "hint" }, "Use these settings and your mail password in a mail app on your phone or computer."),
    body,
    el("p", { class: "hint" }, "Do not add security keys inside webmail. Add passkeys and security keys here, through the portal; webmail signs you in through it."),
  );
}

export function mountAccount(body, { api, session, profile, passkeyHref }) {
  body.replaceChildren(signInCard({ session, profile, passkeyHref }), mailCard(api));
}
