import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canAccessJobBoard } from './job-board-access';

describe('internal job board access', () => {
  it('allows all platform admins and rejects non-admin accounts', () => {
    assert.equal(canAccessJobBoard(true), true);
    assert.equal(canAccessJobBoard(false), false);
  });
});