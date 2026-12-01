import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SEED_CATEGORIES, SEED_REPOS, Category, Repo } from './data/seed';
import {
  VAULT_URL,
  SYNC_TIMEOUT_MS,
  StoredVault,
  isValidRemote,
  mergeRemote,
} from './vaultSync';

const STORAGE_KEY = 'repovault.v1';

export interface VaultState {
  loaded: boolean;
  categories: Category[];
  repos: Repo[];
  /** ISO timestamp of the last successful sync with the live list, or null. */
  lastSync: string | null;
  /** True while a sync is in flight. */
  syncing: boolean;
}

interface VaultActions {
  updateRepo: (id: string, patch: Partial<Repo>) => void;
  addRepo: (draft: { name: string; url: string; description: string; status: Repo['status'] }, categoryId: string) => void;
  deleteRepo: (id: string) => void;
  addCategory: (name: string) => string | null; // returns error message or null
  renameCategory: (id: string, name: string) => string | null;
  deleteCategory: (id: string) => string | null;
  /** Re-fetch the live list now (also runs automatically on launch). */
  refreshVault: () => void;
}

const VaultContext = createContext<(VaultState & VaultActions) | null>(null);

export function VaultProvider({ children }: { children: React.ReactNode }) {
  const [loaded, setLoaded] = useState(false);
  const [categories, setCategories] = useState<Category[]>(SEED_CATEGORIES);
  const [repos, setRepos] = useState<Repo[]>(SEED_REPOS);
  const [deletedRepoIds, setDeletedRepoIds] = useState<string[]>([]);
  const [deletedCategoryIds, setDeletedCategoryIds] = useState<string[]>([]);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Latest state for the background sync, so a merge never clobbers an
  // edit Rob made while the fetch was in flight.
  const latest = useRef({ categories, repos, deletedRepoIds, deletedCategoryIds });
  useEffect(() => {
    latest.current = { categories, repos, deletedRepoIds, deletedCategoryIds };
  });

  const syncFromRemote = async () => {
    setSyncing(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);
    try {
      const res = await fetch(`${VAULT_URL}?v=${Date.now()}`, {
        signal: controller.signal,
      });
      if (!res.ok) return;
      const data: unknown = await res.json();
      if (!isValidRemote(data)) return;
      const merged = mergeRemote(latest.current, data);
      setCategories(merged.categories);
      setRepos(merged.repos);
      setLastSync(new Date().toISOString());
    } catch {
      // Offline, or the fetch failed — keep what's on the phone. The
      // vault still works; it just shows the last list it had.
    } finally {
      clearTimeout(timer);
      setSyncing(false);
    }
  };

  // Launch: load what's on the phone first so the vault opens fast, then
  // sync the live list in the background.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as StoredVault;
          if (Array.isArray(parsed.categories) && Array.isArray(parsed.repos)) {
            if (cancelled) return;
            setCategories(parsed.categories);
            setRepos(parsed.repos);
            setDeletedRepoIds(parsed.deletedRepoIds ?? []);
            setDeletedCategoryIds(parsed.deletedCategoryIds ?? []);
            setLastSync(parsed.lastSync ?? null);
          }
        } else {
          await AsyncStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({ categories: SEED_CATEGORIES, repos: SEED_REPOS }),
          );
        }
      } catch {
        // Storage failed — fall back to the seed in memory. Nothing is lost
        // from the seed file; edits just won't persist this session.
      } finally {
        if (!cancelled) setLoaded(true);
      }
      if (!cancelled) await syncFromRemote();
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ categories, repos, deletedRepoIds, deletedCategoryIds, lastSync }),
    ).catch(() => {});
  }, [loaded, categories, repos, deletedRepoIds, deletedCategoryIds, lastSync]);

  const value = useMemo<VaultState & VaultActions>(() => {
    const updateRepo = (id: string, patch: Partial<Repo>) =>
      setRepos((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));

    const addRepo: VaultActions['addRepo'] = (draft, categoryId) => {
      const today = new Date();
      const dateInstalled = today.toISOString().slice(0, 10);
      const repo: Repo = {
        id: `r-${Date.now()}`,
        name: draft.name.trim(),
        url: draft.url.trim(),
        description: draft.description.trim(),
        note: null,
        status: draft.status,
        stars: null,
        category: categoryId,
        dateInstalled,
      };
      setRepos((rs) => [repo, ...rs]);
    };

    const deleteRepo = (id: string) => {
      // Catalog repos are remembered as deleted so the next sync doesn't
      // bring them back. Phone-added repos just go away.
      if (id.startsWith('repo-')) {
        setDeletedRepoIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
      }
      setRepos((rs) => rs.filter((r) => r.id !== id));
    };

    const addCategory: VaultActions['addCategory'] = (name) => {
      const clean = name.trim();
      if (!clean) return 'Give the shelf a name first.';
      if (categories.some((c) => c.name.toLowerCase() === clean.toLowerCase()))
        return 'A shelf with that name already exists.';
      setCategories((cs) => [...cs, { id: `c-${Date.now()}`, name: clean }]);
      return null;
    };

    const renameCategory: VaultActions['renameCategory'] = (id, name) => {
      const clean = name.trim();
      if (!clean) return 'Give the shelf a name first.';
      if (
        categories.some(
          (c) => c.id !== id && c.name.toLowerCase() === clean.toLowerCase(),
        )
      )
        return 'A shelf with that name already exists.';
      setCategories((cs) => cs.map((c) => (c.id === id ? { ...c, name: clean } : c)));
      return null;
    };

    const deleteCategory: VaultActions['deleteCategory'] = (id) => {
      const onShelf = repos.filter((r) => r.category === id).length;
      if (onShelf > 0)
        return `Move the ${onShelf} repo${onShelf === 1 ? '' : 's'} off this shelf first.`;
      setDeletedCategoryIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
      setCategories((cs) => cs.filter((c) => c.id !== id));
      return null;
    };

    return {
      loaded,
      categories,
      repos,
      lastSync,
      syncing,
      updateRepo,
      addRepo,
      deleteRepo,
      addCategory,
      renameCategory,
      deleteCategory,
      refreshVault: () => {
        void syncFromRemote();
      },
    };
  }, [loaded, categories, repos, lastSync, syncing]);

  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}

export function useVault() {
  const ctx = useContext(VaultContext);
  if (!ctx) throw new Error('useVault must be used inside VaultProvider');
  return ctx;
}

/** Repos added in the last 60 days — the "New" shelf. Real window, no fake data. */
export function isNewRepo(repo: Repo): boolean {
  const added = new Date(repo.dateInstalled + 'T00:00:00').getTime();
  if (Number.isNaN(added)) return false;
  const days = (Date.now() - added) / (1000 * 60 * 60 * 24);
  return days >= 0 && days <= 60;
}

export function formatDate(iso: string): string {
  const d = new Date(iso + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** "Nov 29" style stamp for the last sync, from an ISO timestamp. */
export function formatSyncTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
