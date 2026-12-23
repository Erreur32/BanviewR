// ?check=<instance id>: a warning's link opens the check of that very instance, not only its page
export function checkSearch(search: Record<string, unknown>): { check?: number } {
  const { check } = search;
  return typeof check === 'number' && Number.isInteger(check) && check > 0 ? { check } : {};
}
