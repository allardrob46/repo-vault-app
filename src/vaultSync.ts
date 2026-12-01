import type { Category, Repo } from './data/seed';

// The live list. Anyone who can push to the repo can add to the vault —
// the app fetches this on launch, so a new repo shows up without a rebuild.
// The bundled seed is only the offline fallback.
export const VAULT_URL =
  'https://raw.githubusercontent.com/allardrob46/repo-vault-app/master/data/vault.json';
export const SYNC_TIMEOUT_MS = 8000;

export interface StoredVault {
  categories: Category[];
  repos: Repo[];
  deletedRepoIds?: string[];
  deletedCategoryIds?: string[];
  lastSync?: string | null;
}

export function isValidRemote(data: unknown): data is { categories: Category[]; repos: Repo[] } {
  if (!data || typeof data !== 'object') return false;
  const d = data as { categories?: unknown; repos?: unknown };
  if (!Array.isArray(d.categories) || !Array.isArray(d.repos)) return false;
  return d.repos.every(
    (r) =>
      r &&
      typeof r === 'object' &&
      typeof (r as Repo).id === 'string' &&
      typeof (r as Repo).name === 'string' &&
      typeof (r as Repo).url === 'string',
  );
}

/**
 * Merge the live list over what's on the phone. The phone always wins
 * where it has its own say: stars, notes, and edits Rob made stay put,
 * repos he added on the phone stay put, and anything he deleted stays
 * deleted (tracked by id, so a sync can't resurrect it).
 */
export function mergeRemote(
  local: StoredVault,
  remote: { categories: Category[]; repos: Repo[] },
): { categories: Category[]; repos: Repo[] } {
  const deletedRepos = new Set(local.deletedRepoIds ?? []);
  const deletedCats = new Set(local.deletedCategoryIds ?? []);
  const localRepos = new Map(local.repos.map((r) => [r.id, r]));
  const localCats = new Map(local.categories.map((c) => [c.id, c]));

  const categories = [
    ...remote.categories
      .filter((c) => !deletedCats.has(c.id))
      .map((c) => localCats.get(c.id) ?? c),
    ...local.categories.filter((c) => !remote.categories.some((rc) => rc.id === c.id)),
  ];
  // A shelf Rob deleted was empty when he deleted it (the app won't let
  // him delete a shelf with repos on it). If the live list now files repos
  // under it, bring the shelf back — dropping those repos silently would
  // lose them. A deleted shelf with nothing filed under it stays deleted.
  const referenced = new Set(
    remote.repos.filter((r) => !deletedRepos.has(r.id)).map((r) => r.category),
  );
  for (const c of remote.categories) {
    if (deletedCats.has(c.id) && referenced.has(c.id) && !categories.some((x) => x.id === c.id)) {
      categories.push(localCats.get(c.id) ?? c);
    }
  }
  const liveCatIds = new Set(categories.map((c) => c.id));

  const repos = [
    ...remote.repos
      .filter((r) => !deletedRepos.has(r.id) && liveCatIds.has(r.category))
      .map((r) => localRepos.get(r.id) ?? r),
    ...local.repos.filter((r) => !remote.repos.some((rr) => rr.id === r.id)),
  ];
  return { categories, repos };
}
