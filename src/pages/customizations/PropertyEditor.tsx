import { CheckIcon, TagIcon } from '@primer/octicons-react';
import { useState } from 'react';
import { describeError } from '../../api/errors';
import { putPropertyDefinition } from '../../api/github';
import type { CustomPropertyDefinition, PropertyValueType } from '../../api/types';
import { Button } from '../../components/ui/Button';
import { Callout, EmptyState, Spinner } from '../../components/ui/Feedback';
import { Checkbox, ChipInput, Field, RadioList, Switch, TextArea, TextInput } from '../../components/ui/Form';
import { ActionBar, PageHeader, Panel } from '../../components/ui/Layout';
import {
  assignmentError,
  draftFrom,
  draftValue,
  emptyDraft,
  formatValue,
  lacksPropertyScope,
  MAX_ALLOWED_VALUES,
  PROPERTY_NAME_MAX,
  propertyNameError,
  textValueError,
  VALUE_TYPE_LABELS,
  type ValueDraft,
} from '../../lib/customProperties';
import { useSession } from '../../state/session';
import pageStyles from '../pages.module.scss';
import styles from './customizations.module.scss';
import { PropertyAccessNotice } from '../../components/properties/PropertyAccessNotice';
import { ValueInput } from '../../components/properties/ValueInput';

const TYPE_DESCRIPTIONS: Record<PropertyValueType, string> = {
  string: 'Any text, optionally checked against a pattern.',
  single_select: 'One value from a list you define.',
  multi_select: 'Any number of values from a list you define.',
  true_false: 'Either true or false.',
  url: 'A web address.',
};

const TYPES = (Object.keys(VALUE_TYPE_LABELS) as PropertyValueType[]).map((value) => ({
  value,
  title: VALUE_TYPE_LABELS[value],
  description: TYPE_DESCRIPTIONS[value],
}));

interface Form {
  name: string;
  description: string;
  valueType: PropertyValueType;
  allowedValues: string[];
  regex: string;
  repoActors: boolean;
  required: boolean;
  defaultDraft: ValueDraft;
  requireExplicit: boolean;
}

function formFrom(definition: CustomPropertyDefinition | undefined): Form {
  if (!definition) {
    return {
      name: '',
      description: '',
      valueType: 'true_false',
      allowedValues: [],
      regex: '',
      repoActors: false,
      required: false,
      defaultDraft: 'false',
      requireExplicit: false,
    };
  }
  return {
    name: definition.property_name,
    description: definition.description ?? '',
    valueType: definition.value_type,
    allowedValues: definition.allowed_values ?? [],
    regex: definition.regex ?? '',
    repoActors: definition.values_editable_by === 'org_and_repo_actors',
    required: definition.required === true,
    defaultDraft: draftFrom(definition, definition.default_value),
    requireExplicit: definition.require_explicit_values === true,
  };
}

/** The whole definition, since saving replaces it: anything left out would go back to GitHub's default. */
function definitionFrom(form: Form): CustomPropertyDefinition {
  const selectable = form.valueType === 'single_select' || form.valueType === 'multi_select';
  return {
    property_name: form.name.trim(),
    value_type: form.valueType,
    description: form.description.trim() || null,
    allowed_values: selectable ? form.allowedValues : null,
    regex: form.valueType === 'string' && form.regex.trim() ? form.regex.trim() : null,
    values_editable_by: form.repoActors ? 'org_and_repo_actors' : 'org_actors',
    required: form.required,
    default_value: form.required ? draftValue(form.defaultDraft) : null,
    require_explicit_values: form.required && form.requireExplicit,
  };
}

/**
 * Creates a custom property, or edits one the organization defines. Its type can't change once it's created. Saving
 * sends the full definition, as GitHub replaces it whole.
 */
