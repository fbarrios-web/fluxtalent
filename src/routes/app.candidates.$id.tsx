import { describeAiError } from "@/lib/ai-error-message";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { analyzeApplication, aiInterviewQuestions, aiDraftEmail, aiAnalyzeInterview } from "@/lib/ai.functions";
import { getSignedCvUrl, markApplicationRead, moveApplicationStage, updateApplicationNotes, setApplicationCategory, setApplicationBranch, sendTrainingEmail } from "@/lib/recruiting.functions";
import { CANDIDATE_CATEGORIES, STANDBY_LABEL, MISSING_BRANCH_MESSAGE, interviewSetup, isFreddoOrg, missingBranch } from "@/lib/freddo-rules";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { generateCandidateReport } from "@/lib/candidate-report";
import { normalizeLinkedin } from "@/lib/linkedin";
import { ArrowLeft, Sparkles, Loader2, FileText, Mail, MessageSquare, AlertTriangle, CheckCircle2, FileDown, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MatchPill } from "./app.dashboard";
import { useT } from "@/lib/i18n";
import { applicationAge, birthDateFieldId } from "@/lib/age";

const STAGES = ["received", "read", "interview_1", "interview_2", "interview_3", "hired", "rejected"];
// "Stand by" existe solo en las cuentas tipo Freddo.
const STAGES_WITH_STANDBY = ["received", "read", "interview_1", "interview_2", "interview_3", "standby", "hired", "rejected"];
const TRAINING_PDF_MAX_BYTES = 20 * 1024 * 1024;

