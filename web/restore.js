// Tokens live in one tab, but Cognito's session cookie serves the whole
// browser. The marker says this browser signed in, so a tab without a token
// asks Cognito once, without a prompt, before it shows the sign-in card.

const MARKER = "signed_in";
const ATTEMPT = "silent_sign_in";

export function createRestore({ local, tab }) {
  function answerAttempt() {
    const pending = tab.getItem(ATTEMPT) === "pending";
    if (pending) {
      tab.setItem(ATTEMPT, "answered");
    }
    return pending;
  }

  return {
    // Once per tab, so a redirect that keeps failing cannot loop.
    shouldAttempt: () => local.getItem(MARKER) === "yes" && tab.getItem(ATTEMPT) === null,
    attempt: () => tab.setItem(ATTEMPT, "pending"),
    // A sign-in the person started supersedes an unanswered silent one.
    prompted: () => tab.setItem(ATTEMPT, "answered"),
    // True when the error means "show the card" rather than "report it".
    refused(error) {
      const silent = answerAttempt();
      // Not a removal: other tabs hold tokens that may still be valid.
      if (silent && error === "login_required") {
        local.setItem(MARKER, "expired");
      }
      return silent || error === "login_required";
    },
    signedIn() {
      local.setItem(MARKER, "yes");
      tab.removeItem(ATTEMPT);
    },
    signedOut: () => local.removeItem(MARKER),
    // Only a sign-out removes the marker.
    isSignedOut: () => local.getItem(MARKER) === null,
    // A storage event from another tab of this browser.
    endedElsewhere: (event) => event.key === MARKER && event.newValue === null,
  };
}
