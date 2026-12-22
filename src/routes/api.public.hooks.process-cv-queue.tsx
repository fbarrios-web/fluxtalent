import { createFileRoute } from "@tanstack/react-router";

/**
 * Background worker that drains the AI analysis queue.
 * Called periodically by pg_cron (every minute). Also safe to call manually.
 *
 * Strategy:
 *  - `claim_pending_ai_analyses(limit, stale_seconds)` atomically picks up to N
 *    applications, flips them to 'running' and bumps `ai_attempts`. Stale 'running'
 *    rows (older than `stale_seconds`) are re-claimed so a crashed worker can't
 *    leave a CV stuck "Analizando" forever.
 *  - Each claimed application is analyzed inside its own try/catch so one bad
 *    CV cannot stop the batch. Failures bump `ai_last_error` and schedule a
 *    backoff; after 5 attempts the row stays at `ai_status='error'` (terminal).
 *  - Concurrency is bounded so a single invocation respects the worker time
 *    budget. pg_cron fires every minute, so any backlog drains progressively.
 *
 * Auth: private `x-cron-secret` header checked against private.internal_secrets.
 */

const BATCH_SIZE = 10;
const CONCURRENCY = 4;
const STALE_SECONDS = 180; // a row stuck in 'running' longer than this is re-claimed
const MAX_ATTEMPTS = 5;
const MAX_LIMIT = 15;

export const Route = createFileRoute("/api/public/hooks/process-cv-queue")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const provided = request.headers.get("x-cron-secret");
        if (!provided || provided.length < 32) return new Response("Forbidden", { status: 403 });
        {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data: ok } = await (supabaseAdmin as any).rpc("verify_cv_queue_secret", { _secret: provided });
          if (ok !== true) return new Response("Forbidden", { status: 403 });
        }

        let limit = BATCH_SIZE;
        try {
          const body = (await request.json().catch(() => ({}))) as { limit?: number };
          if (typeof body.limit === "number" && body.limit > 0) {
            limit = Math.min(body.limit, MAX_LIMIT);
          }
        } catch { /* empty body is fine */ }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { runAnalysisAdmin } = await import("@/lib/analyze.server");
        const { isInsufficientCreditsError } = await import("@/lib/ai-gateway.server");

        const { data: claimed, error: claimErr } = await supabaseAdmin.rpc(
          "claim_pending_ai_analyses",
          { _limit: limit, _stale_seconds: STALE_SECONDS },
        );
        if (claimErr) {
          console.error("[process-cv-queue] claim error", claimErr);
          return Response.json({ ok: false, error: claimErr.message }, { status: 500 });
        }

        // Mails de "No avanza" diferidos (Freddo): 72 hs, lunes a viernes 10-17.
        let rejectionsSent = 0;
        try {
          const { sendDueRejectionEmails } = await import("@/lib/stage-email.server");
          rejectionsSent = await sendDueRejectionEmails(supabaseAdmin);
        } catch (e) { console.error("[process-cv-queue] due rejections", e); }

        // Renovaciones de Mercado Pago: no dependemos solo del aviso del proveedor.
        try {
          const { isMercadoPagoConfigured } = await import("@/lib/mercadopago.server");
          if (isMercadoPagoConfigured()) {
            const { reconcileDueMercadoPagoRenewals } = await import("@/lib/billing-renew.server");
            await reconcileDueMercadoPagoRenewals(supabaseAdmin);
          }
        } catch (e) { console.error("[process-cv-queue] mp renewals", e); }

        const ids: string[] = (claimed ?? []).map((r: any) => r.application_id as string);
        if (ids.length === 0) {
          return Response.json({ ok: true, processed: 0, failed: 0, ids: [], rejectionsSent });
        }

        let processed = 0;
        let failed = 0;
        let paused = false;

        // Sin créditos: el análisis vuelve a 'pending' sin gastar intentos y el
        // resto del lote se reencola; el worker retoma solo al recargar créditos.
        async function pauseForCredits(appId: string) {
          await supabaseAdmin
            .from("applications")
            .update({
              ai_status: "pending",
              ai_attempts: 0,
              ai_last_error: "Análisis pausado: sin créditos de IA. Se reanudará automáticamente.",
              ai_next_attempt_at: new Date(Date.now() + 5 * 60_000).toISOString(),
            })
            .eq("id", appId);
        }

        // Bounded-concurrency runner.
        const queue = [...ids];
        async function worker() {
          while (queue.length) {
            const appId = queue.shift();
            if (!appId) return;
            if (paused) {
              await pauseForCredits(appId);
              continue;
            }
            try {
              await runAnalysisAdmin(supabaseAdmin, appId);
              processed++;
            } catch (e: any) {
              if (isInsufficientCreditsError(e)) {
                paused = true;
                await pauseForCredits(appId);
                console.warn("[process-cv-queue] paused: AI credits exhausted");
                continue;
              }
              failed++;
              const msg = (e?.message ?? String(e)).slice(0, 500);
              console.error("[process-cv-queue] analysis failed", appId, msg);
              // Decide next state: terminal 'error' after MAX_ATTEMPTS, else
              // back to 'pending' with exponential backoff (1m, 2m, 4m, ...).
              const { data: row } = await supabaseAdmin
                .from("applications")
                .select("ai_attempts")
                .eq("id", appId)
                .maybeSingle();
              const attempts = Number(row?.ai_attempts ?? 0);
              if (attempts >= MAX_ATTEMPTS) {
                await supabaseAdmin
                  .from("applications")
                  .update({ ai_status: "error", ai_last_error: msg })
                  .eq("id", appId);
              } else {
                const backoffMs = Math.min(60_000 * 2 ** (attempts - 1), 15 * 60_000);
                await supabaseAdmin
                  .from("applications")
                  .update({
                    ai_status: "pending",
                    ai_last_error: msg,
                    ai_next_attempt_at: new Date(Date.now() + backoffMs).toISOString(),
                  })
                  .eq("id", appId);
              }
            }
          }
        }
        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker));

        return Response.json({ ok: true, claimed: ids.length, processed, failed, paused, ids });
      },
      GET: async () => new Response("ok"),
    },
  },
});
