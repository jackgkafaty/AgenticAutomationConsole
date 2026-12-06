import { describe, expect, it } from 'vitest';
import type { BypassActor } from '../api/types';
import { bypassChange, COPILOT_CLOUD_AGENT_APP_ID, nextBypassList } from './copilotBypass';

const team = (id: number): BypassActor => ({ actor_type: 'Team', actor_id: id, bypass_mode: 'always' });
const copilot: BypassActor = { actor_type: 'Integration', actor_id: COPILOT_CLOUD_AGENT_APP_ID, bypass_mode: 'always' };

describe('nextBypassList', () => {
  it('keeps a removal someone else made at the same moment when the list is written again', () => {
    const read = [team(1), team(2)];
    const theirs = [team(1)];
    // This app's write undid their removal of team 2; the list now has it back, plus Copilot.
    const current = [team(1), team(2), copilot];

    const next = nextBypassList(current, true, bypassChange(read, theirs));

    expect(next).toEqual([team(1), copilot]);
  });

  it('keeps an addition someone else made, and leaves Copilot to this app', () => {
    const change = bypassChange([team(1)], [team(1), team(3), copilot]);

    expect(change).toEqual({ removed: [], added: [team(3)] });
    expect(nextBypassList([team(1)], false, change)).toEqual([team(1), team(3)]);
  });
});
