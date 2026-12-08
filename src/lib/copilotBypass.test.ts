import { describe, expect, it } from 'vitest';
import type { BypassActor } from '../api/types';
import { COPILOT_CLOUD_AGENT_APP_ID, sameMomentChange, undoneNarrowings, withNarrowings } from './copilotBypass';

const team = (id: number, bypass_mode = 'always'): BypassActor => ({ actor_type: 'Team', actor_id: id, bypass_mode });
const copilot = (bypass_mode = 'always'): BypassActor => ({ actor_type: 'Integration', actor_id: COPILOT_CLOUD_AGENT_APP_ID, bypass_mode });

describe('sameMomentChange', () => {
  it('names the entries someone else removed, added, or gave another mode, which this write undid', () => {
    const change = sameMomentChange([team(1), team(2), team(4)], [team(1), team(3), team(4, 'pull_request')], [team(1), team(2), team(4), copilot()]);

    expect(change).toEqual({
      change: { removed: [team(2)], added: [team(3)], changed: [{ from: team(4), to: team(4, 'pull_request') }] },
      copilotChanged: false,
    });
  });

  it('flags a narrower Copilot entry this write replaced, but not the same change made twice', () => {
    const read = [team(1)];
    const written = [team(1), copilot()];

    expect(sameMomentChange(read, [team(1), copilot('pull_request')], written)).toMatchObject({ copilotChanged: true });
    expect(sameMomentChange(read, written, written)).toBeNull();
  });
});

describe('undoneNarrowings', () => {
  it('takes back what someone else removed or narrowed, never what they added or widened', () => {
    const read = [team(1), team(2), team(3, 'pull_request'), team(4), team(7)];
    // Team 2 removed, Team 3 widened, Team 4 narrowed, Team 5 added, Team 7 given a mode the console doesn't know.
    const theirs = [team(1), team(3), team(4, 'pull_request'), team(5), team(7, 'unknown_mode')];

    expect(undoneNarrowings(read, theirs, [...read, copilot()])).toEqual([
      { entry: team(2), to: null },
      { entry: team(4), to: team(4, 'pull_request') },
    ]);
  });

  it('checks entries a take-back narrowed against a removal made while it was writing', () => {
    const read = [team(1), team(4, 'exempt')];
    const written = [team(1), team(4)];

    expect(undoneNarrowings(read, [team(1)], written)).toEqual([{ entry: team(4), to: null }]);
  });
});

describe('withNarrowings', () => {
  it('changes only entries still as this write left them, and never adds or widens one', () => {
    const narrowings = [
      { entry: team(2), to: null },
      { entry: team(4), to: team(4, 'pull_request') },
      { entry: team(6), to: null },
    ];
    // Someone has since narrowed Team 6 themselves, so it stays as they left it.
    const current = [team(1), team(2), team(4), team(6, 'pull_request'), copilot()];

    expect(withNarrowings(current, narrowings)).toEqual({
      list: [team(1), team(4, 'pull_request'), team(6, 'pull_request'), copilot()],
      applied: [narrowings[0], narrowings[1]],
    });
  });
});
