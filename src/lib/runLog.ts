import type { SessionEvent } from '../api/agentSessions';

export type StepIcon =
  | 'command'
  | 'file'
  | 'edit'
  | 'search'
  | 'github'
  | 'browser'
  | 'setup'
  | 'push'
  | 'think'
  | 'report'
  | 'tool';

/** One line of a run's timeline. Text in it is the agent's own output: untrusted, and rendered as text only. */
export type RunStep =
  | {
      kind: 'tool';
      id: string;
      at: string;
      title: string;
      detail?: string;
      icon: StepIcon;
      status: 'running' | 'done' | 'failed';
      output: string;
      truncated: boolean;
    }
  | { kind: 'message'; id: string; at: string; text: string }
  | { kind: 'prompt'; id: string; at: string; text: string }
  | { kind: 'info'; id: string; at: string; text: string; tone: 'muted' | 'danger' };

/** A run's timeline so far, and where to continue reading its events. */
export interface RunLog {
  steps: RunStep[];
  lastEventId?: string;
  seen: ReadonlySet<string>;
  tools: ReadonlyMap<string, number>;
  infos: ReadonlySet<string>;
}

export const EMPTY_RUN_LOG: RunLog = { steps: [], seen: new Set(), tools: new Map(), infos: new Set() };

/** Output kept per step. A tool can return hundreds of kilobytes; the run's page on GitHub has the rest. */
export const OUTPUT_LIMIT = 64 * 1024;
const WORKSPACE = /^\/home\/runner\/work\/[^/]+\/[^/]+(?:\/|$)/;
const INSTRUCTIONS = /<automation_instructions>\s*([\s\S]*?)\s*<\/automation_instructions>/;
const SKIPPED_ARGUMENTS = new Set(['owner', 'repo', 'page', 'perPage', 'per_page', 'method']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

function sentence(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : '';
}

/** A path in the run's checkout, relative to the repository; the repository itself is ".". */
export function repositoryPath(path: string): string {
  return WORKSPACE.test(path) ? path.replace(WORKSPACE, '') || '.' : path;
}

/** The files a patch in the agent's apply_patch format adds, changes, or deletes. */
export function patchFiles(patch: string): string[] {
  const files = [...patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)].map((match) => repositoryPath(match[1].trim()));
  return [...new Set(files)];
}

function summarize(args: Record<string, unknown>): string | undefined {
  const parts = Object.entries(args)
    .filter(([key, value]) => !SKIPPED_ARGUMENTS.has(key) && ['string', 'number', 'boolean'].includes(typeof value) && value !== '')
    .map(([key, value]) => `${key}: ${String(value)}`);
  const text = parts.join(', ');
  return text ? (text.length > 120 ? `${text.slice(0, 119)}…` : text) : undefined;
}

/** A tool call as a person would describe it, from the tool's name and arguments. */
export function describeTool(name: string, args: unknown): { title: string; detail?: string; icon: StepIcon } {
  const values = isRecord(args) ? args : {};
  switch (name) {
    case 'bash':
      return { title: str(values.description) || 'Run a command', detail: str(values.command) || undefined, icon: 'command' };
    case 'read_bash':
      return { title: 'Read command output', icon: 'command' };
    case 'write_bash':
      return { title: 'Send input to a command', detail: str(values.input) || undefined, icon: 'command' };
    case 'stop_bash':
      return { title: 'Stop a command', icon: 'command' };
    case 'view': {
      const range = Array.isArray(values.view_range) ? values.view_range : [];
      const lines =
        typeof range[0] === 'number' && typeof range[1] === 'number'
          ? `lines ${range[0]}–${range[1] === -1 ? 'end' : range[1]}`
          : undefined;
      const target = repositoryPath(str(values.path));
      return { title: target === '.' ? 'View the repository' : `View ${target || 'a file'}`, detail: lines, icon: 'file' };
    }
    case 'create':
      return { title: `Create ${repositoryPath(str(values.path)) || 'a file'}`, icon: 'edit' };
    case 'edit':
    case 'str_replace':
    case 'str_replace_editor':
      return { title: `Edit ${repositoryPath(str(values.path)) || 'a file'}`, icon: 'edit' };
    case 'apply_patch': {
      const files = patchFiles(typeof args === 'string' ? args : str(values.input) || str(values.patch));
      return {
        title: files.length === 1 ? `Edit ${files[0]}` : files.length > 1 ? `Edit ${files.length} files` : 'Edit files',
        detail: files.length > 1 ? files.join(', ') : undefined,
        icon: 'edit',
      };
    }
    case 'rg':
    case 'grep': {
      const paths = (Array.isArray(values.paths) ? values.paths : [values.path]).map(str).filter(Boolean).map(repositoryPath);
      const where = paths.filter((path) => path !== '.');
      const pattern = str(values.pattern);
      return {
        title: 'Search the code',
        detail: pattern ? (where.length > 0 ? `${pattern} in ${where.join(', ')}` : pattern) : undefined,
        icon: 'search',
      };
    }
    case 'glob':
      return { title: 'Find files', detail: str(values.pattern) || undefined, icon: 'search' };
    case 'list_bash':
      return { title: 'List running commands', icon: 'command' };
    case 'runtime-tools-report_automation_failure':
      return {
        title: str(values.summary) ? `Reported a problem: ${str(values.summary)}` : 'Reported a problem with the automation',
        detail: str(values.suggested_fix) ? `Suggested fix: ${str(values.suggested_fix)}` : undefined,
        icon: 'report',
      };
    case 'report_progress':
      return { title: 'Commit and push changes', detail: str(values.commitMessage) || undefined, icon: 'push' };
    case 'run_setup':
      return { title: str(values.name) || 'Set up', detail: str(values.details) || undefined, icon: 'setup' };
    case 'think':
      return { title: 'Think', icon: 'think' };
  }
  if (name.startsWith('runtime-tools-')) {
    return { title: sentence(name.slice('runtime-tools-'.length)), detail: summarize(values), icon: 'tool' };
  }
  if (name.startsWith('github-mcp-server-')) {
    return { title: sentence(name.slice('github-mcp-server-'.length)), detail: summarize(values), icon: 'github' };
  }
  if (name.startsWith('playwright-')) {
    return { title: `Browser: ${sentence(name.slice('playwright-'.length)).toLowerCase()}`, detail: summarize(values), icon: 'browser' };
  }
  return { title: sentence(name) || 'Tool call', detail: summarize(values), icon: 'tool' };
}

