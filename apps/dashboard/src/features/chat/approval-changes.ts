/** One field that an approval would change, as the card shows it. */
export type FieldChange = {
  readonly field: string;
  /** Absent when the field is new, or when the current value is not known. */
  readonly before?: string;
  /** Absent when the change removes the field. */
  readonly after?: string;
};

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const show = (value: unknown): string | undefined =>
  value === undefined || value === null
    ? undefined
    : typeof value === "string"
      ? value
      : JSON.stringify(value);

const changeOf = (
  field: string,
  current: unknown,
  next: unknown,
): FieldChange[] => {
  const before = show(current);
  const after = show(next);
  return before === after
    ? []
    : [
        {
          field,
          ...(before === undefined ? {} : { before }),
          ...(after === undefined ? {} : { after }),
        },
      ];
};

/**
 * The fields a paused call would write, next to what is there now. A nested
 * object (`metadata`) replaces the old one, so the keys it leaves out are
 * changes too: they go away.
 */
export const fieldChanges = (
  input: unknown,
  current: Fields | undefined,
): FieldChange[] =>
  !isFields(input)
    ? []
    : Object.entries(input)
        .filter(([key, value]) => key !== "artifactId" && value !== undefined)
        .flatMap(([key, next]) => {
          const now = current?.[key];
          if (!isFields(next)) return changeOf(key, now, next);
          const was = isFields(now) ? now : {};
          return [...new Set([...Object.keys(was), ...Object.keys(next)])]
            .sort()
            .flatMap((name) =>
              changeOf(`${key}.${name}`, was[name], next[name]),
            );
        });
