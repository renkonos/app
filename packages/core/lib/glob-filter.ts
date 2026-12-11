/**
 * Shared exclusion-glob matching for bundle expanders (git, zip). A path is
 * excluded when it matches ANY of the supplied globs. Invalid patterns are
 * treated as non-matching rather than throwing, since these come from user
 * input at job-enqueue time.
 */
export const excludedByGlobs = (
  path: string,
  globs: readonly string[] | undefined,
): boolean =>
  !globs || globs.length === 0
    ? false
    : globs.some((pattern) => {
        try {
          return new Bun.Glob(pattern).match(path);
        } catch {
          return false;
        }
      });
