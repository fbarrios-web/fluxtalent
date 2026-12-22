import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { moveApplicationStage, updateVacancy, bulkCreateApplicationFromCv } from "@/lib/recruiting.functions";
import { ArrowLeft, ExternalLink, Copy, Loader2, Download, ChevronLeft, ChevronRight, Pencil, ImageIcon, Sparkles, Upload, CheckCircle2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { IntegrationAlert } from "@/components/integration-alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { aiVacancyImage } from "@/lib/ai.functions";
import { MatchPill } from "./app.dashboard";
import { VacancyScheduling } from "@/components/vacancy-scheduling";
import { SchedulingTour } from "@/components/product-tour";
import { downloadCSV } from "@/lib/export-csv";
import { ScreeningEditor } from "./app.vacancies.new";
import { vacancyPublicUrl } from "@/lib/vacancy-url";
import { useT } from "@/lib/i18n";
import { applicationAge, birthDateFieldId } from "@/lib/age";
import { isFreddoOrg, CANDIDATE_CATEGORIES, STANDBY_LABEL, MISSING_BRANCH_MESSAGE } from "@/lib/freddo-rules";
import { freddoExportDetails } from "@/lib/vacancy-export";
import { Checkbox } from "@/components/ui/checkbox";
import { readAllExportApplications, exportQuestionLabels, vacancyExportRows, FREDDO_EXPORT_HEADERS } from "@/lib/vacancy-export";

const STAGES = [
  { id: "received",    label: "Recibidos",     color: "bg-slate-200 text-slate-700 dark:bg-slate-500/20 dark:text-slate-200" },
  { id: "read",        label: "Leídos",        color: "bg-cyan-200 text-cyan-900 dark:bg-cyan-500/20 dark:text-cyan-200" },
  { id: "interview_1", label: "Entrevista 1",  color: "bg-sky-200 text-sky-800 dark:bg-sky-500/20 dark:text-sky-200" },
  { id: "interview_2", label: "Entrevista 2",  color: "bg-indigo-200 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200" },
  { id: "interview_3", label: "Entrevista 3",  color: "bg-violet-200 text-violet-800 dark:bg-violet-500/20 dark:text-violet-200" },
  { id: "hired",       label: "Contratado",    color: "bg-emerald-200 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200" },
  { id: "rejected",    label: "No avanza",      color: "bg-red-200 text-red-800 dark:bg-red-500/20 dark:text-red-200" },
] as const;
// NOTE: labels above are Spanish source keys; translate at render with t(s.label)
// Columna exclusiva de las cuentas tipo Freddo: va entre Entrevista 3 y Contratado.
const STANDBY_STAGE = { id: "standby", label: STANDBY_LABEL, color: "bg-amber-200 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200" } as const;
const STAGES_WITH_STANDBY = [...STAGES.slice(0, 5), STANDBY_STAGE, ...STAGES.slice(5)];
const STAGE_LABEL: Record<string, string> = Object.fromEntries(STAGES_WITH_STANDBY.map(s => [s.id, s.label]));

export const Route = createFileRoute("/app/vacancies/$vacancyId")({
  staticData: { sitemap: false },
  head: () => ({ meta: [
    { title: "Postulantes de la vacante | FLUX Talent" },
    { name: "description", content: "Gestioná las etapas y los postulantes de tu vacante en FLUX Talent." },
    { property: "og:title", content: "Postulantes de la vacante | FLUX Talent" },
    { property: "og:description", content: "Gestioná las etapas y los postulantes de tu vacante en FLUX Talent." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: VacancyDetail,
});

function VacancyDetail() {
  const t = useT();
  const { vacancyId } = Route.useParams();
  const qc = useQueryClient();
  const nav = useNavigate();
  const move = useServerFn(moveApplicationStage);
  const update = useServerFn(updateVacancy);

  const storageKey = `kanban-collapsed:${vacancyId}`;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(localStorage.getItem(storageKey) ?? "{}"); } catch { return {}; }
  });
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(collapsed)); } catch {}
  }, [collapsed, storageKey]);
  const toggleCollapsed = (id: string) => setCollapsed(c => ({ ...c, [id]: !c[id] }));
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("pipeline");
  const [ageMin, setAgeMin] = useState("");
  const [ageMax, setAgeMax] = useState("");
  const [exporting, setExporting] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [branchFilter, setBranchFilter] = useState("all");


  const { data: v } = useQuery<any>({
    queryKey: ["vacancy", vacancyId],
    queryFn: async () => {
      const { data } = await supabase.from("vacancies").select("*").eq("id", vacancyId).single();
      return data;
    },
  });

  const { data: orgCfg } = useQuery<{ birthFieldId: string | null; isFreddo: boolean } | null>({
    queryKey: ["vacancy-org-cfg", v?.org_id],
    enabled: !!v?.org_id,
    queryFn: async () => {
      const { data } = await supabase.from("organizations").select("name, custom_features, sensitive_fields").eq("id", v.org_id).maybeSingle();
      const cf = (data as any)?.custom_features ?? {};
      return {
        birthFieldId: cf.sensitive_fields === true ? birthDateFieldId((data as any)?.sensitive_fields) : null,
        isFreddo: isFreddoOrg(data as any),
      };
    },
  });
  const birthFieldId = orgCfg?.birthFieldId ?? null;
  const isFreddo = orgCfg?.isFreddo === true;
  const { data: apps } = useQuery<any[]>({
    queryKey: ["vacancy-apps", vacancyId, isFreddo],
    queryFn: async () => {
      const { data } = await supabase
        .from("applications")
        .select(isFreddo
          ? "id, first_name, last_name, email, phone, cv_url, stage, match_score, ai_status, ai_last_error, created_at, sensitive_answers, category, branch_id, screening_answers"
          : "id, first_name, last_name, email, phone, cv_url, stage, match_score, ai_status, ai_last_error, created_at, sensitive_answers, category, branch_id")
        .eq("vacancy_id", vacancyId)
        .order("match_score", { ascending: false, nullsFirst: false });
      return (data ?? []) as any[];
    },
    refetchInterval: 5000,
  });
  const { data: branches } = useQuery({
    queryKey: ["org-branches", v?.org_id],
    enabled: isFreddo && !!v?.org_id,
    queryFn: async () => {
      const { data } = await supabase.from("org_branches").select("id, name").eq("org_id", v.org_id).order("name");
      return data ?? [];
    },
  });
  const stages = isFreddo ? STAGES_WITH_STANDBY : STAGES;

  if (!v) return <div className="p-10 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>;

  const term = search.trim().toLowerCase();
  const minA = ageMin.trim() ? Number(ageMin) : null;
  const maxA = ageMax.trim() ? Number(ageMax) : null;
  const filteredApps = (apps ?? []).filter((a: any) => {
    if (term && ![a.first_name, a.last_name, a.email, a.phone].filter(Boolean).some((s: string) => String(s).toLowerCase().includes(term))) return false;
    if (birthFieldId && (minA != null || maxA != null)) {
      const age = applicationAge(a, birthFieldId);
      if (age == null) return false;
      if (minA != null && age < minA) return false;
      if (maxA != null && age > maxA) return false;
    }
    if (isFreddo && categoryFilter !== "all" && (categoryFilter === "none" ? !!a.category : a.category !== categoryFilter)) return false;
    if (isFreddo && branchFilter !== "all" && (branchFilter === "none" ? !!a.branch_id : a.branch_id !== branchFilter)) return false;
    return true;
  });



  const applyUrl = vacancyPublicUrl(v);
  function copyLink() {
    navigator.clipboard.writeText(applyUrl);
    toast.success(t("Link copiado"));
  }

  async function setStatus(status: "active" | "paused" | "closed" | "draft") {
    await update({ data: { id: v.id, patch: { status } } });
    qc.invalidateQueries({ queryKey: ["vacancy", vacancyId] });
    toast.success(status === "active" ? t("Vacante activada") : status === "paused" ? t("Vacante desactivada") : t("Vacante {status}", { status }));
  }

  async function onDrop(appId: string, stage: string) {
    const res = await move({ data: { id: appId, stage: stage as any } });
    qc.invalidateQueries({ queryKey: ["vacancy-apps", vacancyId] });
    const warning = (res as any)?.inviteWarning as string | null | undefined;
    if (warning === MISSING_BRANCH_MESSAGE) toast.error(t(warning), { duration: 10000 });
    else if (warning) toast.warning(warning);
    else if (stage.startsWith("interview_")) toast.success(t("Invitación enviada al postulante"));
    else if (stage === "rejected") {
      const r = (res as any)?.rejection;
      if (r === "scheduled") toast.success(t('Email de "No avanza" programado: sale en 72 hs, de lunes a viernes de 10 a 17 hs'));
      else if (r === "disabled") toast.success(t('Movido a "No avanza" sin enviar email'));
      else toast.success(t('Email de "No avanza" enviado'));
    }
  }

  return (
    <div className="p-4 sm:p-6 md:p-10">
      <Link to="/app/vacancies" className="mb-4 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> {t("Volver")}
      </Link>

      <div className="mb-6 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 sm:flex sm:flex-wrap sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl md:text-4xl">{v.title}</h1>
            <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
              v.status === "active" ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"
            }`}>
              {v.status === "active" ? t("Activa") : t("Desactivada")}
            </span>
          </div>
          {orgCfg?.isFreddo && (
            <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={!!v.rejection_email_disabled}
                onCheckedChange={async (c) => {
                  await update({ data: { id: v.id, patch: { rejection_email_disabled: c === true } } });
                  qc.invalidateQueries({ queryKey: ["vacancy", vacancyId] });
                  toast.success(c === true ? t('No se enviarán mails de "No avanza" en esta vacante') : t('Los mails de "No avanza" vuelven a enviarse'));
                }}
              />
              <span>{t('No enviar mail de "No avanza"')}</span>
            </label>
          )}
          <p className="text-sm text-muted-foreground md:text-base">{v.area ?? "—"} · {v.seniority ?? "—"} · {v.modality ?? "—"} · {t("match mínimo {n}%", { n: v.min_match })}</p>
        </div>
        <div className="col-span-2 flex w-full flex-wrap items-center gap-2 sm:col-span-1 sm:w-auto">
          {v.status === "active" ? (
            <Button data-tour="vacancy-status" variant="outline" onClick={() => setStatus("paused")}>{t("Desactivar")}</Button>
          ) : (
            <Button data-tour="vacancy-status" variant="outline" onClick={() => setStatus("active")}>{t("Activar")}</Button>
          )}
          <EditVacancyDialog vacancy={v} onSaved={() => qc.invalidateQueries({ queryKey: ["vacancy", vacancyId] })} />
          <VacancyImageDialog vacancy={v} applyUrl={applyUrl} />
          
          <BulkUploadDialog vacancyId={v.id} onDone={() => qc.invalidateQueries({ queryKey: ["vacancy-apps", vacancyId] })} />
          <Button data-tour="vacancy-link" variant="outline" onClick={copyLink}><Copy className="mr-2 h-3.5 w-3.5" /> {t("Copiar link")}</Button>
          <Button
            variant="outline"
            disabled={!apps?.length || exporting}
            onClick={async () => {
              setExporting(true);
              try {
                const [{ data: org, error: orgError }, { data: sq, error: questionsError }, { data: exportBranches, error: branchesError }, allApps] = await Promise.all([
                  supabase.from("organizations").select("name, custom_features").eq("id", v.org_id).single(),
                  supabase.from("screening_questions").select("question, position").eq("vacancy_id", v.id).order("position"),
                  supabase.from("org_branches").select("id, name").eq("org_id", v.org_id).order("name"),
                  readAllExportApplications(async (offset, size) => {
                    const { data, error } = await supabase.from("applications")
                      .select("id, first_name, last_name, email, phone, cv_url, stage, match_score, screening_answers, sensitive_answers, linkedin, created_at, source, category, branch_id")
                      .eq("vacancy_id", v.id).order("id").range(offset, offset + size - 1);
                    if (error) throw error;
                    return data ?? [];
                  }),
                ]);
                if (orgError) throw orgError;
                if (questionsError) throw questionsError;
                if (branchesError) throw branchesError;
                const isFreddo = isFreddoOrg(org);
                const qs = exportQuestionLabels(allApps, (sq ?? []).map(q => q.question));
                downloadCSV(
                  `postulantes-${v.public_slug ?? v.id}`,
                  [t("Postulante"), t("Email"), t("Teléfono"), t("CV"), t("Estado"), t("Match %"), ...(!isFreddo ? [t("LinkedIn"), t("Fecha de postulación"), t("Origen")] : []), ...(isFreddo ? FREDDO_EXPORT_HEADERS.map(h => t(h)) : []), ...qs],
                  vacancyExportRows(allApps, qs, isFreddo, Object.fromEntries((exportBranches ?? []).map(b => [b.id, b.name]))),
                );
              } catch {
                toast.error(t("No pudimos exportar los postulantes. Intentá nuevamente."));
              } finally { setExporting(false); }
            }}
          >
            {exporting ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-2 h-3.5 w-3.5" />} {t("Exportar Excel")}
          </Button>
          <a href={applyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-accent">
            <ExternalLink className="h-3.5 w-3.5" /> {t("Ver form")}
          </a>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <TabsList data-tour="vacancy-tabs" className="grid h-auto w-full grid-cols-2 gap-1 sm:inline-grid sm:w-auto sm:grid-cols-4 sm:gap-1.5">
            <TabsTrigger value="pipeline" className="w-full px-2 py-1.5 text-[13px] sm:w-auto sm:px-3 sm:py-1 sm:text-sm">{t("Etapas")}</TabsTrigger>
            <TabsTrigger value="table" className="w-full px-2 py-1.5 text-[13px] sm:w-auto sm:px-3 sm:py-1 sm:text-sm">{t("Tabla")}</TabsTrigger>
            <TabsTrigger value="brief" className="w-full px-2 py-1.5 text-[13px] sm:w-auto sm:px-3 sm:py-1 sm:text-sm">{t("Detalle de vacante")}</TabsTrigger>
            <TabsTrigger data-tour="vacancy-scheduling" value="scheduling" className="w-full px-2 py-1.5 text-[13px] sm:w-auto sm:px-3 sm:py-1 sm:text-sm">{t("Agenda")}</TabsTrigger>
          </TabsList>
          <div className="flex w-full flex-col items-stretch gap-2 md:items-end">
            <div data-tour="vacancy-search" className="relative w-full md:w-72">
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={t("Buscar postulante por nombre o email…")}
                className="w-full rounded-full border border-border bg-card px-4 py-2 text-sm outline-none focus:border-primary"
              />
            </div>
            {birthFieldId && (
              <div className="flex items-center gap-2 text-sm">
                <span className="text-muted-foreground">{t("Rango de edad")}</span>
                <input type="number" min={14} max={99} value={ageMin} onChange={e => setAgeMin(e.target.value)} placeholder={t("Desde")}
                  className="w-20 rounded-full border border-border bg-card px-3 py-2 text-sm outline-none focus:border-primary" />
                <input type="number" min={14} max={99} value={ageMax} onChange={e => setAgeMax(e.target.value)} placeholder={t("Hasta")}
                  className="w-20 rounded-full border border-border bg-card px-3 py-2 text-sm outline-none focus:border-primary" />
                {(ageMin || ageMax) && <button className="text-xs text-primary hover:underline" onClick={() => { setAgeMin(""); setAgeMax(""); }}>{t("Limpiar")}</button>}
              </div>
            )}
            {isFreddo && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger aria-label={t("Filtrar por categoría")} className="w-44 rounded-full bg-card"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t("Todas las categorías")}</SelectItem>
                    {CANDIDATE_CATEGORIES.map(c => <SelectItem key={c} value={c}>{t("Categoría {c}", { c })}</SelectItem>)}
                    <SelectItem value="none">{t("Sin categoría")}</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={branchFilter} onValueChange={setBranchFilter}>
                  <SelectTrigger aria-label={t("Filtrar por sucursal")} className="w-48 rounded-full bg-card"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t("Todas las sucursales")}</SelectItem>
                    {(branches ?? []).map(b => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                    <SelectItem value="none">{t("Sin sucursal")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        </div>

        <TabsContent value="pipeline" className="mt-6">
          <IntegrationAlert context="kanban" vacancyId={vacancyId} onGoToAgenda={() => setTab("scheduling")} />
          <div className="flex gap-3 overflow-x-auto overflow-y-hidden pb-4 max-h-[calc(100vh-320px)] md:max-h-[calc(100vh-220px)]">

            {stages.map(s => {
              const items = filteredApps.filter((a: any) => a.stage === s.id);
              const isCollapsed = !!collapsed[s.id];
              if (isCollapsed) {
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggleCollapsed(s.id)}
                    onDragOver={e => e.preventDefault()}
                    onDrop={e => {
                      const id = e.dataTransfer.getData("text/plain");
                      if (id) onDrop(id, s.id);
                    }}
                    title={t("Expandir {label}", { label: t(s.label) })}
                    className="flex w-10 shrink-0 flex-col items-center gap-2 rounded-2xl bg-muted/40 p-2 hover:bg-muted/70"
                  >
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    <span className="rounded-full bg-background px-2 text-xs">{items.length}</span>
                    <span
                      className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                      style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}
                    >
                      {t(s.label)}
                    </span>
                  </button>
                );
              }
              return (
                <div
                  key={s.id}
                  onDragOver={e => e.preventDefault()}
                  onDrop={e => {
                    const id = e.dataTransfer.getData("text/plain");
                    if (id) onDrop(id, s.id);
                  }}
                  className="flex w-64 shrink-0 flex-col rounded-2xl bg-muted/40 p-3 max-h-full"
                >
                  <div className="mb-3 flex items-center justify-between px-1">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => toggleCollapsed(s.id)}
                        data-tour="kanban-collapse"
                        title={t("Minimizar")}
                        className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${s.color}`}>{t(s.label)}</span>
                    </div>
                    <span className="rounded-full bg-background px-2 text-xs">{items.length}</span>
                  </div>
                  <KanbanColumnBody
                    items={items}
                    onCardClick={(id) => nav({ to: "/app/candidates/$id", params: { id } })}
                    minMatch={v.min_match}
                    freddo={isFreddo}
                  />
                </div>
              );
            })}
          </div>
        </TabsContent>



        <TabsContent value="table" className="mt-6">
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-2">{t("Candidato")}</th>
                  <th className="px-4 py-2">{t("Email")}</th>
                  <th className="px-4 py-2">{t("Etapa")}</th>
                  <th className="px-4 py-2">{t("Match")}</th>
                </tr>
              </thead>
              <tbody>
                {filteredApps.map((a: any) => (
                  <tr key={a.id} className="cursor-pointer border-b border-border last:border-0 hover:bg-accent/30" onClick={() => nav({ to: "/app/candidates/$id", params: { id: a.id } })}>
                    <td className="px-4 py-3 font-medium">{a.first_name} {a.last_name}</td>
                    <td className="px-4 py-3 text-muted-foreground">{a.email}</td>
                    <td className="px-4 py-3 text-muted-foreground">{t(STAGE_LABEL[a.stage] ?? a.stage)}</td>
                    <td className="px-4 py-3"><MatchPill score={a.match_score} minMatch={v.min_match} aiStatus={a.ai_status} aiError={a.ai_last_error} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsContent>

        <TabsContent value="brief" className="mt-6">
          <div className="space-y-4 rounded-2xl border border-border bg-card p-6">
            <BriefSection title={t("Descripción")} body={v.description} />
            <BriefSection title={t("Responsabilidades")} body={v.responsibilities} />
            <BriefSection title={t("Requisitos excluyentes")} body={v.requirements} />
            <BriefSection title={t("Deseables")} body={v.nice_to_have} />
            <div>
              <h4 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t("Competencias")}</h4>
              <div className="flex flex-wrap gap-2">
                {(v.competencies ?? []).map((c: string) => <span key={c} className="rounded-full bg-accent px-3 py-1 text-xs text-accent-foreground">{c}</span>)}
              </div>
            </div>
          </div>
        </TabsContent>
        <TabsContent value="scheduling" className="mt-6">
          <IntegrationAlert context="agenda" vacancyId={vacancyId} />
          <VacancyScheduling vacancyId={vacancyId} />
          {tab === "scheduling" && <SchedulingTour />}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function BriefSection({ title, body }: { title: string; body: string | null }) {
  if (!body) return null;
  return (
    <div>
      <h4 className="mb-1 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      <p className="whitespace-pre-wrap text-sm">{body}</p>
    </div>
  );
}

function EditVacancyDialog({ vacancy, onSaved }: { vacancy: any; onSaved: () => void }) {
  const t = useT();
  const update = useServerFn(updateVacancy);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [patch, setPatch] = useState({
    title: vacancy.title ?? "",
    area: vacancy.area ?? "",
    seniority: vacancy.seniority ?? "mid",
    modality: vacancy.modality ?? "remote",
    location: vacancy.location ?? "",
    work_schedule: vacancy.work_schedule ?? "",
    description: vacancy.description ?? "",
    responsibilities: vacancy.responsibilities ?? "",
    requirements: vacancy.requirements ?? "",
    nice_to_have: vacancy.nice_to_have ?? "",
    min_match: vacancy.min_match ?? 60,
  });
  const [screening, setScreening] = useState<any[]>([]);
  const [loadedQs, setLoadedQs] = useState(false);
  const [sensFields, setSensFields] = useState<any[]>([]);
  const [sensOn, setSensOn] = useState<string[]>(vacancy.sensitive_field_ids ?? []);

  useEffect(() => {
    if (!open || loadedQs) return;
    (async () => {
      const { data } = await supabase
        .from("screening_questions")
        .select("question, required, qtype, options, position")
        .eq("vacancy_id", vacancy.id)
        .order("position");
      setScreening((data ?? []).map((q: any) => ({
        question: q.question, required: q.required,
        qtype: q.qtype ?? "text", options: q.options ?? [],
      })));
      const { data: org } = await supabase
        .from("organizations").select("custom_features, sensitive_fields").eq("id", vacancy.org_id).maybeSingle();
      if ((org as any)?.custom_features?.sensitive_fields === true) {
        setSensFields(((org as any).sensitive_fields ?? []) as any[]);
      }
      setLoadedQs(true);
    })();
  }, [open, loadedQs, vacancy.id, vacancy.org_id]);

  async function save() {
    setSaving(true);
    try {
      await update({ data: { id: vacancy.id, patch: { ...patch, sensitive_field_ids: sensOn }, screening } as any });
      toast.success(t("Vacante actualizada"));
      onSaved();
      setOpen(false);
    } catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  }

  return (
    <>
      <Button data-tour="vacancy-edit" variant="outline" onClick={() => setOpen(true)}><Pencil className="mr-2 h-3.5 w-3.5" /> {t("Editar")}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader><DialogTitle>{t("Editar vacante")}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              <div><Label>{t("Título")}</Label><Input value={patch.title} onChange={e => setPatch(p => ({ ...p, title: e.target.value }))} /></div>
              <div><Label>{t("Área")}</Label><Input value={patch.area} onChange={e => setPatch(p => ({ ...p, area: e.target.value }))} /></div>
              <div>
                <Label>{t("Seniority")}</Label>
                <Select value={patch.seniority} onValueChange={v => setPatch(p => ({ ...p, seniority: v as any }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="junior">{t("Junior")}</SelectItem>
                    <SelectItem value="mid">{t("Semi Senior")}</SelectItem>
                    <SelectItem value="senior">{t("Senior")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>{t("Modalidad")}</Label>
                <Select value={patch.modality} onValueChange={v => setPatch(p => ({ ...p, modality: v as any }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="remote">{t("Remoto")}</SelectItem>
                    <SelectItem value="hybrid">{t("Híbrido")}</SelectItem>
                    <SelectItem value="onsite">{t("Presencial")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {(patch.modality === "hybrid" || patch.modality === "onsite") && (
                <>
                  <div><Label>{t("Ubicación")}</Label><Input value={patch.location} onChange={e => setPatch(p => ({ ...p, location: e.target.value }))} placeholder={t("CABA, Argentina")} /></div>
                  <div><Label>{t("Días y horario")}</Label><Input value={patch.work_schedule} onChange={e => setPatch(p => ({ ...p, work_schedule: e.target.value }))} placeholder={t("Lun a Vie 9 a 18hs")} /></div>
                </>
              )}
            </div>
            <div><Label>{t("Descripción")}</Label><Textarea rows={3} value={patch.description} onChange={e => setPatch(p => ({ ...p, description: e.target.value }))} /></div>
            <div><Label>{t("Responsabilidades")}</Label><Textarea rows={4} value={patch.responsibilities} onChange={e => setPatch(p => ({ ...p, responsibilities: e.target.value }))} /></div>
            <div><Label>{t("Requisitos excluyentes")}</Label><Textarea rows={3} value={patch.requirements} onChange={e => setPatch(p => ({ ...p, requirements: e.target.value }))} /></div>
            <div><Label>{t("Deseables")}</Label><Textarea rows={2} value={patch.nice_to_have} onChange={e => setPatch(p => ({ ...p, nice_to_have: e.target.value }))} /></div>
            <div>
              <Label>{t("% mínimo de match: {n}%", { n: patch.min_match })}</Label>
              <input type="range" min={0} max={100} step={5} value={patch.min_match}
                onChange={e => setPatch(p => ({ ...p, min_match: Number(e.target.value) }))}
                className="w-full accent-primary" />
            </div>
            <div>
              <Label className="mb-2 block">{t("Preguntas de filtro")}</Label>
              {loadedQs ? <ScreeningEditor screening={screening} setScreening={setScreening} /> : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            </div>
            {!!sensFields.length && (
              <div>
                <Label className="mb-2 block">{t("Datos adicionales obligatorios")}</Label>
                <div className="space-y-2">
                  {sensFields.map((f: any) => (
                    <label key={f.id} className="flex items-center gap-2 text-sm cursor-pointer">
                      <input type="checkbox" checked={sensOn.includes(String(f.id))}
                        onChange={e => setSensOn(prev => e.target.checked ? [...prev, String(f.id)] : prev.filter(x => x !== String(f.id)))} />
                      {f.label}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>{t("Cancelar")}</Button>
            <Button onClick={save} disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("Guardar")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}


function VacancyImageDialog({ vacancy, applyUrl }: { vacancy: any; applyUrl: string }) {
  const t = useT();
  const gen = useServerFn(aiVacancyImage);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [aspect, setAspect] = useState<"square" | "wide" | "story">("square");
  const [cta, setCta] = useState("Postulate en el link adjunto");
  const [includeLogo, setIncludeLogo] = useState(true);
  const [finalDataUrl, setFinalDataUrl] = useState<string | null>(null);
  const [existingUrl, setExistingUrl] = useState<string | null>(null);
  const [org, setOrg] = useState<{ name: string; logo_url: string | null; brand_color: string | null } | null>(null);

  const hasExisting = !!(vacancy.image_url || existingUrl);

  useEffect(() => {
    if (!open) return;
    (async () => {
      if (!org) {
        const { data: u } = await supabase.auth.getUser();
        if (u.user) {
          const { data: prof } = await supabase.from("profiles").select("org_id").eq("id", u.user.id).maybeSingle();
          if (prof?.org_id) {
            const { data: o } = await supabase.from("organizations").select("name, logo_url, brand_color").eq("id", prof.org_id).maybeSingle();
            if (o) {
              let logoUrl: string | null = null;
              if (o.logo_url) {
                if (/^https?:\/\//.test(o.logo_url)) logoUrl = o.logo_url;
                else {
                  const { data: s } = await supabase.storage.from("org-assets").createSignedUrl(o.logo_url, 60 * 60);
                  logoUrl = s?.signedUrl ?? null;
                }
              }
              setOrg({ name: o.name, brand_color: o.brand_color, logo_url: logoUrl } as any);
            }
          }
        }
      }
      if (vacancy.image_url && !existingUrl) {
        if (/^https?:\/\//.test(vacancy.image_url)) {
          setExistingUrl(vacancy.image_url);
        } else {
          const { data: s } = await supabase.storage.from("org-assets").createSignedUrl(vacancy.image_url, 60 * 60);
          if (s?.signedUrl) setExistingUrl(s.signedUrl);
        }
      }
    })();
  }, [open, org, vacancy.image_url, existingUrl]);

  async function generate() {
    if (hasExisting) {
      toast.error(t("Esta vacante ya tiene una imagen generada"));
      return;
    }
    if (includeLogo && !org?.logo_url) {
      toast.error(t("Cargá el logo en Configuración o desactivá la opción de logo."));
      return;
    }
    setLoading(true);
    setFinalDataUrl(null);
    try {
      const r: any = await gen({ data: { vacancyId: vacancy.id, aspect } });
      const url = `data:image/png;base64,${r.b64}`;
      const composed = await compose(url, r.meta);
      setFinalDataUrl(composed);
      const blob = await (await fetch(composed)).blob();
      const path = `vacancy-images/${vacancy.id}.png`;
      const { error: upErr } = await supabase.storage.from("org-assets").upload(path, blob, {
        upsert: true, contentType: "image/png",
      });
      if (upErr) throw upErr;
      const { error: updErr } = await supabase.from("vacancies").update({ image_url: path }).eq("id", vacancy.id);
      if (updErr) throw updErr;
      const { data: s } = await supabase.storage.from("org-assets").createSignedUrl(path, 60 * 60);
      if (s?.signedUrl) setExistingUrl(s.signedUrl);
      qc.invalidateQueries({ queryKey: ["vacancy", vacancy.id] });
      toast.success(t("Imagen creada y guardada"));
    } catch (e: any) {
      toast.error(e.message ?? t("No se pudo generar la imagen"));
    } finally { setLoading(false); }
  }

  async function compose(bgUrl: string, m: any): Promise<string> {
    const dims = aspect === "wide" ? { w: 1536, h: 1024 } : aspect === "story" ? { w: 1024, h: 1536 } : { w: 1024, h: 1024 };
    const canvas = document.createElement("canvas");
    canvas.width = dims.w; canvas.height = dims.h;
    const ctx = canvas.getContext("2d")!;
    const bg = await loadImg(bgUrl);
    ctx.drawImage(bg, 0, 0, dims.w, dims.h);

    const brand = org?.brand_color || "#0F766E";
    const isStory = aspect === "story";
    const panel = isStory
      ? { x: 0, y: dims.h * 0.35, w: dims.w, h: dims.h * 0.65 }
      : { x: dims.w * 0.42, y: 0, w: dims.w * 0.58, h: dims.h };

    ctx.fillStyle = "rgba(255,255,255,0.93)";
    ctx.fillRect(panel.x, panel.y, panel.w, panel.h);

    const padX = 60;
    const textX = panel.x + padX;
    const maxW = panel.w - padX * 2;
    let textY = panel.y + 70;

    const ink = "#0f172a";
    const subInk = "#475569";

    ctx.fillStyle = brand;
    ctx.fillRect(textX, textY, 80, 6);
    textY += 30;

    ctx.fillStyle = brand;
    ctx.font = "700 22px system-ui, -apple-system, Segoe UI, Arial";
    ctx.fillText(t("ESTAMOS BUSCANDO"), textX, textY); textY += 44;

    ctx.fillStyle = ink;
    ctx.font = `800 ${isStory ? 56 : 52}px system-ui, -apple-system, Segoe UI, Arial`;
    textY = wrapText(ctx, m?.title ?? vacancy.title, textX, textY, maxW, isStory ? 62 : 58);
    textY += 18;

    ctx.font = "500 22px system-ui, -apple-system, Segoe UI, Arial";
    ctx.fillStyle = subInk;
    const metaParts = [labelModality(m?.modality ?? vacancy.modality, t), m?.location ?? vacancy.location, m?.work_schedule ?? vacancy.work_schedule].filter(Boolean);
    if (metaParts.length) { textY = wrapText(ctx, metaParts.join("  ·  "), textX, textY, maxW, 30); textY += 18; }

    const drawSection = (title: string, items: string[]) => {
      if (!items || !items.length) return;
      ctx.fillStyle = brand;
      ctx.font = "800 20px system-ui, -apple-system, Segoe UI, Arial";
      ctx.fillText(title.toUpperCase(), textX, textY); textY += 30;
      ctx.font = "400 22px system-ui, -apple-system, Segoe UI, Arial";
      for (const it of items) {
        ctx.fillStyle = brand;
        ctx.beginPath(); ctx.arc(textX + 6, textY - 8, 4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = ink;
        textY = wrapText(ctx, it, textX + 24, textY, maxW - 24, 28);
        textY += 6;
      }
      textY += 14;
    };

    drawSection(t("Requisitos"), m?.requirements ?? []);
    drawSection(t("Responsabilidades"), m?.responsibilities ?? []);

    // Bottom area: logo (big, no legal name) + CTA below
    const bottomPad = 50;
    const ctaH = 52;
    let bottomCursor = panel.y + panel.h - bottomPad;

    // CTA pill at the very bottom
    ctx.font = "700 22px system-ui, -apple-system, Segoe UI, Arial";
    const ctaW = ctx.measureText(cta).width + 44;
    const ctaY = bottomCursor - ctaH;
    ctx.fillStyle = brand;
    ctx.fillRect(textX, ctaY, ctaW, ctaH);
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(cta, textX + 22, ctaY + ctaH / 2);
    ctx.textBaseline = "alphabetic";
    bottomCursor = ctaY - 20;

    if (includeLogo && org?.logo_url) {
      try {
        const logo = await loadImg(org.logo_url);
        // Make the logo significantly larger than before
        const lh = isStory ? 140 : 120;
        const lw = (logo.width / logo.height) * lh;
        const logoY = bottomCursor - lh;
        ctx.drawImage(logo, textX, logoY, lw, lh);
      } catch {}
    }

    return canvas.toDataURL("image/png");
  }

  function download() {
    const src = finalDataUrl ?? existingUrl;
    if (!src) return;
    const a = document.createElement("a");
    a.href = src;
    a.download = `vacante-${vacancy.public_slug ?? vacancy.id}.png`;
    a.target = "_blank";
    a.click();
  }

  const previewSrc = finalDataUrl ?? existingUrl;

  return (
    <>
      <Button data-tour="vacancy-image" variant="outline" onClick={() => setOpen(true)}><ImageIcon className="mr-2 h-3.5 w-3.5" /> {t("Imagen")}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader><DialogTitle>{hasExisting ? t("Imagen de la vacante") : t("Generar imagen para publicar")}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            {hasExisting ? (
              <p className="text-xs text-muted-foreground">{t("Esta vacante ya tiene su imagen generada. Solo se puede crear una vez por vacante.")}</p>
            ) : (
              <p className="text-xs text-muted-foreground">{t("Diseño con fondo claro, detalles en tu color de marca y tu logo. Se puede generar")} <strong>{t("una sola vez")}</strong> {t("por vacante.")}</p>
            )}
            {!hasExisting && (
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <Label>{t("Formato")}</Label>
                  <Select value={aspect} onValueChange={v => setAspect(v as any)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="square">{t("Cuadrado (1:1) — feed")}</SelectItem>
                      <SelectItem value="wide">{t("Horizontal (3:2) — LinkedIn")}</SelectItem>
                      <SelectItem value="story">{t("Vertical (2:3) — story")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>{t("Texto del CTA")}</Label>
                  <Input value={cta} onChange={e => setCta(e.target.value)} />
                </div>
              </div>
            )}
            {!hasExisting && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={includeLogo}
                  onChange={e => setIncludeLogo(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                {t("Incluir logo de la organización")}
                {includeLogo && !org?.logo_url && (
                  <span className="text-xs text-amber-600">{t("(cargá uno en Configuración)")}</span>
                )}
              </label>
            )}
            <div className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
              <div>{t("Link de postulación:")} <code className="break-all text-foreground">{applyUrl}</code></div>
            </div>
            {previewSrc ? (
              <img src={previewSrc} alt={t("Vista previa")} className="w-full rounded-lg border border-border" />
            ) : (
              <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
                {t('Sin imagen aún. Hacé click en "Generar".')}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>{t("Cerrar")}</Button>
            {!hasExisting && (
              <Button variant="outline" onClick={generate} disabled={loading || (includeLogo && !org?.logo_url)}>
                {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                {t("Generar")}
              </Button>
            )}
            <Button onClick={download} disabled={!previewSrc}><Download className="mr-2 h-4 w-4" /> {t("Descargar PNG")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}
function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lineH: number): number {
  const words = text.split(/\s+/);
  let line = "";
  for (const w of words) {
    const test = line ? line + " " + w : w;
    if (ctx.measureText(test).width > maxW && line) { ctx.fillText(line, x, y); y += lineH; line = w; }
    else line = test;
  }
  if (line) { ctx.fillText(line, x, y); y += lineH; }
  return y;
}
function labelSeniority(s?: string, t?: (x: string) => string) { const tt = t ?? ((x: string) => x); return s === "junior" ? tt("Junior") : s === "mid" ? tt("Semi Senior") : s === "senior" ? tt("Senior") : s ?? ""; }
function labelModality(m?: string, t?: (x: string) => string) { const tt = t ?? ((x: string) => x); return m === "remote" ? tt("Remoto") : m === "hybrid" ? tt("Híbrido") : m === "onsite" ? tt("Presencial") : m ?? ""; }

function BulkUploadDialog({ vacancyId, onDone }: { vacancyId: string; onDone: () => void }) {
  const t = useT();
  const bulk = useServerFn(bulkCreateApplicationFromCv);
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Array<{ name: string; ok: boolean; message: string }>>([]);

  async function fileToBase64(f: File): Promise<string> {
    const buf = new Uint8Array(await f.arrayBuffer());
    let binary = "";
    for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]);
    return btoa(binary);
  }

  async function process() {
    if (!files.length) return;
    setRunning(true);
    setResults([]);
    const collected: Array<{ name: string; ok: boolean; message: string }> = [];
    for (const f of files) {
      try {
        if (f.size > 10 * 1024 * 1024) throw new Error(t("CV mayor a 10MB"));
        const b64 = await fileToBase64(f);
        const r: any = await bulk({ data: {
          vacancy_id: vacancyId, cv_base64: b64,
          cv_filename: f.name, cv_mime: f.type || "application/pdf",
        }});
        collected.push({ name: f.name, ok: true, message: `${r.first_name} ${r.last_name} · ${r.email}` });
      } catch (e: any) {
        collected.push({ name: f.name, ok: false, message: e?.message ?? t("Error") });
      }
      setResults([...collected]);
    }
    setRunning(false);
    onDone();
    const okCount = collected.filter(r => r.ok).length;
    const failCount = collected.length - okCount;
    if (failCount === 0) {
      toast.success(t("{n} CV(s) procesados correctamente. La IA está analizando en segundo plano.", { n: okCount }));
      setOpen(false);
      reset();
    } else {
      toast.warning(t("{ok} procesados, {fail} con errores. Revisá el detalle.", { ok: okCount, fail: failCount }));
    }
  }


  function reset() {
    setFiles([]);
    setResults([]);
  }

  return (
    <>
      <Button data-tour="vacancy-upload" variant="outline" onClick={() => setOpen(true)}><Upload className="mr-2 h-3.5 w-3.5" /> {t("Cargar CV/s")}</Button>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
        <DialogContent className="max-h-[85vh] max-w-xl overflow-y-auto">
          <DialogHeader><DialogTitle>{t("Cargar CV/s")}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t("Adjuntá uno o varios CVs (PDF). La IA va a leer automáticamente nombre y email de cada archivo y crear el candidato en la vacante.")}
            </p>
            <div>
              <Label>{t("Archivos (PDF, máx 10MB cada uno)")}</Label>
              <Input type="file" accept=".pdf,.doc,.docx" multiple
                onChange={e => setFiles(Array.from(e.target.files ?? []))} disabled={running} />
              {files.length > 0 && (
                <div className="mt-2 text-xs text-muted-foreground">{t("{n} archivo(s) seleccionado(s)", { n: files.length })}</div>
              )}
            </div>
            {results.length > 0 && (
              <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-1.5">
                {results.map((r, i) => (
                  <div key={i} className="flex items-start gap-2 text-sm">
                    {r.ok
                      ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{r.name}</div>
                      <div className={`text-xs ${r.ok ? "text-muted-foreground" : "text-red-600"}`}>{r.message}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {running && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> {t("Procesando {a} de {b}…", { a: results.length + 1, b: files.length })}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={running}>{t("Cerrar")}</Button>
            <Button onClick={process} disabled={running || !files.length}>
              {running && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t("Procesar {n}", { n: files.length || "" })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Zona y localidad del postulante (cuentas tipo Freddo); vacío si no las cargó. */
function zoneAndLocality(a: any): string {
  const [, , zone, locality] = freddoExportDetails(a);
  return [zone, locality].filter(Boolean).join(" · ");
}

// Virtualized column body. Uses windowing when there are >30 items so
// vacancies with 100+ candidates stay snappy under load.
function KanbanColumnBody({
  items,
  onCardClick,
  minMatch,
  freddo,
}: {
  items: any[];
  onCardClick: (id: string) => void;
  minMatch?: number;
  freddo?: boolean;
}) {
  const parentRef = useRef<HTMLDivElement>(null);
  const shouldVirtualize = items.length > 30;

  const rowVirtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 68,
    overscan: 6,
    enabled: shouldVirtualize,
  });

  if (!items.length) {
    return (
      <div className="space-y-2 overflow-y-auto pr-1">
        <div className="rounded-lg border border-dashed border-border/60 p-3 text-center text-xs text-muted-foreground">—</div>
      </div>
    );
  }

  const renderCard = (a: any) => (
    <div
      key={a.id}
      draggable
      onDragStart={e => e.dataTransfer.setData("text/plain", a.id)}
      onClick={() => onCardClick(a.id)}
      className="cursor-grab rounded-xl border border-border bg-card p-3 shadow-sm hover:border-primary active:cursor-grabbing"
    >
      <div className="flex items-center justify-between">
        <div className="truncate text-sm font-medium">{a.first_name} {a.last_name}</div>
        <MatchPill score={a.match_score} minMatch={minMatch} aiStatus={a.ai_status} aiError={a.ai_last_error} />
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="truncate text-xs text-muted-foreground">{freddo ? zoneAndLocality(a) || a.email : a.email}</span>
        {freddo && a.category && (
          <span className="shrink-0 rounded-full bg-amber-200 px-2 py-0.5 text-[11px] font-bold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200" title="Categoría">{a.category}</span>
        )}
      </div>
    </div>
  );

  if (!shouldVirtualize) {
    return (
      <div ref={parentRef} className="space-y-2 overflow-y-auto pr-1">
        {items.map(renderCard)}
      </div>
    );
  }

  return (
    <div ref={parentRef} className="overflow-y-auto pr-1">
      <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, width: "100%", position: "relative" }}>
        {rowVirtualizer.getVirtualItems().map(vi => {
          const a = items[vi.index];
          return (
            <div
              key={a.id}
              data-index={vi.index}
              ref={rowVirtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${vi.start}px)`,
                paddingBottom: 8,
              }}
            >
              {renderCard(a)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

