import { useCallback, useMemo, useState } from 'react';
import type { CustomPropertyDefinition, Repository } from '../api/types';
import { countValues } from '../lib/customProperties';

/** Until columns are chosen, the properties repositories use most, up to this many. */
const DEFAULT_COLUMNS = 3;

const storageKey = (org: string) => `aac-property-columns:${org.toLowerCase()}`;

function savedColumns(org: string): string[] | null {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(storageKey(org)) ?? 'null');
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : null;
  } catch {
    return null;
  }
}

/**
 * Which custom properties the repository lists show as columns. The choice is kept for the organization, so the
 * Repositories page, the repository picker, and Set values show the same columns.
 */
export function usePropertyColumns(org: string, definitions: readonly CustomPropertyDefinition[], repos: readonly Repository[]) {
  const [saved, setSaved] = useState<string[] | null>(() => savedColumns(org));

  const columns = useMemo(() => {
    if (saved) return saved.flatMap((name) => definitions.filter((definition) => definition.property_name === name));
    const counts = countValues(repos);
    return [...definitions]
      .sort((a, b) => (counts.get(b.property_name)?.repos ?? 0) - (counts.get(a.property_name)?.repos ?? 0))
      .slice(0, DEFAULT_COLUMNS);
  }, [saved, definitions, repos]);

  const choose = useCallback(
    (names: string[]) => {
      setSaved(names);
      try {
        window.localStorage.setItem(storageKey(org), JSON.stringify(names));
      } catch {
        // Storage can be unavailable; the columns then last until the page closes.
      }
    },
    [org],
  );

  return { columns, choose };
}
