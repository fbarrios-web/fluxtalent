const GATEWAY_URL = "https://connector-gateway.lovable.dev/mercadopago";
const DIRECT_URL = "https://api.mercadopago.com";
const ALLOWED_PUBLIC_ORIGINS = new Set([
  "https://fluxtalent.com.ar",
  "https://www.fluxtalent.com.ar",
  "https://fluxtalent.lovable.app",
]);

export class MercadoPagoApiError extends Error {
  status: number;
  body: string;
  constructor(path: string, status: number, body: string) {
    super(`Mercado Pago ${path} failed [${status}]: ${body}`);
    this.name = "MercadoPagoApiError";
    this.status = status;
    this.body = body;
  }
}

export function isNumericId(value: string | null | undefined): boolean {
  return typeof value === "string" && /^\d+$/.test(value);
}

export function isAlphanumericId(value: string | null | undefined): boolean {
  return typeof value === "string" && /^[a-zA-Z0-9_-]+$/.test(value);
}

export function resolvePublicOrigin(candidate?: string | null): string {
  const raw = String(candidate ?? "").trim().replace(/\/+$/, "");
  if (raw && ALLOWED_PUBLIC_ORIGINS.has(raw)) return raw;
  const envOrigin = String(process.env["PUBLIC_APP_URL"] ?? "").trim().replace(/\/+$/, "");
  if (envOrigin && ALLOWED_PUBLIC_ORIGINS.has(envOrigin)) return envOrigin;
  return "https://fluxtalent.com.ar";
}

export function isMercadoPagoConfigured(): boolean {
  const hasGateway = Boolean(process.env["LOVABLE_API_KEY"] && process.env["MERCADOPAGO_CONNECTION_KEY"]);
  const hasDirect = Boolean(process.env["MERCADOPAGO_ACCESS_TOKEN"]);
  return hasGateway || hasDirect;
}

export async function mercadopagoRequest<T = any>(
  path: string,
  init: { method?: "GET" | "POST" | "PUT"; body?: unknown; idempotencyKey?: string } = {},
): Promise<T> {
  const cleanPath = path.replace(/^\/+/, "");
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const connectionKey = process.env["MERCADOPAGO_CONNECTION_KEY"];
  const directToken = process.env["MERCADOPAGO_ACCESS_TOKEN"];

  const useGateway = Boolean(lovableKey && connectionKey);
  if (!useGateway && !directToken) {
    throw new Error("Mercado Pago no está configurado.");
  }

  const url = useGateway ? `${GATEWAY_URL}/${cleanPath}` : `${DIRECT_URL}/${cleanPath}`;
  const headers: Record<string, string> = useGateway
    ? {
        Authorization: `Bearer ${lovableKey}`,
        "X-Connection-Api-Key": connectionKey!,
        "Content-Type": "application/json",
      }
    : {
        Authorization: `Bearer ${directToken}`,
        "Content-Type": "application/json",
      };
  if (init.idempotencyKey) headers["X-Idempotency-Key"] = init.idempotencyKey;

  const res = await fetch(url, {
    method: init.method ?? "GET",
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  if (!res.ok) {
    const errorBody = await res.text().catch(() => "");
    console.error(`[mercadopago] ${init.method ?? "GET"} /${cleanPath} failed [${res.status}]: ${errorBody}`);
    throw new MercadoPagoApiError(`/${cleanPath}`, res.status, errorBody);
  }
  return (await res.json()) as T;
}