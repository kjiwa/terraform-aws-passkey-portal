const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const LENGTH = 28;

export function randomString(random, alphabet, length) {
  return Array.from({ length }, () => alphabet[random(alphabet.length)]).join("");
}

export function generatePassword(random) {
  return randomString(random, ALPHABET, LENGTH);
}
