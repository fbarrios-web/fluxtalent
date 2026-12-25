import { createServerFn } from '@tanstack/react-start';
import { setResponseHeader } from '@tanstack/react-start/server';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { canAccessJobBoard } from './job-board-access';

export const listInternalJobBoard = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ page: z.number().int().min(1).max(100000) }).parse(input))
  .handler(async ({ context, data }) => {
    setResponseHeader('Cache-Control', 'private, no-store');
    const role = await context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' });
    if (role.error || !canAccessJobBoard(!!role.data)) {
      throw new Error('Esta sección es privada y exclusiva de los superadministradores.');
    }
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { readJobBoardPage } = await import('./job-board.server');
    return readJobBoardPage(supabaseAdmin, data.page);
  });