const domainSuggestions = new Map([
  ["gamil.com", "gmail.com"],
  ["gmal.com", "gmail.com"],
  ["gmai.com", "gmail.com"],
  ["gmial.com", "gmail.com"],
  ["hotmial.com", "hotmail.com"],
  ["hotmail.con", "hotmail.com"],
  ["outlok.com", "outlook.com"],
  ["yaho.com", "yahoo.com"],
]);

export function suggestEmailCorrection(email) {
  const normalized = email.trim().toLowerCase();
  const separator = normalized.lastIndexOf("@");
  if (separator < 1) return null;
  const suggestion = domainSuggestions.get(normalized.slice(separator + 1));
  return suggestion ? `${normalized.slice(0, separator)}@${suggestion}` : null;
}
