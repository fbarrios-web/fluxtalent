import { createFileRoute, Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { BriefcaseBusiness, ExternalLink, Loader2, LockKeyhole } from 'lucide-react';
import { adminAmI } from '@/lib/admin.functions';
import { listInternalJobBoard } from '@/lib/job-board.functions';
import { JOB_BOARD_PAGE_SIZE } from '@/lib/job-board-access';
import { vacancyPublicUrl } from '@/lib/vacancy-url';
import { Button } from '@/components/ui/button';

export const Route = createFileRoute('/app/admin/job-board')({
  staticData: { sitemap: false },
  validateSearch: (search: Record<string, unknown>): { page?: number } => ({
    ...(typeof search['page'] === 'number' && Number.isFinite(search['page']) ? { page: search['page'] } : {}),
  }),
  head: () => ({ meta: [
    { title: 'Bolsa de trabajo interna — FLUX Talent' },
    { name: 'description', content: 'Listado interno de las vacantes activas de FLUX Talent, exclusivo de superadministradores.' },
    { name: 'robots', content: 'noindex, nofollow' },
    { property: 'og:title', content: 'Bolsa de trabajo interna — FLUX Talent' },
    { property: 'og:description', content: 'Sección privada de administración de FLUX Talent.' },
    { property: 'og:type', content: 'website' },
    { name: 'twitter:card', content: 'summary' },
  ] }),
  component: InternalJobBoard,
});

function InternalJobBoard() {
  const search = Route.useSearch();
  const page = Math.max(1, Math.min(100000, Math.trunc(search.page ?? 1)));
  const checkAccess = useServerFn(adminAmI);
  const fetchVacancies = useServerFn(listInternalJobBoard);
  const access = useQuery({ queryKey: ['am-i-admin'], queryFn: () => checkAccess() });
  const vacancies = useQuery({
    queryKey: ['internal-job-board', page],
    queryFn: () => fetchVacancies({ data: { page } }),
    enabled: !!access.data?.canAccessJobBoard,
  });

  if (access.isPending) return <div className="grid h-64 place-items-center"><Loader2 aria-label="Cargando acceso" className="h-5 w-5 animate-spin" /></div>;
  if (!access.data?.canAccessJobBoard) return <div className="rounded-2xl border border-border bg-card p-8 text-center">
    <LockKeyhole className="mx-auto h-8 w-8 text-muted-foreground" />
    <h2 className="mt-3 text-xl font-semibold">Acceso privado</h2>
    <p className="mt-2 text-sm text-muted-foreground">Esta sección es exclusiva de los superadministradores de FLUX Talent.</p>
  </div>;

  return <section className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-display text-2xl">Bolsa de trabajo</h2>
        <p className="mt-1 text-sm text-muted-foreground">Vacantes activas de todas las organizaciones de FLUX Talent.</p></div>
      <span className="inline-flex items-center gap-2 rounded-full bg-muted px-3 py-1.5 text-xs font-medium"><LockKeyhole className="h-3.5 w-3.5" /> Solo interno · Superadmins</span>
    </div>
    {vacancies.isPending ? <div className="grid h-64 place-items-center"><Loader2 aria-label="Cargando vacantes" className="h-5 w-5 animate-spin" /></div>
      : vacancies.isError ? <div role="alert" className="rounded-xl border border-destructive p-5"><p>No se pudieron cargar las vacantes. Intentá nuevamente.</p><Button variant="outline" className="mt-3" onClick={() => vacancies.refetch()}>Reintentar</Button></div>
      : vacancies.data && <>
        <p className="text-sm font-medium">{vacancies.data.total} vacantes activas</p>
        {!vacancies.data.rows.length ? <div className="rounded-2xl border border-border bg-card p-10 text-center"><BriefcaseBusiness className="mx-auto h-8 w-8 text-muted-foreground" /><p className="mt-3">No hay vacantes activas en esta página.</p></div>
          : <div className="overflow-x-auto rounded-2xl border border-border bg-card"><table className="w-full text-left text-sm">
            <caption className="sr-only">Vacantes activas de todas las organizaciones</caption>
            <thead className="border-b border-border bg-muted/50"><tr>{['Vacante', 'Organización', 'Ubicación', 'Modalidad', 'Fecha de creación', 'Enlace'].map(label => <th key={label} scope="col" className="px-4 py-3 font-medium">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-border">{vacancies.data.rows.map(vacancy => <tr key={vacancy.id}>
              <td className="min-w-52 px-4 py-4"><p className="font-semibold">{vacancy.title}</p>{vacancy.area && <p className="mt-1 text-xs text-muted-foreground">{vacancy.area}</p>}</td>
              <td className="px-4 py-4">{vacancy.organizations?.name ?? '—'}</td>
              <td className="px-4 py-4">{vacancy.location || '—'}</td>
              <td className="px-4 py-4">{vacancy.modality === 'onsite' ? 'Presencial' : vacancy.modality === 'remote' ? 'Remota' : vacancy.modality === 'hybrid' ? 'Híbrida' : '—'}</td>
              <td className="whitespace-nowrap px-4 py-4">{new Date(vacancy.created_at).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })}</td>
              <td className="px-4 py-4"><a href={vacancyPublicUrl(vacancy)} target="_blank" rel="noopener noreferrer" aria-label={`Ver publicación: ${vacancy.title}`} className="inline-flex items-center gap-1 whitespace-nowrap text-primary underline">Ver publicación <ExternalLink className="h-3.5 w-3.5" /></a></td>
            </tr>)}</tbody>
          </table></div>}
        <div className="flex items-center justify-between gap-3">
          <Button variant="outline" disabled={page === 1} asChild={page > 1}>{page > 1 ? <Link to="/app/admin/job-board" search={{ page: page - 1 }}>Anterior</Link> : <span>Anterior</span>}</Button>
          <p className="text-sm text-muted-foreground">Página {page} de {Math.max(1, Math.ceil(vacancies.data.total / JOB_BOARD_PAGE_SIZE))}</p>
          <Button variant="outline" disabled={page * JOB_BOARD_PAGE_SIZE >= vacancies.data.total} asChild={page * JOB_BOARD_PAGE_SIZE < vacancies.data.total}>{page * JOB_BOARD_PAGE_SIZE < vacancies.data.total ? <Link to="/app/admin/job-board" search={{ page: page + 1 }}>Siguiente</Link> : <span>Siguiente</span>}</Button>
        </div>
      </>}
  </section>;
}