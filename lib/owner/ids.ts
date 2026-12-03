const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** The ?branch= of branch pages: a branch id, or null for the main branch. */
export function branchParam(value: string | string[] | undefined): string | null {
  return typeof value === 'string' && isUuid(value) ? value : null;
}

/** Addresses of the restaurant's dashboard pages. */
export function ownerPath(restaurantId: string, section = '', query?: Record<string, string | null | undefined>): string {
  const path = `/dashboard/${restaurantId}${section ? `/${section}` : ''}`;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) if (value) params.set(key, value);
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}
