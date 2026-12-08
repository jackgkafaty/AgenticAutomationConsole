import { EyeIcon, PlayIcon } from '@primer/octicons-react';
import { useEffect, useState } from 'react';
import { RunProgress } from '../../components/run/RunProgress';
import { Button } from '../../components/ui/Button';
import { Callout } from '../../components/ui/Feedback';
import { Field, TextArea } from '../../components/ui/Form';
import { ActionBar, PageHeader, Panel, Stepper } from '../../components/ui/Layout';
import { downloadText, plural, toCsv } from '../../lib/format';
import { automationType, type ListedAutomation } from '../../lib/inventory';
import { humanize } from '../../lib/triggers';
import { useSession } from '../../state/session';
import { useJobRunner } from '../../state/useJobRunner';
import { expectRun } from '../../state/useLatestRuns';
import styles from '../pages.module.scss';
import { ReviewGroups } from '../ReviewGroups';
import { CONTEXT_LIMIT, runAutomationTask } from './plan';

const STEPS = ['Review', 'Run'];

/** Starts the automations selected in the list once each, with optional context for this run. */
export function RunFlow({
  items,
  onExit,
  onViewRun,
}: {
  items: readonly ListedAutomation[];
  onExit: () => void;
  /** Opens a started run as it happens. */
  onViewRun: (item: ListedAutomation, taskId: string) => void;
}) {
  const { session, setBusy } = useSession();
  const { client } = session;
  const org = session.org.login;
  const runner = useJobRunner();
  const [step, setStep] = useState(0);
  const [context, setContext] = useState('');
  const repositoryCount = new Set(items.map((item) => item.repo.full_name.toLowerCase())).size;
  const scope = `${plural(items.length, 'automation')} in ${plural(repositoryCount, 'repository', 'repositories')}`;
  const shared = items.filter((item) => automationType(item.automation) === 'shared').length;
  const personal = items.length - shared;
  const tooLong = context.length > CONTEXT_LIMIT;

  useEffect(() => {
    setBusy(runner.isActive);
  }, [runner.isActive, setBusy]);
  useEffect(() => () => setBusy(false), [setBusy]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  const start = () => {
    if (items.length === 0 || tooLong) return;
    const extra = context.trim() || undefined;
    setStep(1);
    void runner.start(
      items.map((item) => {
        const task = runAutomationTask(client, item.repo, item.automation, extra);
        return {
          ...task,
          run: async (call) => {
            const result = await task.run(call);
            if (result.status !== 'failed') expectRun(client, item.automation.id);
            return result;
          },
        };
      }),
    );
  };

  const exportReport = () => {
    const report: string[][] = [['Automation', 'Repository', 'Result', 'Details', 'Task ID']];
    for (const item of runner.state.items) {
      report.push([item.subject ?? '', item.label, humanize(item.status), item.detail ?? '', item.resultId ?? '']);
    }
    downloadText(`run-automations-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(report));
  };

  return (
    <>
      <PageHeader
        title={`Run ${plural(items.length, 'automation')}`}
        description="Each automation starts once, now. GitHub accepts the run and creates its task in the background."
        onBack={onExit}
        backLabel="Automations"
        backDisabled={runner.isActive}
      >
        <Stepper steps={STEPS} current={step} />
      </PageHeader>

      {step === 0 ? (
        <>
          <div className={styles.stack}>
            <Panel title="Automations to run" description={`${scope} of ${org}.`}>
              <ReviewGroups items={items} label="Automations to run" />
              <Callout tone="info" title="Runs use AI credits">
                {shared > 0 ? 'Shared automations run as Copilot and use the organization’s AI credits. ' : ''}
                {personal > 0 ? 'Personal automations run as you and use your AI credits. ' : ''}
                Each repository needs automations allowed in its settings.
              </Callout>
            </Panel>
            <Panel title="Context" description="Extra instructions for this run only. They’re added to each automation’s prompt.">
              <Field
                label="Context"
                optional
                hint={`${context.length.toLocaleString()} of ${CONTEXT_LIMIT.toLocaleString()} characters. Leave it empty to run with the prompt as configured.`}
                error={tooLong ? `Use at most ${CONTEXT_LIMIT.toLocaleString()} characters.` : undefined}
              >
                {(control) => (
                  <TextArea
                    {...control}
                    rows={5}
                    value={context}
                    spellCheck
                    onChange={(event) => setContext(event.target.value)}
                  />
                )}
              </Field>
            </Panel>
          </div>
          <ActionBar info={scope}>
            <Button variant="ghost" onClick={onExit}>
              Cancel
            </Button>
            <Button variant="primary" icon={<PlayIcon size={16} />} disabled={tooLong} onClick={start}>
              Run {plural(items.length, 'automation')}
            </Button>
          </ActionBar>
        </>
      ) : null}

      {step === 1 ? (
        <RunProgress
          runner={runner}
          noun="automation"
          activeVerb="Starting"
          doneVerb="started"
          resultLabel="Task ID"
          onExport={exportReport}
          rowAction={(result) => {
            const started = items.find((item) => item.automation.id === result.key);
            if (result.status !== 'succeeded' || !result.resultId || !started) return null;
            const taskId = result.resultId;
            return (
              <Button
                size="sm"
                icon={<EyeIcon size={16} />}
                disabled={runner.isActive}
                title={runner.isActive ? 'Available once every run has started' : undefined}
                aria-label={`View the run of ${started.automation.name} in ${started.repo.full_name}`}
                onClick={() => onViewRun(started, taskId)}
              >
                View run
              </Button>
            );
          }}
          footer={
            <Button variant="primary" onClick={onExit}>
              Back to automations
            </Button>
          }
        />
      ) : null}
    </>
  );
}