export function PropertyEditor({
  name,
  onExit,
  onSetValues,
}: {
  /** The property to edit, or null to create one. */
  name: string | null;
  onExit: () => void;
  onSetValues: (name: string) => void;
}) {
  const { session, properties } = useSession();
  const { schema } = properties;
  const existing = name === null ? undefined : schema.definitions.find((definition) => definition.property_name === name);
  const creating = name === null;
  const [form, setForm] = useState<Form>(() => formFrom(existing));
  const [loadedFrom, setLoadedFrom] = useState<CustomPropertyDefinition | undefined>(existing);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState<CustomPropertyDefinition | null>(null);

  // Editing a property whose definitions were still loading fills the form once they arrive.
  if (!creating && existing && !loadedFrom) {
    setForm(formFrom(existing));
    setLoadedFrom(existing);
  }

  const set = (change: Partial<Form>) => setForm((previous) => ({ ...previous, ...change }));
  const definition = definitionFrom(form);
  const selectable = form.valueType === 'single_select' || form.valueType === 'multi_select';
  const others = schema.definitions.filter((entry) => entry.property_name !== name);
  const nameError = creating ? propertyNameError(form.name.trim(), others) : null;
  const allowedError = !selectable
    ? null
    : form.allowedValues.length === 0
      ? 'Add at least one value.'
      : form.allowedValues.length > MAX_ALLOWED_VALUES
        ? `Use at most ${MAX_ALLOWED_VALUES} values.`
        : (form.allowedValues.map(textValueError).find((error) => error !== null) ?? null);
  const defaultError = form.required ? assignmentError(definition, definition.default_value ?? null) : null;
  const invalid = nameError !== null || allowedError !== null || defaultError !== null;
  const readOnly = lacksPropertyScope(session.oauthScopes);

  const save = async () => {
    setTouched(true);
    if (invalid) return;
    setSaving(true);
    setFailure(null);
    try {
      const result = await putPropertyDefinition(session.client, session.org.login, definition);
      properties.saved(result);
      setSaved(result);
    } catch (error) {
      setFailure(describeError(error, 'properties'));
    } finally {
      setSaving(false);
    }
  };

  if (!creating && !existing && schema.status === 'loading') {
    return (
      <div className={styles.loading} role="status">
        <Spinner size="sm" /> Loading custom properties…
      </div>
    );
  }
  if (!creating && !existing) {
    return (
      <>
        <PageHeader title="Property not found" onBack={onExit} backLabel="Custom properties" />
        <EmptyState icon={<TagIcon size={24} />} title={`${name ?? 'This property'} isn’t defined in ${session.org.login}`}>
          It may have been deleted. Go back to see the current list.
        </EmptyState>
      </>
    );
  }

  if (saved) {
    return (
      <>
        <PageHeader title={creating ? 'Property created' : 'Property saved'} onBack={onExit} backLabel="Custom properties" />
        <Callout tone="success" live title={`${saved.property_name} is ${creating ? 'ready' : 'saved'}`}>
          {saved.required
            ? `Every repository without its own value now shows the default, ${formatValue(saved.default_value ?? null)}.`
            : 'Repositories don’t have a value until you set one.'}
        </Callout>
        <div className={styles.savedActions}>
          <Button variant="primary" onClick={() => onSetValues(saved.property_name)}>
            Set values on repositories
          </Button>
          <Button onClick={onExit}>Back to custom properties</Button>
        </div>
      </>
    );
  }

  const fromEnterprise = existing?.source_type === 'enterprise';

  return (
    <>
      <PageHeader
        title={creating ? 'New custom property' : `Edit ${name}`}
        description={
          creating
            ? `Add metadata to ${session.org.login}’s repositories. Rulesets and policies can target repositories by it.`
            : 'Saving replaces the whole definition.'
        }
        onBack={onExit}
        backLabel="Custom properties"
      />

      <PropertyAccessNotice />
      {fromEnterprise ? (
        <Callout tone="info" title="Defined by the enterprise">
          The enterprise manages this property’s definition, so it can’t be edited here. You can still set its values on
          repositories.
        </Callout>
      ) : (
        <div className={pageStyles.stack}>
          <Panel title="Property">
            <div className={styles.form}>
              {creating ? (
                <Field
                  label="Name"
                  hint={`Letters, numbers, and _ - $ #, without spaces, up to ${PROPERTY_NAME_MAX} characters. It can’t be changed later.`}
                  error={touched || form.name !== '' ? (nameError ?? undefined) : undefined}
                >
                  {(control) => (
                    <TextInput
                      {...control}
                      value={form.name}
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={PROPERTY_NAME_MAX + 10}
                      onChange={(event) => set({ name: event.target.value })}
                    />
                  )}
                </Field>
              ) : null}
              <Field label="Description" optional>
                {(control) => (
                  <TextArea {...control} rows={2} value={form.description} onChange={(event) => set({ description: event.target.value })} />
                )}
              </Field>
              {creating ? (
                <RadioList
                  legend="Type"
                  value={form.valueType}
                  options={TYPES}
                  columns
                  onChange={(valueType) =>
                    set({ valueType, defaultDraft: emptyDraft({ value_type: valueType, allowed_values: form.allowedValues }) })
                  }
                />
              ) : (
                <p className={pageStyles.muted}>
                  Type: {VALUE_TYPE_LABELS[form.valueType]}. A property’s type can’t change once it’s created.
                </p>
              )}
              {selectable ? (
                <Field
                  label="Allowed values"
                  hint={`Press Enter or type a comma after each. Up to ${MAX_ALLOWED_VALUES}.`}
                  error={touched || form.allowedValues.length > 0 ? (allowedError ?? undefined) : undefined}
                >
                  {(control) => (
                    <ChipInput
                      id={control.id}
                      describedBy={control['aria-describedby']}
                      invalid={control['aria-invalid'] === true}
                      values={form.allowedValues}
                      placeholder="production, staging"
                      onChange={(allowedValues) => {
                        const kept = Array.isArray(form.defaultDraft)
                          ? form.defaultDraft.filter((value) => allowedValues.includes(value))
                          : allowedValues.includes(form.defaultDraft)
                            ? form.defaultDraft
                            : (allowedValues[0] ?? '');
                        set({ allowedValues, defaultDraft: kept });
                      }}
                    />
                  )}
                </Field>
              ) : null}
              {form.valueType === 'string' ? (
                <Field label="Pattern" optional hint="A regular expression (RE2 syntax) that values must match.">
                  {(control) => (
                    <TextInput
                      {...control}
                      value={form.regex}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => set({ regex: event.target.value })}
                    />
                  )}
                </Field>
              ) : null}
            </div>
          </Panel>

          <Panel title="Options">
            <div className={styles.form}>
              <Checkbox
                checked={form.repoActors}
                onChange={(repoActors) => set({ repoActors })}
                label="Allow repository actors to set this property"
                description="People and apps with the repository’s custom properties permission can set its value there."
              />
              <Switch
                checked={form.required}
                onChange={(required) => set({ required })}
                label="Require this property for all repositories"
                description="Repositories without their own value show the default."
              />
              {form.required ? (
                <>
                  <Field label="Default value" error={touched || !selectable || form.allowedValues.length > 0 ? (defaultError ?? undefined) : undefined}>
                    {(control) => (
                      <ValueInput
                        definition={{ value_type: form.valueType, allowed_values: form.allowedValues }}
                        draft={form.defaultDraft}
                        control={control}
                        label="Default value"
                        onChange={(defaultDraft) => set({ defaultDraft })}
                      />
                    )}
                  </Field>
                  <Checkbox
                    checked={form.requireExplicit}
                    onChange={(requireExplicit) => set({ requireExplicit })}
                    label="Require explicit values"
                    description="Anyone setting properties, creating, or transferring a repository must choose a value. Repositories without one still show the default."
                  />
                </>
              ) : null}
            </div>
          </Panel>

          {failure ? (
            <Callout tone="danger" live title="GitHub didn’t save the property">
              {failure}
            </Callout>
          ) : null}
        </div>
      )}

      <ActionBar info={creating ? undefined : `Editing ${name}`}>
        <Button variant="ghost" onClick={onExit}>
          Cancel
        </Button>
        {fromEnterprise ? (
          <Button variant="primary" onClick={() => name && onSetValues(name)}>
            Set values
          </Button>
        ) : (
          <Button
            variant="primary"
            icon={<CheckIcon size={16} />}
            loading={saving}
            disabled={readOnly || (touched && invalid)}
            title={readOnly ? 'Needs the admin:org scope; see the note above' : undefined}
            onClick={() => void save()}
          >
            {creating ? 'Create property' : 'Save property'}
          </Button>
        )}
      </ActionBar>
    </>
  );
}
