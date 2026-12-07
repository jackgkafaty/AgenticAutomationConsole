import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  aiCreditsUsed,
  createPromptImprover,
  parseImproveInput,
  PROMPT_LIMIT,
  readReply,
  TOOL_LIMIT,
  type ToolInput,
  unwrapReply,
} from './copilotPrompt';

describe('parseImproveInput', () => {
  it('takes the prompt and a trimmed name, and refuses an empty or oversized prompt', () => {
    expect(parseImproveInput({ prompt: 'Label stale pull requests', name: '  Stale sweep ' })).toEqual({
      ok: true,
      prompt: 'Label stale pull requests',
      name: 'Stale sweep',
      tools: [],
    });
    expect(parseImproveInput({ prompt: '   ' })).toMatchObject({ ok: false });
    expect(parseImproveInput({ prompt: 'x'.repeat(PROMPT_LIMIT + 1) })).toMatchObject({ ok: false });
    expect(parseImproveInput({ prompt: 'Label them', name: 42 })).toMatchObject({ ok: false });
  });

  it('keeps each tool once, on one line, and leaves out entries whose ID could break the list', () => {
    const input = parseImproveInput({
      prompt: 'Label stale pull requests',
      tools: [
        {
          id: 'github/search_pull_requests',
          title: 'Search pull requests',
          group: 'Pull Requests',
          description: 'Search pull requests\nwith GitHub search syntax.',
          scope: 'read',
        },
        { id: 'github/search_pull_requests', title: 'Listed twice', group: 'Repos' },
        { id: 'github/update_issue_labels\n- github/create_issue', title: 'Update labels' },
        'github/create_issue',
        { id: 'github/update_issue_labels', title: 'Update labels', group: 'Labels', scope: 'admin', enabled: true },
      ],
    });

    expect(input).toMatchObject({
      ok: true,
      tools: [
        {
          id: 'github/search_pull_requests',
          title: 'Search pull requests',
          group: 'Pull Requests',
          description: 'Search pull requests with GitHub search syntax.',
          scope: 'read',
          enabled: false,
        },
        { id: 'github/update_issue_labels', title: 'Update labels', group: 'Labels', scope: undefined, enabled: true },
      ],
    });
    expect(parseImproveInput({ prompt: 'Label them', tools: 'all' })).toMatchObject({ ok: false });
    expect(
      parseImproveInput({ prompt: 'Label them', tools: Array.from({ length: TOOL_LIMIT + 1 }, () => ({ id: 'github/issue_read' })) }),
    ).toMatchObject({ ok: false });
  });
});

describe('readReply', () => {
  const tools: ToolInput[] = [
    { id: 'github/search_pull_requests', title: 'Search pull requests', group: 'Pull Requests', description: '', enabled: false },
    { id: 'github/update_issue_labels', title: 'Update labels', group: 'Labels', description: '', enabled: true },
  ];

  it('keeps only suggested tools that were listed and aren’t enabled yet, once each', () => {
    const reply = JSON.stringify({
      prompt: '```markdown\n# Goal\n\nLabel stale pull requests.\n```',
      enableTools: [
        { id: 'github/search_pull_requests', reason: ' Finds open pull requests\nolder than 30 days. ' },
        { id: 'github/search_pull_requests', reason: 'Listed twice.' },
        { id: 'github/update_issue_labels', reason: 'Already enabled.' },
        { id: 'github/create_issue', reason: 'Not offered for this automation.' },
        { reason: 'No ID.' },
      ],
    });

    expect(readReply(reply, tools)).toEqual({
      prompt: '# Goal\n\nLabel stale pull requests.',
      suggestedTools: [{ id: 'github/search_pull_requests', reason: 'Finds open pull requests older than 30 days.' }],
    });
  });

  it('refuses a reply that isn’t JSON or has no prompt', () => {
    expect(() => readReply('# Goal', tools)).toThrow(/couldn’t read/);
    expect(() => readReply('{"prompt":" ","enableTools":[]}', tools)).toThrow(/empty prompt/);
  });
});

describe('unwrapReply', () => {
  it('unwraps a reply wrapped in one code fence, and keeps code blocks that are part of the prompt', () => {
    expect(unwrapReply('```markdown\n# Goal\n\nDo it.\n```')).toBe('# Goal\n\nDo it.');
    const withBlock = '# Goal\n\n```bash\nnpm test\n```\n\nThen report.';
    expect(unwrapReply(withBlock)).toBe(withBlock);
    const twoBlocks = '```\nfirst\n```\nbetween\n```\nlast\n```';
    expect(unwrapReply(twoBlocks)).toBe(twoBlocks);
  });
});

describe('aiCreditsUsed', () => {
  it('adds up nano-AIU into AI credits only when GitHub reported every call in full', () => {
    const complete = (totalNanoAiu: number) => ({ aiCreditsStatus: 'complete', copilotUsage: { totalNanoAiu } });
    expect(aiCreditsUsed([complete(600_000_000), complete(46_600_000)])).toBeCloseTo(0.6466);
    expect(aiCreditsUsed([complete(600_000_000), { aiCreditsStatus: 'partial', copilotUsage: { totalNanoAiu: 1 } }])).toBe(
      undefined,
    );
    expect(aiCreditsUsed([{ aiCreditsStatus: 'complete' }])).toBeUndefined();
    expect(aiCreditsUsed([])).toBeUndefined();
  });
});

describe('createPromptImprover', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  it('refuses other pages, classic tokens, empty prompts, and other methods before asking Copilot', async () => {
    server = createServer(createPromptImprover());
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/copilot/improve-prompt`;
    const json = { 'content-type': 'application/json' };
    const app = { ...json, 'x-automation-console': '1' };

    const otherPage = await fetch(url, { method: 'POST', headers: json, body: '{"prompt":"Label them"}' });
    const classic = await fetch(url, {
      method: 'POST',
      headers: { ...app, authorization: 'Bearer ghp_classic' },
      body: '{"prompt":"Label them"}',
    });
    const empty = await fetch(url, { method: 'POST', headers: { ...app, authorization: 'Bearer gho_oauth' }, body: '{"prompt":" "}' });
    const read = await fetch(url, { headers: { 'x-automation-console': '1' } });

    expect([otherPage.status, classic.status, empty.status, read.status]).toEqual([403, 400, 400, 405]);
    expect(((await classic.json()) as { message: string }).message).toMatch(/classic personal access tokens/);
  });
});
