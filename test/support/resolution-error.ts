/** The error a runtime throws for a module it cannot resolve, with the fields a test chooses. */
export function resolutionError(code: string, extra: Record<string, unknown>): unknown {
  return Object.assign(new Error("Cannot find module 'x' from '/y'"), { code, ...extra });
}
