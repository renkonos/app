/** Write one JSON payload to stdout without truncating large bodies. */
export const writeStdoutJson = async (value: unknown): Promise<void> => {
  await Bun.write(Bun.stdout, JSON.stringify(value));
};
