// The patterns the server enforces, so a typo shows before the request.

const HANDLE = /^[a-z][a-z0-9-]{0,30}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const LABEL = /^[a-z0-9][a-z0-9-]{0,23}$/;

const FIELD_FOR_CODE = {
  invalid_handle: "handle",
  reserved_handle: "handle",
  alias_conflict: "handle",
  invalid_email: "email",
};

export function validatePerson({ handle, email }) {
  const errors = {};
  if (!HANDLE.test(handle)) {
    errors.handle = "Start with a lowercase letter, then use up to 30 more lowercase letters, digits or hyphens.";
  }
  if (!EMAIL.test(email)) {
    errors.email = "Enter an email address such as name@example.com.";
  }
  return errors;
}

export function labelError(label) {
  return LABEL.test(label) ? "" : "Use up to 24 lowercase letters, digits or hyphens, and do not start with a hyphen.";
}

export function fieldForError(code) {
  return FIELD_FOR_CODE[code] ?? null;
}
