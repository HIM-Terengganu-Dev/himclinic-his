/**
 * Safe client-side helpers for syncing tab/sub-tab state with URL query params.
 * Uses History API so refreshes, bookmarks, and shared links stay on the exact view
 * without triggering full page reloads or requiring Next.js Suspense boundaries.
 */

export function readUrlParam(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get(key);
  } catch {
    return null;
  }
}

export function updateUrlParams(
  updates: Record<string, string | null | undefined>,
  mode: 'replace' | 'push' = 'replace'
): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    let changed = false;

    for (const [key, value] of Object.entries(updates)) {
      const current = url.searchParams.get(key);
      if (value === null || value === undefined || value === '') {
        if (current !== null) {
          url.searchParams.delete(key);
          changed = true;
        }
      } else if (current !== value) {
        url.searchParams.set(key, value);
        changed = true;
      }
    }

    if (!changed) return;

    const next = `${url.pathname}${url.search}${url.hash}`;
    if (mode === 'push') {
      window.history.pushState(null, '', next);
    } else {
      window.history.replaceState(null, '', next);
    }
  } catch {
    // Ignore history errors in restricted browser contexts
  }
}
