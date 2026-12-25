import { it } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
import { readJobBoardPage } from './job-board.server';

it('lists active vacancies across organizations and fills pages under a smaller response cap', async () => {
  const source = Array.from({ length: 75 }, (_, id) => ({ id: String(id), org_id: id % 2 ? 'org-one' : 'org-two', status: id < 70 ? 'active' : 'closed' }));
  let filter = '';
  const orders: string[] = [];
  const query = {
    select() { return this; },
    eq(column: string, value: string) { assert.equal(column, 'status'); filter = value; return this; },
    order(column: string) { orders.push(column); return this; },
    async range(from: number, to: number) {
      const matches = source.filter(row => row.status === filter);
      return { data: matches.slice(from, Math.min(to + 1, from + 13)), count: matches.length, error: null };
    },
  };
  const sb = { from(table: string) { assert.equal(table, 'vacancies'); return query; } } as unknown as SupabaseClient<Database>;
  const first = await readJobBoardPage(sb, 1);
  const second = await readJobBoardPage(sb, 2);
  assert.equal(first.total, 70);
  assert.equal(first.rows.length, 50);
  assert.equal(second.rows.length, 20);
  assert.deepEqual([...first.rows, ...second.rows].map(row => row.id), source.slice(0, 70).map(row => row.id));
  assert.equal(new Set(first.rows.map(row => (row as unknown as { org_id: string }).org_id)).size, 2);
  assert.deepEqual(orders.slice(0, 2), ['created_at', 'id']);
});