const STAGE_LABEL: Record<string, string> = {
  received: "Recibidos", read: "Leídos", interview_1: "Entrevista 1", interview_2: "Entrevista 2",
  interview_3: "Entrevista 3", standby: STANDBY_LABEL, hired: "Contratado", rejected: "No avanza",
};
const EMAIL_KIND_LABEL: Record<string, string> = {
  rejection: "no avanza", interview_invite: "invitación a entrevista",
  offer: "oferta", followup: "seguimiento", custom: "personalizado",
};
function eventLabel(e: any, tr: (s: string, vars?: any) => string): string {
  const t = e?.type ?? "";
  const p = e?.payload ?? {};
  if (t === "stage_change") return tr("Movido a {stage}", { stage: tr(STAGE_LABEL[p.stage] ?? p.stage) });
  if (t === "email_sent") return p.kind ? tr("Email enviado ({kind})", { kind: tr(EMAIL_KIND_LABEL[p.kind] ?? p.kind) }) : tr("Email enviado");
  if (t === "rejection_email_sent") return tr('Email de "No avanza" enviado');
  if (t === "rejection_email_scheduled") return p.due_at ? tr('Email de "No avanza" programado para el {date}', { date: new Date(p.due_at).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", dateStyle: "short", timeStyle: "short" }) }) : tr('Email de "No avanza" programado');
  if (t === "rejection_email_failed") return tr('No se pudo enviar el email de "No avanza"');
  if (t === "auto_reject") return p.reason ? tr("Movido a No avanza automáticamente ({reason})", { reason: p.reason }) : tr("Movido a No avanza automáticamente");

  if (t === "category_set") return p.category ? tr("Categoría {c} asignada", { c: p.category }) : tr("Categoría quitada");
  if (t === "branch_set") return p.branch ? tr("Sucursal asignada: {name}", { name: p.branch }) : tr("Sucursal quitada");
  if (t === "training_email_sent") return tr("Mail de entrenamiento enviado");
  if (t === "offer_email_sent") return tr("Email de oferta enviado");
  if (t === "interview_invite_sent") return tr("Invitación a entrevista enviada");
  if (t === "interview_scheduled") return tr("Entrevista agendada");
  if (t === "manual_created") return tr("Candidato cargado manualmente");
  if (t === "ai_analyzed" || t === "ai_analysis") return tr("Análisis con IA completado");
  return t || tr("Evento");
}
function eventColor(t: string): string {
  if (t === "email_sent" || t === "interview_invite_sent" || t === "rejection_email_sent" || t === "offer_email_sent" || t === "training_email_sent") return "bg-sky-500";
  if (t === "stage_change") return "bg-primary";
  if (t === "interview_scheduled") return "bg-indigo-500";
  if (t === "manual_created") return "bg-emerald-500";
  if (t === "ai_analyzed" || t === "ai_analysis") return "bg-violet-500";
  return "bg-muted-foreground";
}

export const Route = createFileRoute("/app/candidates/$id")({
  staticData: { sitemap: false },
  head: () => ({ meta: [
    { title: "Ficha del postulante | FLUX Talent" },
    { name: "description", content: "Consultá el CV, las observaciones y la etapa del postulante en FLUX Talent." },
    { property: "og:title", content: "Ficha del postulante | FLUX Talent" },
    { property: "og:description", content: "Consultá el CV, las observaciones y la etapa del postulante en FLUX Talent." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: CandidateDetail,
});

function CandidateDetail() {
  const t = useT();
  const { id } = Route.useParams();
  const qc = useQueryClient();
  const analyze = useServerFn(analyzeApplication);
  const move = useServerFn(moveApplicationStage);
  const markRead = useServerFn(markApplicationRead);
  const saveNotes = useServerFn(updateApplicationNotes);
  const signCv = useServerFn(getSignedCvUrl);
  const draftEmail = useServerFn(aiDraftEmail);
  const interviewQs = useServerFn(aiInterviewQuestions);
  const analyzeInterview = useServerFn(aiAnalyzeInterview);
  

  const { data: app, isLoading } = useQuery<any>({
    queryKey: ["candidate", id],
    queryFn: async () => {
      const { data } = await supabase
        .from("applications")
        .select("*, vacancy:vacancies(id, title, requirements, min_match), scorecards(*), application_events(*)")
        .eq("id", id)
        .single();
      return data;
    },
    refetchInterval: (q: any) => (q.state.data?.ai_status === "running" || q.state.data?.ai_status === "pending" ? 3000 : false),
  });

  const { data: orgCfg } = useQuery<{ sensitiveFields: any[]; isFreddo: boolean; orgInPerson: boolean }>({
    queryKey: ["org-candidate-cfg", app?.org_id],
    enabled: !!app?.org_id,
    queryFn: async () => {
      const { data } = await supabase.from("organizations").select("name, sensitive_fields, custom_features").eq("id", app.org_id).maybeSingle();
      return {
        sensitiveFields: (((data as any)?.sensitive_fields ?? []) as any[]),
        isFreddo: isFreddoOrg(data as any),
        orgInPerson: (data as any)?.custom_features?.in_person_interviews === true,
      };
    },
  });
  const orgSensFields = orgCfg?.sensitiveFields;
  const isFreddo = orgCfg?.isFreddo === true;
  const stageOptions = isFreddo ? STAGES_WITH_STANDBY : STAGES;
  const setCategoryFn = useServerFn(setApplicationCategory);
  const setBranchFn = useServerFn(setApplicationBranch);
  const { data: branches } = useQuery({
    queryKey: ["org-branches", app?.org_id],
    enabled: isFreddo && !!app?.org_id,
    queryFn: async () => {
      const { data } = await supabase.from("org_branches").select("id, name").eq("org_id", app.org_id).order("name");
      return data ?? [];
    },
  });
  const inInterview = typeof app?.stage === "string" && app.stage.startsWith("interview_");
  // ¿La agenda de la etapa actual exige sucursal y este postulante todavía no tiene?
  const { data: branchMissing } = useQuery({
    queryKey: ["candidate-branch-check", app?.id, app?.stage, app?.branch_id, orgCfg?.orgInPerson],
    enabled: !!app && !!orgCfg && inInterview,
    queryFn: async () => {
      const { data } = await supabase.from("vacancy_scheduling").select("mode, format, multi_branch")
        .eq("vacancy_id", app.vacancy.id).eq("stage", app.stage).maybeSingle();
      return missingBranch(interviewSetup(data, orgCfg?.orgInPerson === true), app.branch_id);
    },
  });
  const [savingProfile, setSavingProfile] = useState(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [emailKind, setEmailKind] = useState<"rejection" | "interview_invite" | "followup">("interview_invite");
  const [emailBody, setEmailBody] = useState("");
  const [genEmail, setGenEmail] = useState(false);
  const [questions, setQuestions] = useState<any[]>([]);
  const [genQ, setGenQ] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [analysis, setAnalysis] = useState<any | null>(null);
  const [analyzingTr, setAnalyzingTr] = useState(false);
  const [genDoc, setGenDoc] = useState(false);
  const [notes, setNotes] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const markedReadRef = useRef(false);

  useEffect(() => {
    if (!app) return;
    setNotes(app.recruiter_notes ?? "");
  }, [app?.id, app?.recruiter_notes]);

  useEffect(() => {
    if (!app || app.stage !== "received" || markedReadRef.current) return;
    markedReadRef.current = true;
    void markRead({ data: { id } })
      .then((result) => {
        if (result.changed) {
          qc.invalidateQueries({ queryKey: ["candidate", id] });
          qc.invalidateQueries({ queryKey: ["vacancy-apps", app.vacancy?.id] });
        }
      })
      .catch(() => { markedReadRef.current = false; });
  }, [app, id, markRead, qc]);

  if (isLoading || !app) return <div className="p-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  const a = app as any;

  async function runAi() {
    setAnalyzing(true);
    try { await analyze({ data: { applicationId: id } }); toast.success(t("Análisis completado")); qc.invalidateQueries({ queryKey: ["candidate", id] }); }
    catch (e: any) { toast.error(e.message); } finally { setAnalyzing(false); }
  }
  async function setStage(stage: string) {
    const res: any = await move({ data: { id, stage: stage as any } });
    qc.invalidateQueries({ queryKey: ["candidate", id] });
    toast.success(t("Etapa actualizada"));
    if (res?.inviteWarning === MISSING_BRANCH_MESSAGE) toast.error(t(res.inviteWarning), { duration: 10000 });
    else if (res?.inviteWarning) toast.warning(res.inviteWarning);
  }
  async function setCategory(value: string) {
    setSavingProfile(true);
    try {
      const res: any = await setCategoryFn({ data: { id, category: value === "none" ? null : value as any } });
      await qc.invalidateQueries({ queryKey: ["candidate", id] });
      qc.invalidateQueries({ queryKey: ["vacancy-apps", app.vacancy?.id] });
      if (value === "none") toast.success(t("Categoría quitada"));
      else if (res.stage === "standby") toast.success(t("Categoría {c}: el postulante pasó a {stage}", { c: value, stage: STANDBY_LABEL }));
      else if (res.rejection === "scheduled") toast.success(t('Categoría C: pasó a "No avanza". El email sale en 72 hs, de lunes a viernes de 10 a 17 hs'));
      else if (res.rejection === "disabled") toast.success(t('Categoría C: pasó a "No avanza" sin enviar email'));
      else toast.success(t('Categoría C: el postulante pasó a "No avanza"'));
      if (res.warning) toast.warning(res.warning);
    } catch (e: any) { toast.error(e?.message ?? t("No se pudo guardar la categoría")); } finally { setSavingProfile(false); }
  }
  async function setBranch(value: string) {
    setSavingProfile(true);
    try {
      const res: any = await setBranchFn({ data: { id, branchId: value === "none" ? null : value } });
      await qc.invalidateQueries({ queryKey: ["candidate", id] });
      qc.invalidateQueries({ queryKey: ["vacancy-apps", app.vacancy?.id] });
      toast.success(res.invited ? t("Sucursal asignada. Se envió la invitación a la entrevista.") : t("Sucursal actualizada"));
      if (res.inviteWarning) toast.warning(res.inviteWarning);
    } catch (e: any) { toast.error(e?.message ?? t("No se pudo guardar la sucursal")); } finally { setSavingProfile(false); }
  }

  async function persistNotes() {
    setSavingNotes(true);
    try {
      await saveNotes({ data: { id, notes } });
      await qc.invalidateQueries({ queryKey: ["candidate", id] });
      toast.success(t("Observaciones guardadas"));
    } catch (e: any) {
      toast.error(e?.message ?? t("No se pudieron guardar las observaciones"));
    } finally {
      setSavingNotes(false);
    }
  }

  async function openCv() {
    if (!app.cv_url) return;
    const { url } = await signCv({ data: { path: app.cv_url } });
    window.open(url, "_blank");
  }
  async function genEmailNow() {
    setGenEmail(true);
    try { const r = await draftEmail({ data: { applicationId: id, kind: emailKind } }); setEmailBody(r.body); }
    catch (e: any) { toast.error(e.message); } finally { setGenEmail(false); }
  }
  async function genQuestions() {
    setGenQ(true);
    try { const r = await interviewQs({ data: { applicationId: id, stage: app.stage } }); setQuestions(r.questions); }
    catch (e: any) { toast.error(e.message); } finally { setGenQ(false); }
  }
  async function runTranscriptAnalysis(): Promise<any | null> {
    const trimmed = transcript.trim();
    if (trimmed.length < 20) { toast.error(t("Pegá una transcripción más completa (mín. 20 caracteres)")); return null; }
    setAnalyzingTr(true);
    try {
      const r: any = await analyzeInterview({ data: { applicationId: id, transcript: trimmed } });
      setAnalysis(r);
      toast.success(t("Transcripción analizada"));
      return r;
    } catch (e: any) { toast.error(e.message ?? t("Error al analizar")); return null; }
    finally { setAnalyzingTr(false); }
  }

  async function downloadReport() {
    setGenDoc(true);
    try {
      const { data: prof } = await supabase.from("profiles").select("org_id").maybeSingle();
      if (!prof?.org_id) throw new Error(t("Organización no encontrada"));
      const { data: org } = await supabase.from("organizations").select("name, consultancy_name, logo_url, brand_color").eq("id", prof.org_id).single();
      let useAnalysis = analysis;
      if (!useAnalysis && transcript.trim().length >= 20) {
        useAnalysis = await runTranscriptAnalysis();
      }
      await generateCandidateReport({
        org: org as any,
        candidate: a,
        vacancy: { title: a.vacancy?.title },
        analysis: useAnalysis,
      });
      toast.success(t("Informe generado"));
    } catch (e: any) { toast.error(e.message ?? t("Error al generar el informe")); }
    finally { setGenDoc(false); }
  }

  return (
    <div className="p-6 md:p-10">
      <Link to="/app/vacancies/$vacancyId" params={{ vacancyId: app.vacancy.id }} className="mb-4 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> {t("Volver a {title}", { title: app.vacancy.title })}
      </Link>

      <div className="grid gap-6 md:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <header data-tour="cand-header" className="flex items-start justify-between gap-4">
            <div>
              <h1 className="font-display text-4xl">{app.first_name} {app.last_name}</h1>
              <p className="text-muted-foreground">{app.email}{app.phone ? ` · ${app.phone}` : ""}{(() => {
                const fid = birthDateFieldId(orgSensFields);
                const age = applicationAge(app, fid);
                return age != null ? ` · ${t("{n} años", { n: age })}` : "";
              })()}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {app.linkedin && normalizeLinkedin(app.linkedin) && <a href={normalizeLinkedin(app.linkedin)!} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">LinkedIn</a>}
                {app.cv_url && <button onClick={openCv} className="inline-flex items-center gap-1 text-xs text-primary hover:underline"><FileText className="h-3 w-3" /> {t("Ver CV")}</button>}
              </div>
            </div>
            <MatchPill score={app.match_score} aiStatus={app.ai_status} aiError={app.ai_last_error} />
          </header>

          <div data-tour="cand-ai" className="rounded-2xl border border-border bg-card p-5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="flex items-center gap-2 font-semibold"><Sparkles className="h-4 w-4 text-primary" /> {t("Análisis con IA")}</h3>
              {(app.ai_status === "pending" || app.ai_status === "error" || !app.match_score) && (
                <Button size="sm" onClick={runAi} disabled={analyzing}>
                  {analyzing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                  {app.match_score ? t("Re-analizar") : t("Analizar ahora")}
                </Button>
              )}
              {app.ai_status === "running" && <span className="inline-flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> {t("analizando…")}</span>}
            </div>

            {app.ai_status === "error" && !app.ai_summary && (
              <p className="mb-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{t(describeAiError(app.ai_last_error).detail)}</p>
            )}
            {app.ai_summary ? (
              <>
                <p className="text-sm">{app.ai_summary}</p>
                <div className="mt-4 grid gap-3 md:grid-cols-4">
                  {Object.entries(app.match_breakdown ?? {}).map(([k, val]) => (
                    <div key={k} className="rounded-xl bg-muted/40 p-3">
                      <div className="text-xs capitalize text-muted-foreground">{k}</div>
                      <div className="font-display text-2xl">{val as number}%</div>
                    </div>
                  ))}
                </div>
                <div className="mt-4 grid gap-4 md:grid-cols-3">
                  <Insight icon={CheckCircle2} title={t("Fortalezas")} items={app.strengths} color="text-success" />
                  <Insight icon={AlertTriangle} title={t("Gaps")} items={app.gaps} color="text-warning" />
                  <Insight icon={AlertTriangle} title={t("Red flags")} items={app.red_flags} color="text-destructive" />
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t('Todavía sin análisis. Hacé clic en "Analizar ahora".')}</p>
            )}
          </div>

          {isFreddo && app.stage === "hired" && (
            <TrainingEmailCard app={app} onSent={() => qc.invalidateQueries({ queryKey: ["candidate", id] })} />
          )}

          <Tabs defaultValue="screening">
            <TabsList>
              <TabsTrigger data-tour="cand-tab-screening" value="screening">{t("Filtro")}</TabsTrigger>
              <TabsTrigger data-tour="cand-tab-profile" value="profile">{t("Resumen del perfil")}</TabsTrigger>
              <TabsTrigger data-tour="cand-tab-email" value="email"><Mail className="mr-1 h-3 w-3" /> {t("Email")}</TabsTrigger>
              <TabsTrigger data-tour="cand-tab-interview" value="interview"><MessageSquare className="mr-1 h-3 w-3" /> {t("Entrevista")}</TabsTrigger>
              <TabsTrigger data-tour="cand-tab-report" value="report"><FileDown className="mr-1 h-3 w-3" /> {t("Informe")}</TabsTrigger>
            </TabsList>

            <TabsContent value="screening" className="mt-4 rounded-xl border border-border bg-card p-5">
              {Object.entries(app.screening_answers ?? {}).length === 0 && Object.keys(app.sensitive_answers ?? {}).length === 0 && <p className="text-sm text-muted-foreground">{t("Sin respuestas.")}</p>}
              <ul className="space-y-3">
                {Object.entries(app.screening_answers ?? {}).map(([q, a]: any) => (
                  <li key={q}>
                    <div className="text-xs text-muted-foreground">{q}</div>
                    <div className="text-sm">{String(a)}</div>
                  </li>
                ))}
              </ul>
              {!!Object.keys(app.sensitive_answers ?? {}).length && (
                <div className="mt-4 border-t border-border pt-4">
                  <div className="mb-2 text-xs font-semibold uppercase text-muted-foreground">{t("Datos adicionales (confidenciales)")}</div>
                  <ul className="space-y-3">
                    {Object.entries(app.sensitive_answers ?? {}).map(([fid, val]: any) => {
                      const label = (orgSensFields ?? []).find((f: any) => String(f.id) === String(fid))?.label ?? fid;
                      return (
                        <li key={fid}>
                          <div className="text-xs text-muted-foreground">{label}</div>
                          <div className="text-sm">{String(val)}</div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </TabsContent>

            <TabsContent value="profile" className="mt-4 space-y-3 rounded-xl border border-border bg-card p-5">
              {Array.isArray(app.parsed_data?.recent_experience) && app.parsed_data.recent_experience.length > 0 && (
                <div>
                  <div className="text-xs uppercase text-muted-foreground">{t("Últimas 2 experiencias")}</div>
                  <ul className="mt-1 space-y-2 text-sm">
                    {app.parsed_data.recent_experience.slice(0, 2).map((x: any, i: number) => (
                      <li key={i} className="rounded-lg border border-border p-3">
                        <div className="font-medium">{x.role}{x.company ? ` · ${x.company}` : ""}</div>
                        {x.period && <div className="text-xs text-muted-foreground">{x.period}</div>}
                        {x.summary && <p className="mt-1">{x.summary}</p>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {Array.isArray(app.parsed_data?.education_detail) && app.parsed_data.education_detail.length > 0 && (
                <div>
                  <div className="text-xs uppercase text-muted-foreground">{t("Estudios")}</div>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                    {app.parsed_data.education_detail.map((x: string, i: number) => <li key={i}>{x}</li>)}
                  </ul>
                </div>
              )}
              {(["experience", "education", "skills"] as const).map(k => (
                <div key={k}>
                  <div className="text-xs uppercase text-muted-foreground">{k}</div>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                    {(app.parsed_data?.[k] ?? []).map((x: string, i: number) => <li key={i}>{x}</li>)}
                  </ul>
                </div>
              ))}
            </TabsContent>

            <TabsContent value="email" className="mt-4 space-y-3 rounded-xl border border-border bg-card p-5">
              <div className="flex flex-wrap items-center gap-2">
                <Select value={emailKind} onValueChange={(v: any) => setEmailKind(v)}>
                  <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="interview_invite">{t("Invitar a entrevista")}</SelectItem>
                    <SelectItem value="rejection">{t("No avanza (amable)")}</SelectItem>
                    <SelectItem value="followup">{t("Seguimiento")}</SelectItem>
                  </SelectContent>
                </Select>
                <Button onClick={genEmailNow} disabled={genEmail} variant="outline">
                  {genEmail ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />} {t("Redactar con IA")}
                </Button>
              </div>
              <Textarea rows={10} value={emailBody} onChange={e => setEmailBody(e.target.value)} placeholder={t("Tu email aparecerá acá…")} />
              <Button asChild disabled={!emailBody}>
                <a href={`mailto:${app.email}?subject=${encodeURIComponent(t("Sobre tu postulación a {title}", { title: app.vacancy.title }))}&body=${encodeURIComponent(emailBody)}`}>{t("Abrir en email")}</a>
              </Button>
            </TabsContent>

            <TabsContent value="interview" className="mt-4 space-y-3 rounded-xl border border-border bg-card p-5">
              <Button onClick={genQuestions} disabled={genQ} variant="outline">
                {genQ ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />} {t("Generar preguntas")}
              </Button>
              <ol className="mt-2 space-y-3">
                {questions.map((q, i) => (
                  <li key={i} className="rounded-lg border border-border p-3">
                    <div className="text-xs uppercase text-muted-foreground">{q.topic}</div>
                    <div className="mt-1 font-medium">{i + 1}. {q.question}</div>
                    <div className="mt-1 text-xs italic text-muted-foreground">{q.rationale}</div>
                  </li>
                ))}
              </ol>
            </TabsContent>

            <TabsContent value="report" className="mt-4 space-y-3 rounded-xl border border-border bg-card p-5">
              <div>
                <h4 className="text-sm font-semibold">{t("Informe del candidato (Word)")}</h4>
                <p className="text-xs text-muted-foreground">{t("Pegá la transcripción y la IA la cruza con el perfil y la vacante. El informe NO incluye la transcripción cruda: se exporta el análisis estructurado.")}</p>
              </div>
              <Textarea rows={10} placeholder={t("Pegá acá la transcripción o resumen de la entrevista…")} value={transcript} onChange={e => { setTranscript(e.target.value); setAnalysis(null); }} />
              <div className="flex flex-wrap gap-2">
                <Button onClick={runTranscriptAnalysis} disabled={analyzingTr || !transcript.trim()} variant="outline">
                  {analyzingTr ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                  {t("Analizar transcripción")}
                </Button>
                <Button onClick={downloadReport} disabled={genDoc || analyzingTr}>
                  {genDoc ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileDown className="mr-2 h-4 w-4" />}
                  {t("Generar y descargar Word")}
                </Button>
              </div>
              {analysis && (
                <div className="mt-3 space-y-3 rounded-lg border border-border bg-muted/30 p-4 text-sm">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">{t("Alineación: {n}%", { n: analysis.alignment_score })}</span>
                    <span className="rounded-full bg-foreground/10 px-2.5 py-0.5 text-xs font-medium uppercase">{analysis.recommendation}</span>
                  </div>
                  <p>{analysis.summary}</p>
                  {!!analysis.strengths?.length && (
                    <div><div className="text-xs font-semibold text-success">{t("A favor")}</div><ul className="list-disc pl-5 text-xs">{analysis.strengths.map((s: string, i: number) => <li key={i}>{s}</li>)}</ul></div>
                  )}
                  {!!analysis.concerns?.length && (
                    <div><div className="text-xs font-semibold text-warning">{t("Atención")}</div><ul className="list-disc pl-5 text-xs">{analysis.concerns.map((s: string, i: number) => <li key={i}>{s}</li>)}</ul></div>
                  )}
                </div>
              )}
            </TabsContent>

          </Tabs>
        </div>

        <aside className="space-y-4">
          <div className="rounded-2xl border border-border bg-card p-4">
            <h4 data-tour="cand-stage" className="mb-2 text-xs font-semibold uppercase text-muted-foreground">{t("Etapa")}</h4>
            <Select value={app.stage} onValueChange={setStage}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{stageOptions.map(s => <SelectItem key={s} value={s}>{t(STAGE_LABEL[s])}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {isFreddo && (
            <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
              <div>
                <Label htmlFor="candidate-category" className="mb-2 block text-xs font-semibold uppercase text-muted-foreground">{t("Categoría")}</Label>
                <Select value={app.category ?? "none"} onValueChange={setCategory} disabled={savingProfile}>
                  <SelectTrigger id="candidate-category"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("Sin categoría")}</SelectItem>
                    {CANDIDATE_CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="mt-1 text-xs text-muted-foreground">{t('A, A-, B+, B y B- llevan al postulante a "{stage}". La categoría C lo pasa a "No avanza".', { stage: STANDBY_LABEL })}</p>
              </div>
              <div>
                <Label htmlFor="candidate-branch" className="mb-2 block text-xs font-semibold uppercase text-muted-foreground">{t("Sucursal asignada")}</Label>
                <Select value={app.branch_id ?? "none"} onValueChange={setBranch} disabled={savingProfile}>
                  <SelectTrigger id="candidate-branch"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("Sin sucursal")}</SelectItem>
                    {(branches ?? []).map(b => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="mt-1 text-xs text-muted-foreground">{t("Es la sucursal donde el postulante hace la entrevista presencial. En las entrevistas con Multisucursal solo ve y reserva los horarios de esta sucursal; sin sucursal asignada no se le envía la invitación. También sale en el Excel de la vacante.")}</p>
                {!branches?.length && <p className="mt-1 text-xs text-muted-foreground">{t("Las sucursales se cargan en la Agenda de la vacante, activando Multisucursal.")}</p>}
              </div>
              {branchMissing && (
                <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm font-medium text-destructive">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{t("Falta seleccionar sucursal")}. {t("La invitación a la entrevista no se envía hasta que elijas una.")}</span>
                </div>
              )}
            </div>
          )}
          <div className="rounded-2xl border border-border bg-card p-4">
            <h4 className="mb-2 text-xs font-semibold uppercase text-muted-foreground">{t("Notas y observaciones")}</h4>
            <Textarea
              rows={6}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t("Agregá información interna sobre este postulante…")}
              maxLength={5000}
            />
            <Button className="mt-3 w-full" size="sm" onClick={persistNotes} disabled={savingNotes || notes === (app.recruiter_notes ?? "")}>
              {savingNotes && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t("Guardar observaciones")}
            </Button>
            <p className="mt-2 text-xs text-muted-foreground">{t("Solo las personas de tu organización pueden ver estas notas.")}</p>
          </div>
          <div className="rounded-2xl border border-border bg-card p-4">
            <h4 data-tour="cand-history" className="mb-3 text-xs font-semibold uppercase text-muted-foreground">{t("Historial")}</h4>
            <ul className="space-y-2 text-xs">
              {(app.application_events ?? []).slice().sort((a: any, b: any) => +new Date(b.created_at) - +new Date(a.created_at)).map((e: any) => {
                const label = eventLabel(e, t);
                return (
                  <li key={e.id} className="flex gap-2 text-muted-foreground">
                    <div className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${eventColor(e.type)}`} />
                    <div><span className="font-medium text-foreground">{label}</span><br />{new Date(e.created_at).toLocaleString("es-AR")}</div>
                  </li>
                );
              })}
              <li className="flex gap-2 text-muted-foreground">
                <div className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground" />
                <div><span className="font-medium text-foreground">{t("Postulación recibida")}</span><br />{new Date(app.created_at).toLocaleString("es-AR")}</div>
              </li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}

function TrainingEmailCard({ app, onSent }: { app: any; onSent: () => void }) {
  const t = useT();
  const send = useServerFn(sendTrainingEmail);
  const fileRef = useRef<HTMLInputElement>(null);
  const [subject, setSubject] = useState(`Información sobre tu entrenamiento — ${app.vacancy?.title ?? ""}`);
  const [body, setBody] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);

  function pickFile(f: File | null) {
    if (f && f.type !== "application/pdf" && !/\.pdf$/i.test(f.name)) { toast.error(t("El archivo tiene que ser un PDF.")); f = null; }
    if (f && f.size > TRAINING_PDF_MAX_BYTES) { toast.error(t("El PDF supera los 20 MB.")); f = null; }
    if (!f && fileRef.current) fileRef.current.value = "";
    setFile(f);
  }
  async function onSend() {
    if (subject.trim().length < 3 || body.trim().length < 3) { toast.error(t("Completá el asunto y el mensaje.")); return; }
    setSending(true);
    try {
      let attachmentPath: string | null = null;
      if (file) {
        const safe = file.name.replace(/\.pdf$/i, "").replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 80) || "entrenamiento";
        attachmentPath = `${app.org_id}/${app.id}/${Date.now()}-${safe}.pdf`;
        const { error } = await supabase.storage.from("training-docs").upload(attachmentPath, file, { contentType: "application/pdf" });
        if (error) throw new Error(t("No se pudo cargar el PDF. Revisá que sea un PDF de hasta 20 MB."));
      }
      await send({ data: { applicationId: app.id, subject: subject.trim(), body: body.trim(), attachmentPath, attachmentName: file?.name ?? null } });
      toast.success(t("Mail de entrenamiento enviado a {email}", { email: app.email }));
      setBody("");
      pickFile(null);
      onSent();
    } catch (e: any) { toast.error(e?.message ?? t("No se pudo enviar el mail")); } finally { setSending(false); }
  }
  return (
    <div className="space-y-3 rounded-2xl border border-border bg-card p-5">
      <div>
        <h3 className="flex items-center gap-2 font-semibold"><Mail className="h-4 w-4 text-primary" /> {t("Mail de entrenamiento")}</h3>
        <p className="text-xs text-muted-foreground">{t("Contale al nuevo ingresante los datos del entrenamiento. Se envía a {email} desde tu casilla conectada.", { email: app.email })}</p>
      </div>
      <div><Label htmlFor="training-subject">{t("Asunto")}</Label><Input id="training-subject" maxLength={200} value={subject} onChange={e => setSubject(e.target.value)} /></div>
      <div><Label htmlFor="training-body">{t("Mensaje")}</Label><Textarea id="training-body" rows={8} maxLength={8000} value={body} onChange={e => setBody(e.target.value)} placeholder={t("Día, horario, lugar, qué tiene que llevar…")} /></div>
      <div>
        <Label htmlFor="training-pdf">{t("PDF adjunto (opcional, hasta 20 MB)")}</Label>
        <Input id="training-pdf" ref={fileRef} type="file" accept="application/pdf,.pdf" onChange={e => pickFile(e.target.files?.[0] ?? null)} />
        <p className="mt-1 text-xs text-muted-foreground">{file
          ? t("{name} · {mb} MB. El mail incluye un botón para descargarlo.", { name: file.name, mb: (file.size / 1024 / 1024).toFixed(1) })
          : t("El ingresante lo descarga con un botón dentro del mail.")}</p>
      </div>
      <Button onClick={onSend} disabled={sending}>
        {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}{t("Enviar mail")}
      </Button>
    </div>
  );
}

function Insight({ icon: Icon, title, items, color }: any) {
  return (
    <div className="rounded-xl bg-muted/40 p-3">
      <div className={`mb-1 flex items-center gap-1.5 text-xs font-semibold ${color}`}><Icon className="h-3.5 w-3.5" /> {title}</div>
      {!items?.length ? <div className="text-xs text-muted-foreground">—</div> :
        <ul className="space-y-1 text-xs">{items.map((s: string, i: number) => <li key={i}>· {s}</li>)}</ul>}
    </div>
  );
}

