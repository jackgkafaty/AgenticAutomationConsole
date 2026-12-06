import type { ReactNode } from 'react';
import { COPILOT_CLOUD_AGENT } from '../../lib/copilotBypass';
import { Callout } from '../ui/Feedback';
import { Checkbox, Switch } from '../ui/Form';
import { Panel } from '../ui/Layout';

const CONVERT_GUIDE =
  'https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/converting-branch-protections-to-rulesets';

/** Classic branch protection has no bypass list the agent can join; GitHub converts it to rulesets instead. */
export function ClassicProtectionNote() {
  return (
    <>
      Classic branch protection rules have no bypass list {COPILOT_CLOUD_AGENT} can join. If the repository uses them,{' '}
      <a href={CONVERT_GUIDE} target="_blank" rel="noopener noreferrer">
        convert them to rulesets
      </a>{' '}
      first.
    </>
  );
}

/** Lets Copilot cloud agent bypass a repository's branch rulesets, while deploying or saving an edit. */
export function CopilotBypassPanel({
  description,
  actions,
  note = true,
  available,
  scope,
  label = `Add ${COPILOT_CLOUD_AGENT} to the bypass list`,
  status,
  bypass,
  onBypassChange,
  showScopes = bypass,
  organization,
  onOrganizationChange,
  enterprise,
  onEnterpriseChange,
  disabled = false,
}: {
  description: ReactNode;
  /** Buttons at the right of the heading, such as Recheck. */
  actions?: ReactNode;
  /** Whether to explain that classic branch protection can't be bypassed. */
  note?: boolean;
  /** Whether there's anything the switch can change, so it's worth offering. */
  available: boolean;
  /** Deploying covers many repositories; an edit covers one. */
  scope: 'deploy' | 'edit';
  label?: string;
  /** Where the agent stands now, shown under the switch. */
  status?: ReactNode;
  bypass: boolean;
  onBypassChange: (on: boolean) => void;
  /** Whether to offer organization and enterprise rulesets too. */
  showScopes?: boolean;
  organization: boolean;
  onOrganizationChange: (on: boolean) => void;
  enterprise: boolean;
  onEnterpriseChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  const explanation =
    scope === 'deploy'
      ? `While deploying, ${COPILOT_CLOUD_AGENT} is added to the bypass list of each repository’s branch rulesets, so rules such as required reviews or signed commits don’t block its work. Everyone else’s rules stay the same. Needs admin access to each repository.`
      : `When you save, ${COPILOT_CLOUD_AGENT} is added to, or removed from, the bypass list of this repository’s branch rulesets. Everyone else’s rules stay the same. Needs admin access to the repository.`;
  return (
    <Panel title="Branch protection" description={description} actions={actions}>
      {available ? (
        <>
          <Switch checked={bypass} onChange={onBypassChange} disabled={disabled} label={label} description={explanation} />
          {status ? <p>{status}</p> : null}
          {showScopes ? (
            <>
              <Checkbox
                checked={organization}
                onChange={onOrganizationChange}
                disabled={disabled}
                label="Also change organization rulesets"
                description="An organization ruleset covers every repository it targets, so this changes it for all of them. Needs organization owner access."
              />
              <Checkbox
                checked={enterprise}
                onChange={onEnterpriseChange}
                disabled={disabled}
                label="Also change enterprise rulesets"
                description="An enterprise ruleset can cover repositories across the enterprise’s organizations, so this changes it for all of them. Needs an enterprise owner’s classic token with the admin:enterprise scope."
              />
            </>
          ) : null}
        </>
      ) : null}
      {note ? (
        <Callout tone="info">
          <ClassicProtectionNote /> The results say what changed.
        </Callout>
      ) : null}
    </Panel>
  );
}
