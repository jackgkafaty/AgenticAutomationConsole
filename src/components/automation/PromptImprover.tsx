import { CopilotIcon, CreditCardIcon, ShieldCheckIcon } from '@primer/octicons-react';
import { useEffect, useId, useRef, useState } from 'react';
import { isAbortError } from '../../api/client';
import { type ImprovedPrompt, improvePrompt, type ToolChoice, type TriggerChoice } from '../../api/copilot';
import { describeError } from '../../api/errors';
import type { ToolCatalog } from '../../api/types';
import { PROMPT_LIMIT } from '../../lib/draft';
import { toolChoices } from '../../lib/tools';
import { useSession } from '../../state/session';
import { Button } from '../ui/Button';
import { CopilotAnimation } from '../ui/CopilotAnimation';
import { Dialog } from '../ui/Dialog';
import { Badge, Callout } from '../ui/Feedback';
import { Checkbox } from '../ui/Form';
import styles from './AutomationForm.module.scss';
import MarkdownPreview from './MarkdownPreview';

type Step =
  | { kind: 'ready' }
  | { kind: 'working' }
  // `choices` is the tool list Copilot picked from, or null when the repository's tools hadn't loaded.
  | { kind: 'done'; result: ImprovedPrompt; choices: ToolChoice[] | null }
  | { kind: 'failed'; message: string };

const listFormat = new Intl.ListFormat('en', { type: 'conjunction' });

