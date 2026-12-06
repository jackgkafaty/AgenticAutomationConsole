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
  enterprise,
  onEnterpriseChange,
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
  enterprise: boolean;
  onEnterpriseChange: (on: boolean) => void;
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
              <Checkbox
                checked={enterprise}
                onChange={onEnterpriseChange}
                disabled={disabled}
                label="Also change enterprise rulesets"
                description="An enterprise ruleset can cover repositories across the enterprise’s organizations, so Copilot can bypass it in all of them. Needs an enterprise owner’s classic token with the admin:enterprise scope."
              />
              <Callout tone="info">
                Classic branch protection rules have no bypass list Copilot can join. They rarely matter, because Copilot only
                pushes its own copilot/ branches, but if one covers those branches,{' '}
                <a
                  href="https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/converting-branch-protections-to-rulesets"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  convert it to a ruleset
                </a>{' '}
                and run this again. The results say what changed.
              </Callout>
            </>
          ) : null}
        </>
      ) : null}
    </Panel>
  );
}