/** What a step shows before its result arrives: an edit's patch, or the whole of a reported problem. */
function initialOutput(name: string, args: unknown): string {
  if (name === 'apply_patch') return typeof args === 'string' ? args : '';
  if (name === 'runtime-tools-report_automation_failure' && isRecord(args)) {
    return [
      str(args.summary),
      str(args.details),
      str(args.suggested_fix) && `Suggested fix: ${str(args.suggested_fix)}`,
      [str(args.category), str(args.severity)].filter(Boolean).join(' · '),
    ]
      .filter(Boolean)
      .join('\n\n');
  }
  return '';
}

/** The automation's own instructions from the message a run starts with, without the wrapper GitHub adds. */
export function runInstructions(content: string): string {
  return INSTRUCTIONS.exec(content)?.[1] ?? content.trim();
}

/**
 * Adds a page of session events to a run's timeline. Each tool call becomes one step, however many times it's
 * announced, with the fullest output any event carries for it. Messages without tool calls are the agent's own words.
 * Events already added are skipped, so overlapping pages are harmless.
 */
export function appendEvents(log: RunLog, events: readonly SessionEvent[]): RunLog {
  const fresh = events.filter((event) => !log.seen.has(event.id));
  if (fresh.length === 0) return events.length > 0 ? { ...log, lastEventId: events[events.length - 1].id } : log;
  const steps = [...log.steps];
  const seen = new Set(log.seen);
  const tools = new Map(log.tools);
  const infos = new Set(log.infos);

  const tool = (callId: string, name: string, args: unknown, at: string): number | undefined => {
    if (!callId) return undefined;
    const index = tools.get(callId);
    if (index !== undefined) {
      const step = steps[index];
      if (step.kind === 'tool' && step.title === 'Tool call' && name) steps[index] = { ...step, ...describeTool(name, args) };
      return index;
    }
    const output = initialOutput(name, args);
    // Setup steps are reported once they're over, and never get a completion event.
    const status = name === 'run_setup' ? 'done' : 'running';
    steps.push({ kind: 'tool', id: callId, at, ...describeTool(name, args), status, output: '', truncated: false });
    tools.set(callId, steps.length - 1);
    if (output) keepOutput(steps.length - 1, output);
    return steps.length - 1;
  };
  const keepOutput = (index: number, text: string) => {
    const step = steps[index];
    if (step.kind !== 'tool' || text.length <= step.output.length + (step.truncated ? 1 : 0)) return;
    steps[index] = { ...step, output: text.slice(0, OUTPUT_LIMIT), truncated: text.length > OUTPUT_LIMIT };
  };
  const info = (event: SessionEvent, text: string, tone: 'muted' | 'danger') => {
    const key = `${tone}:${text}`;
    if (!text || infos.has(key)) return;
    infos.add(key);
    steps.push({ kind: 'info', id: event.id, at: event.timestamp, text, tone });
  };

  for (const event of fresh) {
    seen.add(event.id);
    const { data } = event;
    switch (event.type) {
      case 'user.message': {
        const text = runInstructions(str(data.content));
        if (text) steps.push({ kind: 'prompt', id: event.id, at: event.timestamp, text });
        break;
      }
      case 'assistant.message': {
        const content = str(data.content);
        const requests = (Array.isArray(data.toolRequests) ? data.toolRequests : []).filter(isRecord);
        if (requests.length === 0) {
          if (content.trim()) steps.push({ kind: 'message', id: event.id, at: event.timestamp, text: content.trim() });
          break;
        }
        const indexes = requests.map((request) => tool(str(request.toolCallId), str(request.name), request.arguments, event.timestamp));
        // A message tied to one tool call carries that call's result, sometimes in full where the result event doesn't.
        if (requests.length === 1 && indexes[0] !== undefined && content) keepOutput(indexes[0], content);
        break;
      }
      case 'tool.execution_start':
        tool(str(data.toolCallId), str(data.toolName), data.arguments, event.timestamp);
        break;
      case 'tool.execution_complete': {
        const index = tool(str(data.toolCallId), '', undefined, event.timestamp);
        if (index === undefined) break;
        const step = steps[index];
        if (step.kind === 'tool') steps[index] = { ...step, status: data.success === false ? 'failed' : 'done' };
        if (isRecord(data.result)) keepOutput(index, str(data.result.content));
        break;
      }
      case 'session.info':
        info(event, str(data.message), 'muted');
        break;
      default:
        if (/error/i.test(event.type)) info(event, str(data.message) || 'The session reported an error.', 'danger');
    }
  }
  return { steps, seen, tools, infos, lastEventId: events[events.length - 1].id };
}
