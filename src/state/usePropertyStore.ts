import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isAbortError } from '../api/client';
import { describeError } from '../api/errors';
import { listPropertySchema, listPropertyValues } from '../api/github';
import type { CustomPropertyDefinition, PropertyValue } from '../api/types';
import { sameValue } from '../lib/customProperties';
import type { PropertySchemaState, PropertyStore, RepoState, Session } from './session';

const LOADING: PropertySchemaState = { status: 'loading', definitions: [], refreshingValues: false };

const byName = (a: CustomPropertyDefinition, b: CustomPropertyDefinition) =>
  a.property_name.localeCompare(b.property_name, undefined, { sensitivity: 'base' });

/**
 * Custom property definitions and values for the signed-in organization. Values come with the repository list, so
 * they're never read separately unless asked to; every change made here is applied to that list directly.
 */
export function usePropertyStore(session: Session, setRepos: Dispatch<SetStateAction<RepoState>>): PropertyStore {
  const { client } = session;
  const org = session.org.login;
  const [schema, setSchema] = useState<PropertySchemaState>(LOADING);
  const etag = useRef<string | null>(null);
  const definitions = useRef<CustomPropertyDefinition[]>([]);
  definitions.current = schema.definitions;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const result = await listPropertySchema(client, org, { signal, etag: etag.current ?? undefined });
        etag.current = result.etag;
        setSchema((previous) => ({
          ...previous,
          status: 'ready',
          error: undefined,
          definitions: result.definitions ? [...result.definitions].sort(byName) : previous.definitions,
        }));
      } catch (error) {
        if (isAbortError(error)) return;
        setSchema((previous) => ({ ...previous, status: previous.status === 'ready' ? 'ready' : 'error', error: describeError(error) }));
      }
    },
    [client, org],
  );

  useEffect(() => {
    const controller = new AbortController();
    etag.current = null;
    setSchema(LOADING);
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const refresh = useCallback(() => load(), [load]);

  const refreshValues = useCallback(async () => {
    setSchema((previous) => ({ ...previous, refreshingValues: true, valuesError: undefined }));
    try {
      const listed = await listPropertyValues(client, org);
      const values = new Map(listed.map((entry) => [entry.repository_id, entry.properties]));
      setRepos((previous) => ({
        ...previous,
        repos: previous.repos.map((repo) => {
          const next = values.get(repo.id);
          return next ? { ...repo, custom_properties: next } : repo;
        }),
      }));
      setSchema((previous) => ({ ...previous, refreshingValues: false }));
    } catch (error) {
      setSchema((previous) => ({ ...previous, refreshingValues: false, valuesError: describeError(error) }));
    }
  }, [client, org, setRepos]);

  const saved = useCallback(
    (definition: CustomPropertyDefinition) => {
      const name = definition.property_name;
      const before = definitions.current.find((entry) => entry.property_name === name);
      setSchema((previous) => ({
        ...previous,
        definitions: [...previous.definitions.filter((entry) => entry.property_name !== name), definition].sort(byName),
      }));
      const fallback = definition.required ? (definition.default_value ?? null) : null;
      if (!before) {
        // A new property has no explicit values yet, so every repository shows its default, if it has one.
        if (fallback === null) return;
        setRepos((previous) => ({
          ...previous,
          repos: previous.repos.map((repo) => ({ ...repo, custom_properties: { ...repo.custom_properties, [name]: fallback } })),
        }));
        return;
      }
      // Which repositories only inherited the old default can't be told from the list, and GitHub decides what happens
      // to values no longer allowed, so in either case the values are read again.
      const beforeFallback = before.required ? (before.default_value ?? null) : null;
      const dropped = (before.allowed_values ?? []).some((value) => !(definition.allowed_values ?? []).includes(value));
      if (!sameValue(beforeFallback, fallback) || dropped) void refreshValues();
    },
    [setRepos, refreshValues],
  );

  const removed = useCallback(
    (name: string) => {
      setSchema((previous) => ({ ...previous, definitions: previous.definitions.filter((entry) => entry.property_name !== name) }));
      setRepos((previous) => ({
        ...previous,
        repos: previous.repos.map((repo) => {
          if (!repo.custom_properties || !(name in repo.custom_properties)) return repo;
          const rest = { ...repo.custom_properties };
          delete rest[name];
          return { ...repo, custom_properties: rest };
        }),
      }));
    },
    [setRepos],
  );

  const applyValues = useCallback(
    (values: ReadonlyMap<number, Record<string, PropertyValue>>) => {
      if (values.size === 0) return;
      setRepos((previous) => ({
        ...previous,
        repos: previous.repos.map((repo) => {
          const next = values.get(repo.id);
          return next ? { ...repo, custom_properties: next } : repo;
        }),
      }));
    },
    [setRepos],
  );

  return useMemo(
    () => ({ schema, refresh, saved, removed, applyValues, refreshValues }),
    [schema, refresh, saved, removed, applyValues, refreshValues],
  );
}
