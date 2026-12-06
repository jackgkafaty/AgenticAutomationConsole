import type { ReactNode } from 'react';
import { Callout } from '../ui/Feedback';
import { Checkbox, Switch } from '../ui/Form';
import { Panel } from '../ui/Layout';

/** Offers to let Copilot cloud agent bypass the rulesets on its copilot/ branches, while deploying or saving an edit. */
export function CopilotBypassPanel({
  description,
  available,
  scope,
  bypass,
  onBypassChange,
  organization,
  onOrganizationChange,
  disabled = false,
}: {
  description: ReactNode;
  /** Whether branch protection was found, or couldn't be ruled out, so the bypass is worth offering. */
  available: boolean;
  /** Deploying covers many repositories; an edit covers one. */
  scope: 'deploy' | 'edit';
  bypass: boolean;
  onBypassChange: (on: boolean) => void;
  organization: boolean;
  onOrganizationChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  const when = scope === 'deploy' ? 'While deploying, each repository’s rulesets' : 'When you save, the repository’s rulesets';
  const access = scope === 'deploy' ? 'each repository' : 'the repository';
  return (
    <Panel title="Branch protection" description={description}>
      {available ? (
        <>
          <Switch
            checked={bypass}
            onChange={onBypassChange}
            disabled={disabled}
            label="Add Copilot cloud agent to the bypass list"
            description={`Rules such as required signed commits can stop Copilot from pushing its copilot/ branches. ${when} that apply to those branches get Copilot cloud agent added to their bypass list. Everyone else’s rules stay the same. Needs admin access to ${access}.`}
          />
          {bypass ? (
            <>
              <Checkbox
                checked={organization}
                onChange={onOrganizationChange}
                disabled={disabled}
                label="Also change organization rulesets"
                description="An organization ruleset covers every repository it targets, so Copilot can bypass it in all of them. Needs organization owner access."
              />
              <Callout tone="info">
                Classic branch protection rules can’t exempt Copilot, and enterprise rulesets can only be changed by an enterprise
                owner. The results say what changed.
              </Callout>
            </>
          ) : null}
        </>
      ) : null}
    </Panel>
  );
}
