import { byId } from "./dom.js";
import { announce } from "./notices.js";
import { fieldForError, validatePerson } from "./validate.js";

const FIELDS = { handle: byId("add-handle"), email: byId("add-email") };

function setError(field, text) {
  const input = FIELDS[field];
  byId(`add-${field}-error`).textContent = text ?? "";
  if (text) {
    input.setAttribute("aria-invalid", "true");
  } else {
    input.removeAttribute("aria-invalid");
  }
}

function setProblem(text) {
  byId("add-problem").textContent = text;
}

function showErrors(errors) {
  for (const field of Object.keys(FIELDS)) {
    setError(field, errors[field]);
  }
  FIELDS[Object.keys(FIELDS).find((field) => errors[field])]?.focus();
}

function reset() {
  byId("add-form").reset();
  showErrors({});
  setProblem("");
}

function successMessage({ handle, created }) {
  return created
    ? `Added "${handle}". An invitation was sent to their recovery email.`
    : `"${handle}" already had an account, so it was updated and no invitation was sent.`;
}

export function bindAddPerson({ api, onAdded }) {
  const dialog = byId("add-dialog");
  const submit = byId("add-submit");

  byId("add-person").addEventListener("click", () => {
    reset();
    dialog.showModal();
  });
  byId("add-cancel").addEventListener("click", () => dialog.close());
  for (const [field, input] of Object.entries(FIELDS)) {
    input.addEventListener("input", () => setError(field, ""));
  }

  byId("add-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const details = { handle: FIELDS.handle.value.trim(), email: FIELDS.email.value.trim() };
    const errors = validatePerson(details);
    showErrors(errors);
    setProblem("");
    if (Object.keys(errors).length > 0) {
      return;
    }
    submit.disabled = true;
    submit.textContent = "Adding";
    try {
      const added = await api.addPerson({
        handle: details.handle,
        recovery_email: details.email,
        admin: byId("add-admin").checked,
      });
      dialog.close();
      announce(successMessage(added));
      onAdded(added.handle);
    } catch (error) {
      const field = fieldForError(error.code);
      if (field) {
        showErrors({ [field]: error.message });
      } else {
        setProblem(error.message);
      }
    } finally {
      submit.disabled = false;
      submit.textContent = "Add person";
    }
  });
}
