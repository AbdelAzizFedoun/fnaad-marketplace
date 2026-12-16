import { getActivitySummary, type ActivitySummary } from "./api";

type Listener = (summary: ActivitySummary) => void;

const CACHE_WINDOW_MS = 5000;

let latestSummary: ActivitySummary | null = null;
let lastFetchedAt = 0;
let inFlightPromise: Promise<ActivitySummary> | null = null;
const listeners = new Set<Listener>();

export function subscribeActivitySummary(listener: Listener) {
  listeners.add(listener);
  if (latestSummary) {
    listener(latestSummary);
  }
  return () => {
    listeners.delete(listener);
  };
}

export function resetActivitySummaryCache() {
  latestSummary = null;
  lastFetchedAt = 0;
  inFlightPromise = null;
}

export async function fetchActivitySummary(options?: { force?: boolean }): Promise<ActivitySummary> {
  const force = !!options?.force;
  const now = Date.now();
  if (!force && latestSummary && now - lastFetchedAt < CACHE_WINDOW_MS) {
    return latestSummary;
  }
  if (inFlightPromise && !force) {
    return inFlightPromise;
  }

  const request = getActivitySummary()
    .then((response) => {
      latestSummary = response.data;
      lastFetchedAt = Date.now();
      listeners.forEach((listener) => {
        try {
          listener(response.data);
        } catch {
          // Ignore individual subscriber errors.
        }
      });
      return response.data;
    })
    .finally(() => {
      if (inFlightPromise === request) {
        inFlightPromise = null;
      }
    });

  inFlightPromise = request;
  return request;
}
