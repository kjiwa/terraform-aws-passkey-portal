import { confirmAction } from "./dialogs.js";
import { byId, el, errorState, skeletonRows } from "./dom.js";
import { createMenu } from "./menu.js";
import { announce, showProblem } from "./notices.js";

const STATUS_LABELS = { invited: "Invited", active: "Active", disabled: "Disabled" };

const quote = (text) => `"${text}"`;

const ACTIONS = {
  resend: {
    label: "Resend invitation",
    run: (api, handle) => api.resend(handle),
    done: (handle) => `Invitation sent again to ${quote(handle)}.`,
  },
  reset: {
    label: "Reset password",
    run: (api, handle) => api.reset(handle),
    done: (handle) => `${quote(handle)} will be asked to choose a new password the next time they sign in.`,
  },
  disable: {
    label: "Disable",
    run: (api, handle) => api.disable(handle),
    done: (handle) => `${quote(handle)} is disabled.`,
    confirm: (handle, { mailApps }) => ({
      title: `Disable ${quote(handle)}?`,
      paragraphs: [
        `${quote(handle)} can no longer sign in, and is signed out everywhere.`,
        mailApps
          ? "Their mail password is replaced, so mail apps and webmail stop working until you enable them and they copy the new password from their account page."
          : "Their mail password is replaced, so webmail stops working until you enable them.",
      ],
      confirmLabel: "Disable",
    }),
  },
  enable: {
    label: "Enable",
    run: (api, handle) => api.enable(handle),
    done: (handle) => `${quote(handle)} is enabled.`,
  },
  grant: {
    label: "Make admin",
    run: (api, handle) => api.grantAdmin(handle),
    done: (handle) => `${quote(handle)} is now an administrator.`,
  },
  revoke: {
    label: "Remove admin",
    run: (api, handle) => api.revokeAdmin(handle),
    done: (handle) => `${quote(handle)} is no longer an administrator.`,
  },
  delete: {
    label: "Delete",
    run: (api, handle) => api.remove(handle),
    done: (handle) => `${quote(handle)} was deleted.`,
    confirm: (handle) => ({
      title: `Delete ${quote(handle)}?`,
      paragraphs: [
        `This removes the mailbox and the portal account for ${quote(handle)}. Their mail is lost and cannot be recovered.`,
        "Removing them from the CryptPad team is a separate step you do by hand in CryptPad.",
      ],
      confirmLabel: "Delete",
    }),
  },
};

function actionKeys(person) {
  return [
    person.status === "invited" && "resend",
    "reset",
    person.status === "disabled" ? "enable" : "disable",
    person.admin ? "revoke" : "grant",
    "delete",
  ].filter(Boolean);
}

function badge(text, kind) {
  return el("span", { class: `badge ${kind}` }, text);
}

function row(person, onSelect) {
  const menu = createMenu({
    id: `menu-${person.handle}`,
    label: `Actions for ${quote(person.handle)}`,
    items: actionKeys(person).map((key) => ({ key, label: ACTIONS[key].label })),
    onSelect: (key) => onSelect(person, key),
  });
  return el(
    "li",
    { class: "row", "data-handle": person.handle },
    el(
      "div",
      { class: "row-main" },
      el(
        "p",
        { class: "row-title" },
        el("strong", {}, person.handle),
        badge(STATUS_LABELS[person.status] ?? person.status, person.status),
        person.admin && badge("Admin", "admin"),
      ),
      el("p", { class: "row-meta" }, `Recovery email: ${person.recovery_email ?? "not set"}`),
      el("p", { class: "row-meta" }, person.mailbox ? "Has a mailbox" : "No mailbox yet"),
    ),
    menu,
  );
}

function countText(count) {
  return count === 1 ? "1 person has an account here." : `${count} people have an account here.`;
}

export function createPeopleView({ api, mailApps }) {
  const body = byId("people-body");
  const count = byId("people-count");
  const focusHeading = () => document.querySelector("#people h1").focus();

  async function perform(person, key) {
    const action = ACTIONS[key];
    if (action.confirm && !(await confirmAction(action.confirm(person.handle, { mailApps })))) {
      return;
    }
    try {
      await action.run(api, person.handle);
      announce(action.done(person.handle));
    } catch (error) {
      showProblem(error.message);
    }
    await load(person.handle);
  }

  function render(people, focusHandle) {
    count.textContent = countText(people.length);
    if (people.length === 0) {
      body.replaceChildren(el("div", { class: "card" }, el("p", {}, "No one has an account yet. Use Add person to invite the first one.")));
      return;
    }
    const sorted = [...people].sort((a, b) => a.handle.localeCompare(b.handle));
    body.replaceChildren(el("ul", { class: "rows" }, ...sorted.map((person) => row(person, perform))));
    if (focusHandle) {
      const target = [...body.querySelectorAll(".row")].find((item) => item.dataset.handle === focusHandle);
      const trigger = target?.querySelector(".menu-trigger");
      if (trigger) {
        trigger.focus();
      } else {
        focusHeading();
      }
    }
  }

  async function load(focusHandle) {
    body.replaceChildren(skeletonRows(4));
    try {
      render((await api.listPeople()).people, focusHandle);
    } catch (error) {
      body.replaceChildren(
        errorState(error.message, () => {
          focusHeading();
          load();
        }),
      );
    }
  }

  return { load };
}
