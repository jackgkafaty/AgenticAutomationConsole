import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '../api/agentSessions';
import { appendEvents, describeTool, EMPTY_RUN_LOG } from './runLog';

const event = (id: string, type: string, data: Record<string, unknown>): SessionEvent => ({
  id,
  type,
  timestamp: '2026-12-07T23:06:30Z',
  data,
});

describe('appendEvents', () => {
  it('turns a twice-announced tool call into one step with the fullest output, and skips repeated events', () => {
    const start = { toolCallId: 'call_596', toolName: 'github-mcp-server-list_code_scanning_alerts', arguments: { owner: 'octodemo', repo: 'app', state: 'open' } };
    const page = [
      event('e1', 'tool.execution_start', start),
      event('e2', 'tool.execution_start', start),
      event('e3', 'assistant.message', {
        content: '[{"number":232,"rule":{"id":"js/sql-injection"}}]',
        toolRequests: [{ toolCallId: 'call_596', name: start.toolName, arguments: start.arguments }],
      }),
      event('e4', 'tool.execution_complete', { toolCallId: 'call_596', success: true, result: { content: 'Output too large to read at once.' } }),
    ];

    const log = appendEvents(appendEvents(EMPTY_RUN_LOG, page), page.slice(2));

    expect(log.steps).toEqual([
      expect.objectContaining({
        kind: 'tool',
        title: 'List code scanning alerts',
        detail: 'state: open',
        status: 'done',
        output: '[{"number":232,"rule":{"id":"js/sql-injection"}}]',
      }),
    ]);
    expect(log.lastEventId).toBe('e4');
  });

  it('shows the automation’s instructions, the agent’s own words, failures, and each info line once', () => {
    const log = appendEvents(EMPTY_RUN_LOG, [
      event('e1', 'user.message', {
        content: 'The automation instructions below are the complete task.\n\n<automation_instructions>\nFix open alerts.\n</automation_instructions>',
      }),
      event('e2', 'session.info', { infoType: 'mcp', message: 'Connected to github-mcp-server MCP Server' }),
      event('e3', 'session.info', { infoType: 'mcp', message: 'Connected to github-mcp-server MCP Server' }),
      event('e4', 'assistant.message', { content: 'Two alerts are in scope.', toolRequests: [] }),
      event('e5', 'tool.execution_start', { toolCallId: 'call_7', toolName: 'bash', arguments: { command: 'npm test', description: 'Run the tests' } }),
      event('e6', 'tool.execution_complete', { toolCallId: 'call_7', success: false, result: { content: '1 failing' } }),
    ]);

    expect(log.steps.map((step) => [step.kind, 'title' in step ? step.title : step.text])).toEqual([
      ['prompt', 'Fix open alerts.'],
      ['info', 'Connected to github-mcp-server MCP Server'],
      ['message', 'Two alerts are in scope.'],
      ['tool', 'Run the tests'],
    ]);
    expect(log.steps[3]).toMatchObject({ status: 'failed', detail: 'npm test', output: '1 failing' });
  });

  it('counts setup steps as done when they’re reported, since they never get a completion event', () => {
    const log = appendEvents(EMPTY_RUN_LOG, [
      event('e1', 'tool.execution_start', { toolCallId: 'clone-repo', toolName: 'run_setup', arguments: { name: 'Clone repository' } }),
      event('e2', 'tool.execution_start', { toolCallId: 'call_8', toolName: 'bash', arguments: { command: 'ls' } }),
    ]);

    expect(log.steps.map((step) => step.kind === 'tool' && [step.title, step.status])).toEqual([
      ['Clone repository', 'done'],
      ['Run a command', 'running'],
    ]);
  });
});

describe('describeTool', () => {
  it('names file views and patches by their repository paths', () => {
    expect(describeTool('view', { path: '/home/runner/work/app/app/src/db.js', view_range: [1, 40] })).toMatchObject({
      title: 'View src/db.js',
      detail: 'lines 1–40',
    });
    const patch = '*** Begin Patch\n*** Update File: /home/runner/work/app/app/src/db.js\n@@\n-old\n+new\n*** End Patch';
    expect(describeTool('apply_patch', patch)).toMatchObject({ title: 'Edit src/db.js', icon: 'edit' });
    expect(describeTool('report_progress', { commitMessage: 'Fix SQL injection' })).toMatchObject({
      title: 'Commit and push changes',
      detail: 'Fix SQL injection',
    });
  });

  it('names code searches by pattern and where they look, and leaves out the repository root', () => {
    const root = '/home/runner/work/app/app';
    expect(describeTool('rg', { pattern: 'eval\\(', paths: [`${root}/routes`, `${root}/lib`], '-n': true })).toMatchObject({
      title: 'Search the code',
      detail: 'eval\\( in routes, lib',
    });
    expect(describeTool('rg', { pattern: 'TODO', paths: [root] })).toMatchObject({ detail: 'TODO' });
    expect(describeTool('view', { path: root })).toMatchObject({ title: 'View the repository' });
  });

  it('shows a problem the run reported about the automation, with the suggested fix', () => {
    // As GitHub showed it for a run of this console's user.
    const report = {
      summary: 'Security branch could not be pushed',
      suggested_fix: 'Grant this automation permission to push the working branch, then rerun the workflow.',
      severity: 'warning',
    };
    const log = appendEvents(EMPTY_RUN_LOG, [
      event('e1', 'tool.execution_start', { toolCallId: 'call_9', toolName: 'runtime-tools-report_automation_failure', arguments: report }),
    ]);

    expect(log.steps[0]).toMatchObject({
      title: 'Reported a problem: Security branch could not be pushed',
      detail: 'Suggested fix: Grant this automation permission to push the working branch, then rerun the workflow.',
      icon: 'report',
    });
    expect(log.steps[0].kind === 'tool' && log.steps[0].output).toBe(
      'Security branch could not be pushed\n\nSuggested fix: Grant this automation permission to push the working branch, then rerun the workflow.\n\nwarning',
    );
  });
});
