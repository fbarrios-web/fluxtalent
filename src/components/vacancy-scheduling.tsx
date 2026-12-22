import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Loader2, Plus, X, RefreshCw, AlertTriangle, MapPin, Users, Trash2, Pencil } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useT } from "@/lib/i18n";
import {
  getVacancyScheduling, saveVacancyScheduling, regenerateSlots,
  setSlotStatus, addManualSlot, checkSchedulingOverlaps,
  addGroupSlot, deleteGroupSlot, updateGroupSlot, saveSchedulingMode,
} from "@/lib/scheduling.functions";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { InterviewSetup } from "@/lib/freddo-rules";

type Branch = { id: string; name: string; address: string | null; location_url: string | null };


const WEEKDAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const STAGES = [
  { id: "interview_1", label: "Entrevista 1" },
  { id: "interview_2", label: "Entrevista 2" },
  { id: "interview_3", label: "Entrevista 3" },
] as const;

type StageId = typeof STAGES[number]["id"];

type Rule = {
  weekdays: number[];
  startTime: string;
  endTime: string;
  effectiveFrom: string;
  effectiveUntil: string;
};

export function VacancyScheduling({ vacancyId }: { vacancyId: string }) {
  const t = useT();
  const [stage, setStage] = useState<StageId>("interview_1");
  return (
    <Tabs value={stage} onValueChange={(v) => setStage(v as StageId)}>
      <TabsList data-tour="sched-stages">
        {STAGES.map(s => <TabsTrigger key={s.id} value={s.id}>{t(s.label)}</TabsTrigger>)}
      </TabsList>
      {STAGES.map(s => (
        <TabsContent key={s.id} value={s.id} className="mt-4">
          {stage === s.id && <StageScheduling vacancyId={vacancyId} stage={s.id} />}
        </TabsContent>
      ))}
    </Tabs>
  );
}

const STAGE_LABELS: Record<string, string> = {
  interview_1: "Entrevista 1",
  interview_2: "Entrevista 2",
  interview_3: "Entrevista 3",
};

type Overlap = { start: string; vacancyTitle: string; stage: string; sameVacancy: boolean };

