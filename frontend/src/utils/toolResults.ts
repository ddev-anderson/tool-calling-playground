export function isMockResult(result: unknown): boolean {
  if (typeof result !== "object" || result === null || Array.isArray(result)) {
    return false;
  }

  return (result as Record<string, unknown>).mock === true;
}

export function getResultProvider(result: unknown): string | null {
  if (typeof result !== "object" || result === null || Array.isArray(result)) {
    return null;
  }

  const provider = (result as Record<string, unknown>).provider;
  return typeof provider === "string" ? provider : null;
}

export function isDuplicatePrevented(result: unknown): boolean {
  if (typeof result !== "object" || result === null || Array.isArray(result)) {
    return false;
  }

  return (result as Record<string, unknown>).duplicatePrevented === true;
}
