/** Letters without case, and with each accent after its base letter. */
const sortKey = (name: string): string => name.normalize("NFD").toLowerCase();

/**
 * Alphabetical order for a list that the server renders. `localeCompare` can
 * put the same names in a different order in the browser, also with a fixed
 * locale, because Bun and Chrome have different collation data. A different
 * order breaks hydration.
 */
export const compareNames = (a: string, b: string): number => {
  const keyA = sortKey(a);
  const keyB = sortKey(b);
  if (keyA === keyB) return 0;
  return keyA < keyB ? -1 : 1;
};