function StageScheduling({ vacancyId, stage }: { vacancyId: string; stage: StageId }) {
  const t = useT();
  const qc = useQueryClient();
  const get = useServerFn(getVacancyScheduling);
  const save = useServerFn(saveVacancyScheduling);
  const regen = useServerFn(regenerateSlots);
  const setStatus = useServerFn(setSlotStatus);
  const addManual = useServerFn(addManualSlot);
  const checkOverlaps = useServerFn(checkSchedulingOverlaps);

  const { data, isLoading } = useQuery({
    queryKey: ["vac-sched", vacancyId, stage],
    queryFn: () => get({ data: { vacancyId, stage } }),
  });

  const [duration, setDuration] = useState(30);
  const [instructions, setInstructions] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [interviewerEmail, setInterviewerEmail] = useState("");
  const [extraInvitees, setExtraInvitees] = useState<string[]>([]);
  const [newInvitee, setNewInvitee] = useState("");
  const [rules, setRules] = useState<Rule[]>([]);
  const [manualDate, setManualDate] = useState("");
  const [manualTime, setManualTime] = useState("");
  const [ruleToDelete, setRuleToDelete] = useState<{ index: number; rule: Rule } | null>(null);
  const [deletingRule, setDeletingRule] = useState(false);
  const [checkingOverlaps, setCheckingOverlaps] = useState(false);
  const [overlapWarning, setOverlapWarning] = useState<
    { count: number; overlaps: Overlap[]; onConfirm: () => void } | null
  >(null);


  useEffect(() => {
    if (data) {
      setDuration(data.config?.duration_minutes ?? 30);
      setInstructions(data.config?.instructions ?? "");
      setEnabled(data.config?.enabled ?? true);
      setInterviewerEmail((data.config as any)?.interviewer_email ?? "");
      const inv = (data.config as any)?.extra_invitees;
      setExtraInvitees(Array.isArray(inv) ? inv.filter((x: any) => typeof x === "string") : []);
      const groups = new Map<string, Rule>();
      for (const r of (data.rules ?? []) as any[]) {
        const startTime = r.start_time?.slice(0, 5) ?? "09:00";
        const endTime = r.end_time?.slice(0, 5) ?? "12:00";
        const effectiveFrom = r.effective_from ?? "";
        const effectiveUntil = r.effective_until ?? "";
        const key = `${startTime}|${endTime}|${effectiveFrom}|${effectiveUntil}`;
        const cur = groups.get(key);
        if (cur) cur.weekdays.push(r.weekday);
        else groups.set(key, { weekdays: [r.weekday], startTime, endTime, effectiveFrom, effectiveUntil });
      }
      setRules(Array.from(groups.values()).map(g => ({ ...g, weekdays: g.weekdays.sort() })));
    }
  }, [data]);

  function toggleDay(i: number, day: number) {
    setRules(rules.map((r, j) => {
      if (j !== i) return r;
      const has = r.weekdays.includes(day);
      return { ...r, weekdays: has ? r.weekdays.filter(d => d !== day) : [...r.weekdays, day].sort() };
    }));
  }

  function addInvitee() {
    const e = newInvitee.trim().toLowerCase();
    if (!e) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { toast.error(t("Email inválido")); return; }
    if (extraInvitees.includes(e)) { setNewInvitee(""); return; }
    setExtraInvitees([...extraInvitees, e]);
    setNewInvitee("");
  }

  function buildRulesPayload(nextRules: Rule[]) {
    return nextRules
      .filter(r => r.weekdays.length > 0)
      .map(r => ({
        weekdays: r.weekdays,
        startTime: r.startTime,
        endTime: r.endTime,
        effectiveFrom: r.effectiveFrom || null,
        effectiveUntil: r.effectiveUntil || null,
      }));
  }

  async function persistRules(nextRules: Rule[]) {
    const payload = buildRulesPayload(nextRules);
    await save({ data: {
      vacancyId, stage,
      durationMinutes: duration, instructions, enabled,
      interviewerEmail: interviewerEmail || null,
      extraInvitees,
      rules: payload,
    } });
    return payload;
  }

  async function doSave() {
    try {
      const payload = await persistRules(rules);
      let createdMsg = "";
      if (payload.length > 0) {
        try {
          const res = await regen({ data: { vacancyId, stage, days: 30 } });
          createdMsg = ` · ${t("{n} slots generados", { n: res.created })}`;
        } catch { /* noop */ }
      }
      toast.success(t("Configuración guardada") + createdMsg);
      qc.invalidateQueries({ queryKey: ["vac-sched", vacancyId, stage] });
    } catch (e: any) { toast.error(e.message); }
  }

  async function onSave() {
    const payload = buildRulesPayload(rules);
    if (payload.length === 0) { await doSave(); return; }
    setCheckingOverlaps(true);
    try {
      const res = await checkOverlaps({ data: {
        vacancyId, stage, durationMinutes: duration, days: 30, rules: payload,
      } });
      if (res.count > 0) {
        setOverlapWarning({ count: res.count, overlaps: res.overlaps as Overlap[], onConfirm: doSave });
        return;
      }
    } catch { /* si falla el chequeo, seguimos con el guardado */ }
    finally { setCheckingOverlaps(false); }
    await doSave();
  }


  async function confirmDeleteRule() {
    if (!ruleToDelete) return;
    const nextRules = rules.filter((_, j) => j !== ruleToDelete.index);
    setDeletingRule(true);
    try {
      const payload = await persistRules(nextRules);
      let createdMsg = "";
      if (payload.length > 0) {
        const res = await regen({ data: { vacancyId, stage, days: 30 } });
        createdMsg = ` ${t("{n} slots vigentes fueron recalculados.", { n: res.created })}`;
      }
      setRules(nextRules);
      setRuleToDelete(null);
      toast.success(t("Franja eliminada. Los slots asociados fueron eliminados.") + createdMsg);
      qc.invalidateQueries({ queryKey: ["vac-sched", vacancyId, stage] });
    } catch (e: any) {
      toast.error(e.message || t("No se pudo eliminar la franja"));
    } finally {
      setDeletingRule(false);
    }
  }

  async function onRegenerate() {
    try {
      const res = await regen({ data: { vacancyId, stage, days: 30 } });
      toast.success(t("{n} slots creados para los próximos 30 días", { n: res.created }));
      qc.invalidateQueries({ queryKey: ["vac-sched", vacancyId, stage] });
    } catch (e: any) { toast.error(e.message); }
  }

  async function doAddManual(iso: string) {
    try {
      await addManual({ data: { vacancyId, stage, startISO: iso, durationMinutes: duration } });
      setManualTime("");
      toast.success(t("Slot agregado"));
      qc.invalidateQueries({ queryKey: ["vac-sched", vacancyId, stage] });
    } catch (e: any) { toast.error(e.message); }
  }

  async function onAddManual() {
    if (!manualDate || !manualTime) return;
    const iso = new Date(`${manualDate}T${manualTime}:00`).toISOString();
    setCheckingOverlaps(true);
    try {
      const res = await checkOverlaps({ data: {
        vacancyId, stage, durationMinutes: duration, rules: [], manualStartISO: iso,
      } });
      if (res.count > 0) {
        setOverlapWarning({
          count: res.count,
          overlaps: res.overlaps as Overlap[],
          onConfirm: () => doAddManual(iso),
        });
        return;
      }
    } catch { /* noop */ }
    finally { setCheckingOverlaps(false); }
    await doAddManual(iso);
  }


  async function toggle(slotId: string, current: string) {
    try {
      await setStatus({ data: { slotId, status: current === "open" ? "blocked" : "open" } });
      qc.invalidateQueries({ queryKey: ["vac-sched", vacancyId, stage] });
    } catch (e: any) { toast.error(e.message); }
  }

  if (isLoading) return <div className="p-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ["vac-sched", vacancyId, stage] });
    qc.invalidateQueries({ queryKey: ["org-branches"] });
  };
  const modeCard = data?.canConfigureMode
    ? <ModeCard vacancyId={vacancyId} stage={stage} setup={data.setup} onSaved={refreshAll} />
    : null;
  if (data?.inPerson) {
    return (
      <div className="space-y-6">
        {modeCard && <div className="p-1 pb-0">{modeCard}</div>}
        {data.setup.multiBranch && data.orgId && (
          <div className="p-1 pb-0"><BranchManager orgId={data.orgId} branches={data.branches as Branch[]} onChanged={refreshAll} /></div>
        )}
        <InPersonGroups vacancyId={vacancyId} stage={stage} data={data} />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-1">
      {modeCard}
      <div data-tour="sched-general" className="rounded-xl border bg-card p-5 space-y-4">
        <h3 className="font-semibold">{t("Configuración general")}</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <Label>{t("Duración del slot (minutos)")}</Label>
            <Input type="number" min={15} max={240} value={duration} onChange={e => setDuration(Number(e.target.value))} />
          </div>
          <div className="flex items-end gap-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
              {t("Habilitar esta agenda")}
            </label>
          </div>
          <div className="sm:col-span-2">
            <Label>{t("Email del entrevistador (opcional)")}</Label>
            <Input type="email" placeholder={t("entrevistador@empresa.com")}
              value={interviewerEmail} onChange={e => setInterviewerEmail(e.target.value)} />
            <p className="mt-1 text-xs text-muted-foreground">{t("Se agrega como invitado al evento de Calendar de esta etapa.")}</p>
          </div>
          <div className="sm:col-span-2">
            <Label>{t("Invitados extra")}</Label>
            <div className="flex gap-2">
              <Input type="email" placeholder={t("invitado@empresa.com")}
                value={newInvitee} onChange={e => setNewInvitee(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addInvitee(); } }} />
              <Button type="button" variant="outline" onClick={addInvitee}><Plus className="h-4 w-4" /></Button>
            </div>
            {extraInvitees.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {extraInvitees.map(e => (
                  <span key={e} className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-xs">
                    {e}
                    <button type="button" onClick={() => setExtraInvitees(extraInvitees.filter(x => x !== e))}>
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        <div>
          <Label>{t("Instrucciones para el postulante (opcional)")}</Label>
          <Textarea value={instructions} onChange={e => setInstructions(e.target.value)} rows={2} />
        </div>
      </div>

      <div data-tour="sched-weekly" className="rounded-xl border bg-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">{t("Disponibilidad semanal recurrente")}</h3>
          <Button size="sm" variant="outline" onClick={() => setRules([...rules, { weekdays: [1], startTime: "09:00", endTime: "12:00", effectiveFrom: "", effectiveUntil: "" }])}>
            <Plus className="h-4 w-4 mr-1" /> {t("Agregar franja")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("Elegí uno o varios días de la semana, el horario, y opcionalmente desde / hasta cuándo se aplica esta franja.")}</p>
        {rules.length === 0 && <p className="text-sm text-muted-foreground">{t("No hay franjas. Agregá una arriba.")}</p>}
        <div className="space-y-4">
          {rules.map((r, i) => (
            <div key={i} className="rounded-lg border bg-background/40 p-3 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1">
                  <Label className="text-xs">{t("Días de la semana")}</Label>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {WEEKDAYS.map((d, idx) => {
                      const active = r.weekdays.includes(idx);
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => toggleDay(i, idx)}
                          className={`rounded-md border px-2 py-1 text-xs transition-colors ${active ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-accent"}`}
                        >{d}</button>
                      );
                    })}
                  </div>
                </div>
                <Button size="icon" variant="ghost" aria-label={t("Eliminar franja")} onClick={() => setRuleToDelete({ index: i, rule: r })}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <div>
                  <Label className="text-xs">{t("Hora inicio")}</Label>
                  <Input type="time" value={r.startTime}
                    onChange={e => setRules(rules.map((x, j) => j === i ? { ...x, startTime: e.target.value } : x))} />
                </div>
                <div>
                  <Label className="text-xs">{t("Hora fin")}</Label>
                  <Input type="time" value={r.endTime}
                    onChange={e => setRules(rules.map((x, j) => j === i ? { ...x, endTime: e.target.value } : x))} />
                </div>
                <div>
                  <Label className="text-xs">{t("Desde (opcional)")}</Label>
                  <Input type="date" value={r.effectiveFrom}
                    onChange={e => setRules(rules.map((x, j) => j === i ? { ...x, effectiveFrom: e.target.value } : x))} />
                </div>
                <div>
                  <Label className="text-xs">{t("Hasta (opcional)")}</Label>
                  <Input type="date" value={r.effectiveUntil}
                    onChange={e => setRules(rules.map((x, j) => j === i ? { ...x, effectiveUntil: e.target.value } : x))} />
                </div>
              </div>
            </div>
          ))}
        </div>
        <div data-tour="sched-save" className="flex gap-2 pt-2 border-t">
          <Button onClick={onSave} disabled={checkingOverlaps}>
            {checkingOverlaps ? <><Loader2 className="h-4 w-4 mr-1 animate-spin" />{t("Verificando…")}</> : t("Guardar")}
          </Button>
          <Button variant="outline" onClick={onRegenerate}><RefreshCw className="h-4 w-4 mr-1" />{t("Regenerar 30 días")}</Button>
        </div>
      </div>

      <div data-tour="sched-manual" className="rounded-xl border bg-card p-5 space-y-4">
        <h3 className="font-semibold">{t("Agregar horario puntual")}</h3>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <Label>{t("Fecha")}</Label>
            <Input type="date" value={manualDate} onChange={e => setManualDate(e.target.value)} />
          </div>
          <div>
            <Label>{t("Hora")}</Label>
            <Input type="time" value={manualTime} onChange={e => setManualTime(e.target.value)} />
          </div>
          <Button onClick={onAddManual} disabled={!manualDate || !manualTime || checkingOverlaps}>{t("Agregar")}</Button>
        </div>
      </div>

      <AlertDialog open={!!overlapWarning} onOpenChange={(open) => { if (!open) setOverlapWarning(null); }}>
        <AlertDialogContent className="max-w-2xl">
          <AlertDialogHeader>
            <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-destructive/10">
              <AlertTriangle className="h-8 w-8 text-destructive" />
            </div>
            <AlertDialogTitle className="text-center text-xl">
              {t("Se detectaron {n} horarios superpuestos", { n: overlapWarning?.count ?? 0 })}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-center">
              {t("Estos horarios se pisan con agendas de otras vacantes o de otras etapas de esta misma búsqueda. Si continuás, ambos horarios quedarán disponibles y podrías recibir dos entrevistas a la misma hora.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-64 overflow-y-auto rounded-lg border divide-y text-sm">
            {overlapWarning?.overlaps.map((o, i) => (
              <div key={i} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="font-medium">
                  {new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short" }).format(new Date(o.start))}
                </span>
                <span className="text-right text-muted-foreground">
                  {o.sameVacancy ? t("Esta vacante") : o.vacancyTitle} · {t(STAGE_LABELS[o.stage] ?? o.stage)}
                </span>
              </div>
            ))}
            {overlapWarning && overlapWarning.count > overlapWarning.overlaps.length && (
              <div className="px-3 py-2 text-xs text-muted-foreground">
                {t("y {n} más…", { n: overlapWarning.count - overlapWarning.overlaps.length })}
              </div>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar y elegir otro horario")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const fn = overlapWarning?.onConfirm; setOverlapWarning(null); fn?.(); }}>
              {t("Continuar igual")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>


      <AlertDialog open={!!ruleToDelete} onOpenChange={(open) => { if (!open && !deletingRule) setRuleToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("¿Eliminar esta franja horaria?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Se eliminará la franja de {from} a {to} y sus slots futuros libres o bloqueados. Las entrevistas ya reservadas y los horarios manuales no se eliminan.", { from: ruleToDelete?.rule.startTime ?? "", to: ruleToDelete?.rule.endTime ?? "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingRule}>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingRule}
              onClick={(event) => { event.preventDefault(); confirmDeleteRule(); }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deletingRule ? <Loader2 className="h-4 w-4 animate-spin" /> : t("Eliminar franja y slots")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div data-tour="sched-calendar" className="rounded-xl border bg-card p-5">
        <h3 className="font-semibold mb-3">{t("Calendario ({n})", { n: data?.slots?.length ?? 0 })}</h3>
        {(!data?.slots || data.slots.length === 0) ? (
          <p className="text-sm text-muted-foreground">{t('Sin slots cargados. Configurá la disponibilidad y tocá "Regenerar".')}</p>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-96 overflow-y-auto">
            {data.slots.map((s: any) => {
              const dt = new Date(s.start_at);
              const label = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short" }).format(dt);
              const isBooked = s.status === "booked";
              const isBlocked = s.status === "blocked";
              return (
                <button key={s.id} disabled={isBooked} onClick={() => toggle(s.id, s.status)}
                  className={`rounded border px-3 py-2 text-xs text-left transition-colors ${
                    isBooked ? "bg-muted text-muted-foreground cursor-not-allowed" :
                    isBlocked ? "bg-destructive/10 line-through text-muted-foreground" :
                    "bg-background hover:bg-accent"
                  }`}>
                  <div className="font-medium">{label}</div>
                  <div className="opacity-60">{isBooked ? t("Reservado") : isBlocked ? t("Bloqueado") : t("Libre")}</div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function ModeCard({ vacancyId, stage, setup, onSaved }: { vacancyId: string; stage: StageId; setup: InterviewSetup; onSaved: () => void }) {
  const t = useT();
  const saveMode = useServerFn(saveSchedulingMode);
  const [saving, setSaving] = useState(false);
  async function change(patch: Partial<InterviewSetup>) {
    const next = { ...setup, ...patch };
    setSaving(true);
    try {
      await saveMode({ data: { vacancyId, stage, mode: next.mode, format: next.format, multiBranch: next.multiBranch } });
      toast.success(t("Modalidad de la entrevista actualizada"));
      onSaved();
    } catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  }
  return (
    <div className="rounded-xl border bg-card p-5 space-y-3">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold">{t("Tipo de entrevista")}</h3>
        {saving && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor={`mode-${stage}`}>{t("Modalidad")}</Label>
          <Select value={setup.mode} disabled={saving} onValueChange={v => change({ mode: v as InterviewSetup["mode"] })}>
            <SelectTrigger id={`mode-${stage}`}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="in_person">{t("Presencial")}</SelectItem>
              <SelectItem value="virtual">{t("Virtual")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label htmlFor={`format-${stage}`}>{t("Formato")}</Label>
          <Select value={setup.format} disabled={saving} onValueChange={v => change({ format: v as InterviewSetup["format"] })}>
            <SelectTrigger id={`format-${stage}`}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="group">{t("Grupal")}</SelectItem>
              <SelectItem value="individual">{t("Individual")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {setup.mode === "in_person" && (
          <div>
            <Label htmlFor={`multi-${stage}`}>{t("Multisucursal")}</Label>
            <Select value={setup.multiBranch ? "yes" : "no"} disabled={saving} onValueChange={v => change({ multiBranch: v === "yes" })}>
              <SelectTrigger id={`multi-${stage}`}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="no">{t("No")}</SelectItem>
                <SelectItem value="yes">{t("Sí")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      {setup.mode === "virtual" && (
        <p className="text-xs text-muted-foreground">{t("Multisucursal solo aplica a las entrevistas presenciales: en las virtuales no se usa la sucursal del postulante.")}</p>
      )}
      {setup.mode === "in_person" && (
        <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
          <p className="mb-1 font-semibold text-foreground">{t("¿Cómo funciona Multisucursal?")}</p>
          <ul className="list-disc space-y-1 pl-4">
            <li><span className="font-medium text-foreground">{t("No")}:</span> {t("la entrevista se hace en un único lugar y todos los postulantes invitados ven los mismos días y horarios.")}</li>
            <li><span className="font-medium text-foreground">{t("Sí")}:</span> {t("cargás los días y horarios por sucursal. Cada postulante solo ve y reserva los horarios de la sucursal asignada en su ficha.")}</li>
            <li>{t("Con Multisucursal en Sí, antes de invitar hay que elegir la sucursal en la ficha del postulante. Si no la tiene, la invitación no se envía y aparece el aviso “Falta seleccionar sucursal”.")}</li>
            <li>{t("Dos sucursales pueden tener entrevistas el mismo día y a la misma hora.")}</li>
          </ul>
        </div>
      )}
    </div>
  );
}

function BranchManager({ orgId, branches, onChanged }: { orgId: string; branches: Branch[]; onChanged: () => void }) {
  const t = useT();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  function reset() { setEditingId(null); setName(""); setAddress(""); setUrl(""); }
  async function onSave() {
    if (name.trim().length < 2) { toast.error(t("Completá el nombre de la sucursal.")); return; }
    setSaving(true);
    try {
      const row = { name: name.trim(), address: address.trim() || null, location_url: url.trim() || null };
      const { error } = editingId
        ? await supabase.from("org_branches").update(row).eq("id", editingId)
        : await supabase.from("org_branches").insert({ ...row, org_id: orgId });
      if (error) throw new Error(error.code === "23505" ? t("Ya existe una sucursal con ese nombre.") : error.message);
      toast.success(editingId ? t("Sucursal actualizada") : t("Sucursal agregada"));
      reset();
      onChanged();
    } catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  }
  async function onDelete(b: Branch) {
    if (!window.confirm(t("¿Eliminar la sucursal {name}? Los postulantes y horarios asignados quedan sin sucursal.", { name: b.name }))) return;
    const { error } = await supabase.from("org_branches").delete().eq("id", b.id);
    if (error) { toast.error(error.message); return; }
    if (editingId === b.id) reset();
    onChanged();
  }
  return (
    <div className="rounded-xl border bg-card p-5 space-y-3">
      <div>
        <h3 className="font-semibold">{t("Sucursales ({n})", { n: branches.length })}</h3>
        <p className="text-xs text-muted-foreground">{t("La lista es de toda la cuenta: se usa en todas las vacantes y en la ficha de cada postulante.")} {t("Elegí la sucursal al cargar cada horario; la sucursal de cada postulante se asigna desde su ficha, en “Sucursal asignada”.")}</p>
      </div>
      {branches.length > 0 && (
        <div className="divide-y rounded-lg border">
          {branches.map(b => (
            <div key={b.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 text-sm">
              <div className="min-w-0">
                <div className="truncate font-medium">{b.name}</div>
                <div className="truncate text-xs text-muted-foreground">{b.address || "—"}</div>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button size="icon" variant="ghost" aria-label={t("Editar sucursal")} onClick={() => { setEditingId(b.id); setName(b.name); setAddress(b.address ?? ""); setUrl(b.location_url ?? ""); }}><Pencil className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" aria-label={t("Eliminar sucursal")} onClick={() => onDelete(b)}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <div><Label htmlFor="branch-name">{t("Nombre de la sucursal")}</Label><Input id="branch-name" maxLength={120} value={name} onChange={e => setName(e.target.value)} placeholder={t("Ej.: Recoleta")} /></div>
        <div><Label htmlFor="branch-address">{t("Dirección")}</Label><Input id="branch-address" maxLength={300} value={address} onChange={e => setAddress(e.target.value)} /></div>
        <div><Label htmlFor="branch-url">{t("Link de Google Maps (opcional)")}</Label><Input id="branch-url" type="url" maxLength={1000} value={url} onChange={e => setUrl(e.target.value)} /></div>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" onClick={onSave} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : editingId ? t("Guardar sucursal") : <><Plus className="mr-1 h-4 w-4" />{t("Agregar sucursal")}</>}</Button>
        {editingId && <Button variant="ghost" onClick={reset}>{t("Cancelar")}</Button>}
      </div>
    </div>
  );
}

function InPersonGroups({ vacancyId, stage, data }: { vacancyId: string; stage: StageId; data: any }) {
  const t = useT();
  const setup = data.setup as InterviewSetup;
  const branches = (data.branches ?? []) as Branch[];
  const pastSlots = (data.pastSlots ?? []) as any[];
  const isGroup = setup.format === "group";
  const isInPerson = setup.mode === "in_person";
  const branchName = (id: string | null) => branches.find(b => b.id === id)?.name ?? null;
  const [branchId, setBranchId] = useState("");
  const qc = useQueryClient();
  const add = useServerFn(addGroupSlot);
  const del = useServerFn(deleteGroupSlot);
  const setStatus = useServerFn(setSlotStatus);
  const save = useServerFn(saveVacancyScheduling);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [duration, setDuration] = useState(60);
  const [capacity, setCapacity] = useState(10);
  const [location, setLocation] = useState("");
  const [locationUrl, setLocationUrl] = useState("");
  const [instructions, setInstructions] = useState(data?.config?.instructions ?? "");
  const [saving, setSaving] = useState(false);
  const [openSlot, setOpenSlot] = useState<any | null>(null);
  const [editSlot, setEditSlot] = useState<any | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["vac-sched", vacancyId, stage] });

  async function saveInstructions() {
    setSaving(true);
    try {
      const invitees = Array.isArray(data?.config?.extra_invitees)
        ? data.config.extra_invitees.filter((value: unknown): value is string => typeof value === "string")
        : [];
      await save({ data: {
        vacancyId,
        stage,
        durationMinutes: data?.config?.duration_minutes ?? duration,
        instructions: instructions.trim() || null,
        enabled: data?.config?.enabled ?? true,
        interviewerEmail: data?.config?.interviewer_email ?? null,
        extraInvitees: invitees,
        rules: [],
      } });
      toast.success(t("Configuración guardada"));
      refresh();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function onAdd() {
    if (!date || !time || (isInPerson && !location.trim())) { toast.error(isInPerson ? t("Completá día, horario y ubicación.") : t("Completá día y horario.")); return; }
    if (setup.multiBranch && !branchId) { toast.error(t("Elegí la sucursal.")); return; }
    setSaving(true);
    try {
      await add({ data: {
        vacancyId, stage, startISO: new Date(`${date}T${time}:00`).toISOString(),
        durationMinutes: duration, capacity: isGroup ? capacity : 1,
        location: isInPerson ? location.trim() : null, locationUrl: isInPerson ? locationUrl.trim() || null : null,
        branchId: setup.multiBranch ? branchId : null,
      } });
      toast.success(isGroup ? t("Grupo creado") : t("Horario creado"));
      setTime("");
      refresh();
    } catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  }

  const slots = (data?.slots ?? []) as any[];
  return (
    <div className="space-y-6 p-1">
      <div className="rounded-xl border bg-card p-5 space-y-4">
        <div>
          <h3 className="font-semibold">{isGroup
            ? (isInPerson ? t("Grupos de entrevistas presenciales") : t("Grupos de entrevistas virtuales"))
            : t("Horarios de entrevistas presenciales individuales")}</h3>
          <p className="text-xs text-muted-foreground">{isGroup
            ? (isInPerson
              ? t("Definí día, horario, cupo y lugar. Al invitar, el postulante recibe un link y elige un grupo con lugar disponible.")
              : t("Definí día, horario y cupo. Todos los inscriptos de un grupo comparten la misma videollamada."))
            : t("Definí día, horario y lugar de cada entrevista. Cada horario lo puede reservar un solo postulante.")}</p>
        </div>
        <div>
          <Label>{t("Instrucciones para el postulante (opcional)")}</Label>
          <Textarea
            value={instructions}
            onChange={event => setInstructions(event.target.value)}
            rows={3}
            maxLength={2000}
            placeholder={t("Ej.: Presentate 10 minutos antes con DNI.")}
          />
          <p className="mt-1 text-xs text-muted-foreground">{t("Se mostrarán como IMPORTANTE en la invitación, el evento y la confirmación.")}</p>
        </div>
        <Button variant="outline" onClick={saveInstructions} disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : t("Guardar instrucciones")}
        </Button>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div><Label>{t("Día")}</Label><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
          <div><Label>{t("Horario")}</Label><Input type="time" value={time} onChange={e => setTime(e.target.value)} /></div>
          <div><Label>{t("Duración (minutos)")}</Label><Input type="number" min={15} max={480} value={duration} onChange={e => setDuration(Number(e.target.value))} /></div>
          {isGroup && <div><Label>{t("Cupo")}</Label><Input type="number" min={1} max={200} value={capacity} onChange={e => setCapacity(Number(e.target.value))} /></div>}
          {setup.multiBranch && (
            <div className="sm:col-span-2 lg:col-span-4">
              <Label htmlFor={`slot-branch-${stage}`}>{t("Sucursal")}</Label>
              <Select value={branchId} onValueChange={v => {
                setBranchId(v);
                const b = branches.find(x => x.id === v);
                if (b) { setLocation([b.name, b.address].filter(Boolean).join(" — ")); setLocationUrl(b.location_url ?? ""); }
              }}>
                <SelectTrigger id={`slot-branch-${stage}`}><SelectValue placeholder={branches.length ? t("Seleccioná la sucursal…") : t("Primero cargá las sucursales arriba")} /></SelectTrigger>
                <SelectContent>{branches.map(b => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {isInPerson && <>
            <div className="sm:col-span-2"><Label>{t("Ubicación")}</Label><Input placeholder={t("Ej.: Local Freddo, Av. Santa Fe 1234, CABA")} value={location} onChange={e => setLocation(e.target.value)} /></div>
            <div className="sm:col-span-2"><Label>{t("Link de Google Maps (opcional)")}</Label><Input type="url" placeholder="https://maps.app.goo.gl/..." value={locationUrl} onChange={e => setLocationUrl(e.target.value)} /></div>
          </>}
        </div>
        <Button onClick={onAdd} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Plus className="h-4 w-4 mr-1" />{isGroup ? t("Crear grupo") : t("Crear horario")}</>}</Button>
      </div>

      <div className="rounded-xl border bg-card p-5">
        <h3 className="font-semibold mb-3">{isGroup ? t("Próximos grupos ({n})", { n: slots.length }) : t("Próximos horarios ({n})", { n: slots.length })}</h3>
        {slots.length === 0 ? <p className="text-sm text-muted-foreground">{isGroup ? t("Todavía no hay grupos cargados.") : t("Todavía no hay horarios cargados.")}</p> : (
          <div className="divide-y rounded-lg border">
            {slots.map(s => {
              const full = s.booked_count >= s.capacity;
              const closed = s.status === "blocked";
              return (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                  <button type="button" className="min-w-0 text-left hover:opacity-80" onClick={() => setOpenSlot(s)}>
                    <div className="font-medium underline-offset-2 hover:underline">{new Intl.DateTimeFormat("es-AR", { dateStyle: "full", timeStyle: "short" }).format(new Date(s.start_at))}</div>
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      {isInPerson && <><MapPin className="h-3 w-3" />{s.location || "—"}</>}
                      {!isInPerson && t("Videollamada")}
                      {branchName(s.branch_id) && <span className="ml-1 rounded-full bg-accent px-2 py-0.5 text-[11px] text-accent-foreground">{branchName(s.branch_id)}</span>}
                      <span className="ml-2 text-primary">{t("Ver inscriptos")}</span>
                    </div>
                  </button>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-xs"><Users className="h-3 w-3" />{s.booked_count}/{s.capacity}</span>
                    <span className="text-xs text-muted-foreground">{full ? t("Completo") : closed ? t("Cerrado") : t("Abierto")}</span>
                    {!full && (
                      <Button size="sm" variant="outline" onClick={async () => { try { await setStatus({ data: { slotId: s.id, status: closed ? "open" : "blocked" } }); refresh(); } catch (e: any) { toast.error(e.message); } }}>
                        {closed ? t("Reabrir") : t("Cerrar")}
                      </Button>
                    )}
                    <Button size="icon" variant="ghost" aria-label={t("Editar grupo")} onClick={() => setEditSlot(s)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    {s.booked_count === 0 && (
                      <Button size="icon" variant="ghost" aria-label={t("Eliminar grupo")} onClick={async () => { try { await del({ data: { slotId: s.id } }); refresh(); } catch (e: any) { toast.error(e.message); } }}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="rounded-xl border bg-card p-5">
        <h3 className="font-semibold">{t("Historial de entrevistas realizadas ({n})", { n: pastSlots.length })}</h3>
        <p className="mb-3 text-xs text-muted-foreground">{t("Entrevistas que ya pasaron, con los postulantes que estaban inscriptos.")}</p>
        {pastSlots.length === 0 ? <p className="text-sm text-muted-foreground">{t("Todavía no hay entrevistas realizadas.")}</p> : (
          <div className="max-h-96 divide-y overflow-y-auto rounded-lg border">
            {pastSlots.map(s => (
              <button key={s.id} type="button" onClick={() => setOpenSlot(s)}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 text-left text-sm hover:bg-accent/40">
                <div className="min-w-0">
                  <div className="font-medium">{new Intl.DateTimeFormat("es-AR", { dateStyle: "full", timeStyle: "short" }).format(new Date(s.start_at))}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {[branchName(s.branch_id), s.location].filter(Boolean).join(" · ") || t("Videollamada")}
                    <span className="ml-2 text-primary">{t("Ver inscriptos")}</span>
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-xs"><Users className="h-3 w-3" />{s.booked_count}/{s.capacity}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <GroupAttendeesDialog slot={openSlot} onClose={() => setOpenSlot(null)} />
      <EditGroupDialog slot={editSlot} setup={setup} branches={branches} onClose={() => setEditSlot(null)} onSaved={refresh} />
    </div>
  );
}

function pad(n: number) { return String(n).padStart(2, "0"); }

function EditGroupDialog({ slot, setup, branches, onClose, onSaved }: { slot: any | null; setup: InterviewSetup; branches: Branch[]; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const isGroup = setup.format === "group";
  const isInPerson = setup.mode === "in_person";
  const [branchId, setBranchId] = useState("");
  const update = useServerFn(updateGroupSlot);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [duration, setDuration] = useState(60);
  const [capacity, setCapacity] = useState(10);
  const [location, setLocation] = useState("");
  const [locationUrl, setLocationUrl] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!slot) return;
    const d = new Date(slot.start_at);
    setDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
    setTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`);
    setDuration(Math.round((new Date(slot.end_at).getTime() - d.getTime()) / 60000));
    setCapacity(slot.capacity);
    setLocation(slot.location ?? "");
    setLocationUrl(slot.location_url ?? "");
    setBranchId(slot.branch_id ?? "");
  }, [slot]);
  const locked = (slot?.booked_count ?? 0) > 0;
  async function onSave() {
    if (isInPerson && !location.trim()) { toast.error(t("Completá la ubicación.")); return; }
    if (setup.multiBranch && !locked && !branchId) { toast.error(t("Elegí la sucursal.")); return; }
    setSaving(true);
    try {
      await update({ data: {
        slotId: slot.id,
        startISO: new Date(`${date}T${time}:00`).toISOString(),
        durationMinutes: duration,
        capacity: isGroup ? capacity : Math.max(1, slot.booked_count ?? 1),
        location: location.trim(), locationUrl: locationUrl.trim() || null,
        ...(setup.multiBranch && !locked ? { branchId } : {}),
      } });
      toast.success(isGroup ? t("Grupo actualizado") : t("Horario actualizado"));
      onSaved();
      onClose();
    } catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  }
  return (
    <Dialog open={!!slot} onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{isGroup ? t("Editar grupo") : t("Editar horario")}</DialogTitle>
          {locked && <DialogDescription>{t("Este grupo ya tiene inscriptos: el día y horario no se pueden cambiar. Los cambios aplican a nuevas reservas.")}</DialogDescription>}
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label>{t("Día")}</Label><Input type="date" disabled={locked} value={date} onChange={e => setDate(e.target.value)} /></div>
          <div><Label>{t("Horario")}</Label><Input type="time" disabled={locked} value={time} onChange={e => setTime(e.target.value)} /></div>
          <div><Label>{t("Duración (minutos)")}</Label><Input type="number" min={15} max={480} disabled={locked} value={duration} onChange={e => setDuration(Number(e.target.value))} /></div>
          {isGroup && <div><Label>{t("Cupo")}</Label><Input type="number" min={Math.max(1, slot?.booked_count ?? 1)} max={200} value={capacity} onChange={e => setCapacity(Number(e.target.value))} /></div>}
          {setup.multiBranch && (
            <div className="sm:col-span-2">
              <Label htmlFor="edit-slot-branch">{t("Sucursal")}</Label>
              <Select value={branchId} disabled={locked} onValueChange={setBranchId}>
                <SelectTrigger id="edit-slot-branch"><SelectValue placeholder={t("Seleccioná la sucursal…")} /></SelectTrigger>
                <SelectContent>{branches.map(b => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {isInPerson && <>
            <div className="sm:col-span-2"><Label>{t("Ubicación y aclaraciones")}</Label><Textarea rows={3} maxLength={500} value={location} onChange={e => setLocation(e.target.value)} /></div>
            <div className="sm:col-span-2"><Label>{t("Link de Google Maps (opcional)")}</Label><Input type="url" value={locationUrl} onChange={e => setLocationUrl(e.target.value)} /></div>
          </>}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{t("Cancelar")}</Button>
          <Button onClick={onSave} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : t("Guardar")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}


function GroupAttendeesDialog({ slot, onClose }: { slot: any | null; onClose: () => void }) {
  const t = useT();
  const { data, isLoading } = useQuery({
    queryKey: ["group-attendees", slot?.id],
    enabled: !!slot,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("interview_bookings")
        .select("id, status, applications(first_name, last_name, email, phone)")
        .eq("slot_id", slot.id)
        .not("status", "in", "(cancelled,canceled)");
      if (error) throw error;
      return data ?? [];
    },
  });
  return (
    <Dialog open={!!slot} onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Inscriptos al grupo")}</DialogTitle>
          {slot && <DialogDescription>
            {new Intl.DateTimeFormat("es-AR", { dateStyle: "full", timeStyle: "short" }).format(new Date(slot.start_at))}
            {slot.location ? ` — ${slot.location}` : ""} · {slot.booked_count}/{slot.capacity}
          </DialogDescription>}
        </DialogHeader>
        {isLoading ? <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin" /></div>
          : !data?.length ? <p className="text-sm text-muted-foreground">{t("Todavía no se inscribió nadie en este grupo.")}</p>
          : <div className="max-h-[60vh] divide-y overflow-y-auto rounded-lg border">
              {data.map((b: any, i: number) => (
                <div key={b.id} className="px-3 py-2 text-sm">
                  <div className="font-medium">{i + 1}. {b.applications?.first_name} {b.applications?.last_name}</div>
                  <div className="text-xs text-muted-foreground">{b.applications?.email}{b.applications?.phone ? ` · ${b.applications.phone}` : ""}</div>
                </div>
              ))}
            </div>}
      </DialogContent>
    </Dialog>
  );
}
