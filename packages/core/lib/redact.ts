/**
 * A connection string is the one setting that is both routinely logged (it
 * names where a service is pointed) and a live credential. Logging it whole
 * puts the password in journald, CI output and any agent transcript that ever
 * tails those — a leak that outlives the process by however long the logs are
 * retained. Print the redacted form instead; it keeps every part an operator
 * reads a log for (scheme, host, port, database) and drops only the secret.
 */
export const redactUrlCredentials = (url: string): string => {
  const parsed = URL.parse(url);
  if (parsed === null) {
    // Unparseable input may still be a malformed connection string carrying a
    // password, so it can't be echoed back verbatim.
    return "<unparseable url>";
  }

  if (parsed.password === "") return parsed.href;

  parsed.password = "***";
  return parsed.href;
};
