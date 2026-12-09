import { confirmAction } from "./dialogs.js";
import { el, errorState } from "./dom.js";
import { announce, clearNotices, showProblem } from "./notices.js";
import { hostAndPort } from "./profile.js";
import { labelError } from "./validate.js";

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
    el("p", { class: "hint" }, "Do not add security keys inside webmail. Add passkeys and security keys here, through the portal; webmail signs you in through it."),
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
  );
}

function aliasForm(api, onAdded) {
  const input = el("input", {
    id: "alias-label",
    class: "input",
    autocomplete: "off",
    autocapitalize: "none",
    spellcheck: "false",
    "aria-describedby": "alias-label-hint alias-label-error",
  });
  const fieldError = el("p", { class: "field-error", id: "alias-label-error" });
  const submit = el("button", { type: "submit", class: "button primary" }, "Add alias");
  const problem = el("p", { class: "problem-text", role: "alert" });
  const form = el(
    "form",
    { novalidate: true },
    el(
      "div",
      { class: "field" },
      el("label", { for: "alias-label" }, "Label"),
      input,
      el("p", { class: "hint", id: "alias-label-hint" }, "Name the site, such as shop. Random characters are added after it."),
      fieldError,
    ),
    el("p", { class: "buttons" }, submit),
    problem,
  );

  const setFieldError = (text) => {
    fieldError.textContent = text;
    if (text) {
      input.setAttribute("aria-invalid", "true");
    } else {
      input.removeAttribute("aria-invalid");
    }
  };

  input.addEventListener("input", () => setFieldError(""));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const label = input.value.trim();
    const error = labelError(label);
    setFieldError(error);
    problem.textContent = "";
    if (error) {
      input.focus();
      return;
    }
    clearNotices();
    submit.disabled = true;
    submit.textContent = "Adding";
    try {
      const added = await api.addAlias(label);
      form.reset();
      announce(`Added ${added.address}.`);
      await onAdded();
    } catch (failure) {
      problem.textContent = failure.message;
    } finally {
      submit.disabled = false;
      submit.textContent = "Add alias";
    }
  });
  return form;
}

async function copyAddress(address) {
  clearNotices();
  try {
    await navigator.clipboard.writeText(address);
    announce(`Copied ${address}.`);
  } catch {
    showProblem("Could not copy. Select the address and copy it by hand.");
  }
}

function aliasList(aliases, onDelete) {
  if (aliases.length === 0) {
    return el("p", { class: "hint" }, "No aliases yet.");
  }
  return facts(
    aliases.map((alias) => {
      const copy = el("button", { type: "button", class: "button", "aria-label": `Copy ${alias.address}` }, "Copy");
      copy.addEventListener("click", () => copyAddress(alias.address));
      const remove = el("button", { type: "button", class: "button", "aria-label": `Delete ${alias.address}` }, "Delete");
      remove.addEventListener("click", () => onDelete(alias));
      const label = alias.local_part.slice(0, alias.local_part.lastIndexOf("."));
      return [label, el("div", { class: "alias" }, el("span", {}, alias.address), el("span", { class: "alias-actions" }, copy, remove))];
    }),
  );
}

function aliasesCard(api) {
  const heading = el("h2", { id: "aliases-title", tabindex: "-1" }, "Mail aliases");
  const list = el("div", {});

  const refresh = async () => {
    try {
      list.replaceChildren(aliasList((await api.aliases()).aliases, remove));
    } catch (error) {
      list.replaceChildren(errorState(error.message, load));
    }
  };
  const load = () => {
    list.replaceChildren(el("div", { class: "skeleton", "aria-hidden": "true" }));
    return refresh();
  };
  const remove = async (alias) => {
    const confirmed = await confirmAction({
      title: "Delete this alias?",
      paragraphs: [`Mail sent to ${alias.address} will bounce.`],
      confirmLabel: "Delete",
    });
    if (!confirmed) {
      return;
    }
    clearNotices();
    try {
      await api.removeAlias(alias.local_part);
      announce(`Deleted ${alias.address}.`);
    } catch (error) {
      showProblem(error.message);
    }
    await refresh();
    heading.focus();
  };

  load();
  return el(
    "section",
    { class: "card", "aria-labelledby": "aliases-title" },
    heading,
    el("p", { class: "hint" }, "Give each site its own address. Mail to it arrives in your inbox. Reply from the alias to keep your own address private. Delete one to stop its mail."),
    aliasForm(api, refresh),
    list,
  );
}

export function mountAccount(body, { api, session, profile, passkeyHref }) {
  const cards = [signInCard({ session, profile, passkeyHref }), session.mailApps && mailCard(api), aliasesCard(api)];
  body.replaceChildren(...cards.filter(Boolean));
}
