import { DownloadIcon, PencilIcon, PlusIcon, SearchIcon, SyncIcon, TagIcon, TrashIcon } from '@primer/octicons-react';
import { useEffect, useMemo, useState } from 'react';
import { describeError } from '../../api/errors';
import { deletePropertyDefinition } from '../../api/github';
import type { CustomPropertyDefinition } from '../../api/types';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Badge, Callout, EmptyState, Spinner } from '../../components/ui/Feedback';
import { Field, SearchInput, TextInput } from '../../components/ui/Form';
import { PageHeader } from '../../components/ui/Layout';
import { currentValue, formatValue, lacksPropertyScope, VALUE_TYPE_LABELS } from '../../lib/customProperties';
import { cx, downloadText, plural, toCsv } from '../../lib/format';
import { useSession } from '../../state/session';
import pageStyles from '../pages.module.scss';
import styles from './customizations.module.scss';
import { PropertyAccessNotice } from '../../components/properties/PropertyAccessNotice';

const NEEDS_SCOPE = 'Needs the admin:org scope; see the note above';

/** Long lists get a search box; GitHub's own list of a few properties doesn't need one. */
const SEARCH_FROM = 8;

/** One line about the property: its type, default, allowed values, and who manages it. */
function details(definition: CustomPropertyDefinition): string {
  const parts = [VALUE_TYPE_LABELS[definition.value_type]];
  if (definition.allowed_values?.length) parts.push(plural(definition.allowed_values.length, 'allowed value'));
  if (definition.required) parts.push(`Default “${formatValue(definition.default_value ?? null)}”`);
  if (definition.values_editable_by === 'org_and_repo_actors') parts.push('Repository admins can set it too');
  if (definition.source_type === 'enterprise') parts.push('Managed by your enterprise');
  return parts.join(' · ');
}

