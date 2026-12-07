import { describe, expect, it } from 'vitest';
import type { BypassActor } from '../api/types';
import { COPILOT_CLOUD_AGENT_APP_ID, sameMomentChange } from './copilotBypass';

const team = (id: number): BypassActor => ({ actor_type: 'Team', actor_id: id, bypass_mode: 'always' });
const copilot = (bypass_mode = 'always'): BypassActor => ({ actor_type: 'Integration', actor_id: COPILOT_CLOUD_AGENT_APP_ID, bypass_mode });

describe('sameMomentChange', () => {
  it('names the entries someone else removed or added, which this write undid', () => {
    const change = sameMomentChange([team(1), team(2)], [team(1), team(3)], [team(1), team(2), copilot()]);

    expect(change).toEqual({ change: { removed: [team(2)], added: [team(3)] }, copilotChanged: false });
  });

  it('flags a narrower Copilot entry this write replaced, but not the same change made twice', () => {
    const read = [team(1)];
    const written = [team(1), copilot()];

    expect(sameMomentChange(read, [team(1), copilot('pull_request')], written)).toMatchObject({ copilotChanged: true });
    expect(sameMomentChange(read, written, written)).toBeNull();
  });
});
