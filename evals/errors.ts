/** What went wrong, in words. Anything can be thrown, not only an error. */
export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