function DeleteDialog({ definition, onClose }: { definition: CustomPropertyDefinition | null; onClose: () => void }) {
  const { session, properties, repos } = useSession();
  const [confirmation, setConfirmation] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const name = definition?.property_name ?? '';
  const affected = useMemo(
    () => (name ? repos.repos.filter((repo) => currentValue(repo, name) !== null).length : 0),
    [repos.repos, name],
  );

  const close = () => {
    if (deleting) return;
    setConfirmation('');
    setFailure(null);
    onClose();
  };

  const remove = async () => {
    setDeleting(true);
    setFailure(null);
    try {
      await deletePropertyDefinition(session.client, session.org.login, name);
      properties.removed(name);
      setConfirmation('');
      onClose();
    } catch (error) {
      setFailure(describeError(error, 'properties'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog
      open={definition !== null}
      title={`Delete ${name}`}
      onClose={close}
      closeOnOutsideClick={!deleting}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={deleting}>
            Cancel
          </Button>
          <Button
            variant="dangerSolid"
            icon={<TrashIcon size={16} />}
            loading={deleting}
            disabled={confirmation !== name}
            onClick={() => void remove()}
          >
            Delete property
          </Button>
        </>
      }
    >
      <div className={styles.dialogBody}>
        <p>
          This removes {name} from {session.org.login} and clears its value on every repository
          {affected > 0 ? ` (${plural(affected, 'repository has', 'repositories have')} one now)` : ''}. Rulesets that
          target it stop matching. It can’t be undone.
        </p>
        <Field label={`Type ${name} to confirm`}>
          {(control) => (
            <TextInput
              {...control}
              data-autofocus
              value={confirmation}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          )}
        </Field>
        {failure ? (
          <Callout tone="danger" live title="GitHub didn’t delete the property">
            {failure}
          </Callout>
        ) : null}
      </div>
    </Dialog>
  );
}

/**
 * The organization's custom properties, like GitHub's own settings page. Opening it checks the definitions again,
 * which is free when nothing changed; values live on the Set values page.
 */
export function CustomPropertiesPage({
  onCreate,
  onEdit,
  onSetValues,
}: {
  onCreate: () => void;
  onEdit: (name: string) => void;
  onSetValues: (name?: string) => void;
}) {
  const { session, repos, properties } = useSession();
  const { schema, refresh } = properties;
  const org = session.org.login;
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState<CustomPropertyDefinition | null>(null);
  const readOnly = lacksPropertyScope(session.oauthScopes);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return schema.definitions;
    return schema.definitions.filter(
      (definition) =>
        definition.property_name.toLowerCase().includes(needle) || (definition.description ?? '').toLowerCase().includes(needle),
    );
  }, [schema.definitions, query]);
  const loadingRepos = repos.status === 'loading';

  const exportCsv = () => {
    const columns = schema.definitions;
    const rows = repos.repos.map((repo) => [
      repo.full_name,
      ...columns.map((definition) => formatValue(currentValue(repo, definition.property_name))),
    ]);
    downloadText(
      `custom-properties-${org}-${new Date().toISOString().slice(0, 10)}.csv`,
      `\uFEFF${toCsv([['Repository', ...columns.map((definition) => definition.property_name)], ...rows])}`,
    );
  };

  return (
    <>
      <PageHeader
        title="Custom properties"
        description={`Properties ${org} defines for its repositories. Rulesets can target repositories by their values.`}
        aside={
          <div className={pageStyles.headerActions}>
            <Button variant="primary" icon={<PencilIcon size={16} />} onClick={() => onSetValues()}>
              Set values
            </Button>
            <Button
              variant="primary"
              icon={<PlusIcon size={16} />}
              disabled={readOnly}
              title={readOnly ? NEEDS_SCOPE : undefined}
              onClick={onCreate}
            >
              New property
            </Button>
          </div>
        }
      />

      <PropertyAccessNotice />

      {schema.error ? (
        <Callout
          tone="danger"
          title="Couldn’t read the custom properties"
          action={
            <Button size="sm" icon={<SyncIcon size={16} />} onClick={() => void refresh()}>
              Try again
            </Button>
          }
        >
          {schema.error}
        </Callout>
      ) : null}

      {schema.status === 'loading' ? (
        <div className={styles.loading} role="status">
          <Spinner size="sm" /> Loading custom properties…
        </div>
      ) : schema.status === 'ready' && schema.definitions.length === 0 ? (
        <EmptyState icon={<TagIcon size={24} />} title="No custom properties yet">
          Create a property, then set its value on as many repositories as you like.
        </EmptyState>
      ) : schema.definitions.length > 0 ? (
        <div className={pageStyles.inventory}>
          {schema.definitions.length >= SEARCH_FROM ? (
            <div className={styles.toolbar}>
              <SearchInput
                icon={<SearchIcon size={16} />}
                type="search"
                aria-label="Search custom properties"
                placeholder="Search properties"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          ) : null}
          <section className={pageStyles.box} aria-label="Custom properties">
            <div className={pageStyles.boxHeader}>
              <span className={pageStyles.boxHeaderText}>
                {query.trim()
                  ? `${visible.length.toLocaleString()} of ${plural(schema.definitions.length, 'property', 'properties')}`
                  : plural(schema.definitions.length, 'property', 'properties')}
              </span>
              <div className={pageStyles.boxHeaderActions}>
                <Button
                  size="sm"
                  variant="primary"
                  icon={<DownloadIcon size={16} />}
                  disabled={loadingRepos || repos.repos.length === 0}
                  title={loadingRepos ? 'Available once every repository has loaded' : 'Every repository’s value for each property'}
                  onClick={exportCsv}
                >
                  Export values
                </Button>
              </div>
            </div>
            {visible.length === 0 ? (
              <p className={pageStyles.boxEmpty}>No properties match “{query.trim()}”.</p>
            ) : (
              <ul className={pageStyles.boxList}>
                {visible.map((definition) => {
                  const name = definition.property_name;
                  const managedHere = definition.source_type !== 'enterprise';
                  return (
                    <li key={name} className={cx(pageStyles.boxRow, styles.rowTop)}>
                      <span className={styles.rowIcon} aria-hidden="true">
                        <TagIcon size={16} />
                      </span>
                      <div className={pageStyles.rowMain}>
                        <div className={pageStyles.rowTitle}>
                          <span className={styles.rowTitleText}>{name}</span>
                          {definition.required ? <Badge>Required</Badge> : null}
                        </div>
                        {definition.description ? <p className={pageStyles.rowMeta}>{definition.description}</p> : null}
                        <p className={pageStyles.rowMeta}>{details(definition)}</p>
                      </div>
                      <div className={pageStyles.rowActions}>
                        <Button size="sm" aria-label={`Set values of ${name}`} onClick={() => onSetValues(name)}>
                          Set values
                        </Button>
                        {managedHere ? (
                          <>
                            <Button
                              size="sm"
                              icon={<PencilIcon size={16} />}
                              aria-label={`Edit ${name}`}
                              disabled={readOnly}
                              title={readOnly ? NEEDS_SCOPE : undefined}
                              onClick={() => onEdit(name)}
                            >
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              icon={<TrashIcon size={16} />}
                              aria-label={`Delete ${name}`}
                              disabled={readOnly}
                              title={readOnly ? NEEDS_SCOPE : undefined}
                              onClick={() => setDeleting(definition)}
                            >
                              Delete
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      ) : null}

      <DeleteDialog definition={deleting} onClose={() => setDeleting(null)} />
    </>
  );
}
