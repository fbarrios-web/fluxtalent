import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
import { JOB_BOARD_PAGE_SIZE } from './job-board-access';

export async function readJobBoardPage(sb: SupabaseClient<Database>, page: number) {
  const offset = (page - 1) * JOB_BOARD_PAGE_SIZE;
  const rows = [];
  let total = 0;
  // Fill a screenful even if the Data API caps a response below 50 rows.
  while (rows.length < JOB_BOARD_PAGE_SIZE) {
    const result = await sb.from('vacancies')
      .select('id, title, area, modality, location, created_at, public_slug, public_host, organizations(name)', { count: 'exact' })
      .eq('status', 'active')
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(offset + rows.length, offset + JOB_BOARD_PAGE_SIZE - 1);
    if (result.error) throw new Error('No se pudieron cargar las vacantes activas. Intentá nuevamente.');
    total = result.count ?? 0;
    rows.push(...(result.data ?? []));
    if (!result.data?.length || offset + rows.length >= total) break;
  }
  return { rows, total, page };
}