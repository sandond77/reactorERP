import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';

// Shared type + hook used by SetCombobox and its callers. Split into its own
// module so SetCombobox.tsx only exports components (satisfies the
// react-refresh/only-export-components rule that keeps HMR reliable).

// `name` is the primary/display name. `names` carries the primary PLUS every
// alias, which callers need to tell "this name belongs to this code" from
// "these two fields describe different sets" — validating against `name`
// alone would reject every legitimate alias.
export interface SetOption { code: string; name: string; names: string[]; }

export function useMergedSets(language: string): SetOption[] {
  const codesQ = useQuery<{ language: string; set_code: string; names: string[] }[]>({
    queryKey: ['set-codes-static'],
    queryFn: () => api.get('/sets/codes').then(r => r.data),
    staleTime: 5 * 60 * 1000,
  });
  const aliasQ = useQuery<{ language: string; set_code: string; alias: string; set_name: string | null }[]>({
    queryKey: ['set-aliases'],
    queryFn: () => api.get('/sets/aliases').then(r => r.data),
    staleTime: 60 * 1000,
  });
  const list: SetOption[] = [];
  const seen = new Set<string>();
  (codesQ.data ?? []).filter(s => s.language === language).forEach(s => {
    const key = s.set_code.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      const names = (s.names ?? []).filter(Boolean);
      list.push({ code: s.set_code, name: names[0] ?? s.set_code, names: names.length ? names : [s.set_code] });
    }
  });
  (aliasQ.data ?? []).filter(a => a.language === language).forEach(a => {
    const key = a.set_code.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      const names = [a.set_name, a.alias].filter((n): n is string => !!n);
      list.push({ code: a.set_code, name: a.set_name ?? a.alias, names: names.length ? names : [a.set_code] });
    }
  });
  return list;
}