function creditsUsed(result: ImprovedPrompt): string {
  const model = result.model ? ` · ${result.model}` : '';
  if (result.aiCredits === undefined) return `AI credits used weren’t reported${model}`;
  const amount =
    result.aiCredits > 0 && result.aiCredits < 0.01
      ? 'Less than 0.01'
      : result.aiCredits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${amount} AI credits used${model}`;
}

/**
 * The Copilot head at the right of the prompt box. It opens a dialog that asks Copilot, with the signed-in token, to
 * rewrite the prompt so the cloud agent can follow it reliably, and to name the permissions the rewrite needs that the
 * automation doesn't have yet: tools, and whether runs started by events may change anything in the repository. Nothing
 * changes until the person replaces the prompt; the permissions they keep checked are added then, and none is removed.
 */
export function PromptImprover({
  prompt,
  name,
  catalog,
  selectedTools,
  triggers,
  onApply,
}: {
  prompt: string;
  name: string;
  /** The tools GitHub lists for the automation, or null while they load or when they couldn't. */
  catalog: ToolCatalog | null;
  selectedTools: string[];
  /** The automation's event triggers and what their runs can change. */
  triggers: TriggerChoice[];
  onApply: (change: { prompt: string; tools: string[]; widenTriggers: string[] }) => void;
}) {
  const { session } = useSession();
  const toolsHeading = useId();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>({ kind: 'ready' });
  const [adding, setAdding] = useState<string[]>([]);
  const [widen, setWiden] = useState(false);
  const run = useRef<AbortController | null>(null);

  // Leaving the page stops a request still waiting for Copilot.
  useEffect(() => () => run.current?.abort(), []);

  const close = () => {
    run.current?.abort();
    run.current = null;
    setOpen(false);
    setStep({ kind: 'ready' });
  };

  const improve = async () => {
    run.current?.abort();
    const controller = new AbortController();
    run.current = controller;
    setStep({ kind: 'working' });
    const choices = catalog ? toolChoices(catalog, selectedTools) : null;
    try {
      const result = await improvePrompt(session.client, { prompt, name, tools: choices ?? [], triggers }, controller.signal);
      if (run.current !== controller) return;
      setStep({ kind: 'done', result, choices });
      setAdding(result.suggestedTools.map((tool) => tool.id).filter((id) => !selectedTools.includes(id)));
      setWiden(Boolean(result.writeScope));
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted || run.current !== controller) return;
      setStep({ kind: 'failed', message: describeError(error) });
    } finally {
      if (run.current === controller) run.current = null;
    }
  };

  const classic = session.tokenKind === 'classic';
  const empty = prompt.trim() === '';
  const working = step.kind === 'working';
  const suggestions =
    step.kind === 'done' ? step.result.suggestedTools.filter((tool) => !selectedTools.includes(tool.id)) : [];
  const scope = step.kind === 'done' ? step.result.writeScope : undefined;
  const scopeTitles = (scope?.triggers ?? []).map((id) => triggers.find((trigger) => trigger.id === id)?.title ?? id);
  const permissionCount = adding.length + (scope && widen ? 1 : 0);
  const toggle = (id: string, on: boolean) =>
    setAdding((current) => (on ? [...current.filter((entry) => entry !== id), id] : current.filter((entry) => entry !== id)));

  return (
    <>
      <button
        type="button"
        className={styles.improveButton}
        aria-label="Improve prompt with GitHub Copilot"
        title="Improve prompt with GitHub Copilot"
        onClick={() => setOpen(true)}
      >
        <CopilotAnimation size={40} className={styles.improveHead} />
      </button>

      <Dialog
        open={open}
        title="Improve prompt with GitHub Copilot"
        onClose={close}
        size={step.kind === 'done' ? 'large' : 'medium'}
        closeOnOutsideClick={!working}
        focusKey={step.kind}
        footerNote={step.kind === 'done' ? creditsUsed(step.result) : undefined}
        footer={
          step.kind === 'working' ? (
            <Button onClick={close}>Cancel</Button>
          ) : step.kind === 'done' ? (
            <>
              <Button title="Asks Copilot again, which uses more AI credits" onClick={() => void improve()}>
                Try again
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  onApply({ prompt: step.result.prompt, tools: adding, widenTriggers: scope && widen ? scope.triggers : [] });
                  close();
                }}
              >
                {permissionCount > 0
                  ? `Replace prompt and add ${permissionCount} ${permissionCount === 1 ? 'permission' : 'permissions'}`
                  : 'Replace prompt'}
              </Button>
            </>
          ) : (
            <>
              <Button onClick={close}>Cancel</Button>
              <Button
                variant="primary"
                icon={<CopilotIcon size={16} />}
                disabled={classic || empty}
                onClick={() => void improve()}
              >
                {step.kind === 'failed' ? 'Try again' : 'Improve prompt'}
              </Button>
            </>
          )
        }
      >
        {working ? (
          <div className={styles.improveWorking} role="status">
            <CopilotAnimation size={64} />
            <p className={styles.improveWorkingTitle}>
              Improving your prompt
              <span className={styles.improveDots} aria-hidden="true">
                <span>.</span>
                <span>.</span>
                <span>.</span>
              </span>
            </p>
            <p className={styles.improveMuted}>This usually takes a few seconds.</p>
          </div>
        ) : step.kind === 'done' ? (
          <>
            <div className={styles.improvePreview} tabIndex={0} aria-label="Improved prompt">
              <MarkdownPreview source={step.result.prompt} />
            </div>
            {step.result.prompt.length > PROMPT_LIMIT ? (
              <Callout tone="warning">
                Copilot’s version is {step.result.prompt.length.toLocaleString()} characters, over the{' '}
                {PROMPT_LIMIT.toLocaleString()}-character limit. Shorten it after replacing.
              </Callout>
            ) : null}
            {suggestions.length > 0 || scope ? (
              <section className={styles.improveTools} aria-labelledby={toolsHeading}>
                <div>
                  <h3 id={toolsHeading} className={styles.improveToolsTitle}>
                    Suggested permissions
                  </h3>
                  <p className={styles.improveMuted}>The agent needs these to follow the new prompt.</p>
                </div>
                {scope ? (
                  <Checkbox
                    checked={widen}
                    onChange={setWiden}
                    description={`${scope.reason} Right now, runs started by ${listFormat.format(scopeTitles.map((title) => `“${title}”`))} can change only the item that started them.`.trim()}
                    label={
                      <span className={styles.toolLabel}>
                        Change anything in this repository
                        <Badge tone="warning">Can write</Badge>
                      </span>
                    }
                  />
                ) : null}
                {suggestions.map((suggestion) => {
                  const tool = step.choices?.find((choice) => choice.id === suggestion.id);
                  return (
                    <Checkbox
                      key={suggestion.id}
                      checked={adding.includes(suggestion.id)}
                      onChange={(on) => toggle(suggestion.id, on)}
                      description={suggestion.reason || tool?.description}
                      label={
                        <span className={styles.toolLabel}>
                          {tool?.title ?? suggestion.id}
                          {tool?.scope === 'write' ? <Badge tone="warning">Can write</Badge> : null}
                          {tool?.scope === 'read' ? <Badge>Read only</Badge> : null}
                        </span>
                      }
                    />
                  );
                })}
              </section>
            ) : step.choices === null ? (
              <p className={styles.improveNote}>
                <ShieldCheckIcon size={16} />
                Permissions weren’t checked because the repository’s tools didn’t load.
              </p>
            ) : step.choices.length > 0 ? (
              <p className={styles.improveNote}>
                <ShieldCheckIcon size={16} />
                This prompt doesn’t need more permissions.
              </p>
            ) : null}
          </>
        ) : (
          <>
            <p className={styles.improveLead}>
              Copilot rewrites your prompt so the cloud agent can follow it reliably, keeping your requirements, and
              suggests the permissions it needs. You review both before anything changes.
            </p>
            <p className={styles.improveNote}>
              <CreditCardIcon size={16} />
              Each improvement uses AI credits from your Copilot plan.
            </p>
            {classic ? (
              <Callout tone="danger" title="This token can’t use Copilot">
                Copilot doesn’t accept classic personal access tokens. Sign in with the token <code>gh auth token</code>{' '}
                prints, or a fine-grained token owned by your account with the Copilot Requests permission.
              </Callout>
            ) : session.tokenKind === 'fine-grained' ? (
              <p className={styles.improveMuted}>
                Fine-grained tokens can use Copilot only when they’re owned by your account and have the Copilot Requests
                permission. If yours is owned by the organization, sign in with the token <code>gh auth token</code> prints.
              </p>
            ) : null}
            {empty && !classic ? <p className={styles.improveMuted}>Write a prompt first, then ask Copilot to improve it.</p> : null}
            {step.kind === 'failed' ? (
              <Callout tone="danger" title="Copilot couldn’t improve the prompt" live>
                {step.message}
              </Callout>
            ) : null}
          </>
        )}
      </Dialog>
    </>
  );
}
