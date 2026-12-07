import { CopilotIcon } from '@primer/octicons-react';
import { useEffect, useRef, useState } from 'react';
import { isAbortError } from '../../api/client';
import { type ImprovedPrompt, improvePrompt } from '../../api/copilot';
import { describeError } from '../../api/errors';
import { PROMPT_LIMIT } from '../../lib/draft';
import { useSession } from '../../state/session';
import { Button } from '../ui/Button';
import { CopilotAnimation } from '../ui/CopilotAnimation';
import { Dialog } from '../ui/Dialog';
import { Callout } from '../ui/Feedback';
import styles from './AutomationForm.module.scss';
import MarkdownPreview from './MarkdownPreview';

type Step =
  | { kind: 'ready' }
  | { kind: 'working' }
  | { kind: 'done'; result: ImprovedPrompt }
  | { kind: 'failed'; message: string };

function creditsUsed(result: ImprovedPrompt): string {
  const model = result.model ? ` · ${result.model}` : '';
  if (result.aiCredits === undefined) return `GitHub didn’t report the AI credits this used${model}.`;
  const amount =
    result.aiCredits > 0 && result.aiCredits < 0.01
      ? 'less than 0.01'
      : result.aiCredits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `Used ${amount} AI credits${model}.`;
}

/**
 * The Copilot head at the right of the prompt box. It opens a dialog that asks Copilot, with the signed-in token, to
 * rewrite the prompt so the cloud agent can follow it reliably. The rewrite replaces the prompt only when asked to.
 */
export function PromptImprover({
  prompt,
  name,
  onApply,
}: {
  prompt: string;
  name: string;
  onApply: (prompt: string) => void;
}) {
  const { session } = useSession();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>({ kind: 'ready' });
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
    try {
      const result = await improvePrompt(session.client, { prompt, name }, controller.signal);
      if (run.current === controller) setStep({ kind: 'done', result });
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

  const footer =
    step.kind === 'working' ? (
      <Button data-autofocus onClick={close}>
        Cancel
      </Button>
    ) : step.kind === 'done' ? (
      <>
        <Button onClick={close}>Cancel</Button>
        <Button onClick={() => void improve()}>Try again</Button>
        <Button
          variant="primary"
          data-autofocus
          onClick={() => {
            onApply(step.result.prompt);
            close();
          }}
        >
          Replace prompt
        </Button>
      </>
    ) : (
      <>
        <Button onClick={close}>Cancel</Button>
        <Button
          variant="primary"
          icon={<CopilotIcon size={16} />}
          disabled={classic || empty}
          data-autofocus
          onClick={() => void improve()}
        >
          {step.kind === 'failed' ? 'Try again' : 'Improve prompt'}
        </Button>
      </>
    );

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
        footer={footer}
        closeOnOutsideClick={!working}
        focusKey={step.kind}
      >
        {working ? (
          <div className={styles.improveWorking} role="status">
            <CopilotAnimation size={64} />
            <p className={styles.improveWorkingTitle}>Copilot is improving your prompt…</p>
            <p className={styles.improveMuted}>This usually takes a few seconds.</p>
          </div>
        ) : step.kind === 'done' ? (
          <>
            <p className={styles.improveMuted}>
              Review Copilot’s version. Replace prompt puts it in the prompt box, where you can still edit it before
              saving.
            </p>
            <div className={styles.improvePreview} tabIndex={0} aria-label="Improved prompt">
              <MarkdownPreview source={step.result.prompt} />
            </div>
            {step.result.prompt.length > PROMPT_LIMIT ? (
              <Callout tone="warning">
                Copilot’s version is {step.result.prompt.length.toLocaleString()} characters, over the{' '}
                {PROMPT_LIMIT.toLocaleString()}-character limit. Shorten it after replacing.
              </Callout>
            ) : null}
            <p className={styles.improveMuted}>{creditsUsed(step.result)} Try again uses more.</p>
          </>
        ) : (
          <>
            <p className={styles.improveLead}>
              Copilot rewrites your prompt so the cloud agent can follow it reliably: the goal first, explicit steps,
              what to do when something’s missing or fails, and what each run should leave behind. It keeps your
              requirements and doesn’t add new ones. You review the result before it replaces anything.
            </p>
            <Callout tone="warning" title="Uses AI credits">
              Each improvement asks GitHub Copilot with your token and consumes AI credits from your Copilot plan, like
              any Copilot request.
            </Callout>
            {classic ? (
              <Callout tone="danger" title="This token can’t use Copilot">
                Copilot doesn’t accept classic personal access tokens. Sign in with an OAuth token, such as the one{' '}
                <code>gh auth token</code> prints, or a fine-grained token owned by your account with the Copilot
                Requests permission.
              </Callout>
            ) : session.tokenKind === 'fine-grained' ? (
              <Callout>
                Fine-grained tokens can use Copilot only when they’re owned by your account and have the Copilot
                Requests permission. If yours is owned by the organization, sign in with the token{' '}
                <code>gh auth token</code> prints instead.
              </Callout>
            ) : null}
            {empty ? <Callout>Write a prompt first, then ask Copilot to improve it.</Callout> : null}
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
