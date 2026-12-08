import { Resend } from "resend";
import { getPgDb } from "./db-pg";
import { emailLog } from "../drizzle-pg/schema";
import { eq } from "drizzle-orm";
import { logger } from "./_core/logger";

let _resend: Resend | null = null;

function getResend(): Resend | null {
  if (!process.env.RESEND_API_KEY) return null;
  if (!_resend) _resend = new Resend(process.env.RESEND_API_KEY);
  return _resend;
}

const FROM = process.env.EMAIL_FROM ?? "alertas@pharmabi.com.br";

export interface SendEmailOptions {
  to: string;
  subject: string;
  html: string;
  /** Chave de dedup — se já foi enviado com essa chave, pula. */
  dedupeKey: string;
}

/**
 * Envia email via Resend com dedup baseado em dedupeKey.
 * Retorna true se enviou, false se pulou por dedup ou erro de config.
 */
export async function sendEmail(opts: SendEmailOptions): Promise<boolean> {
  const resend = getResend();
  if (!resend) {
    logger.warn("RESEND_API_KEY não configurada — email não enviado");
    return false;
  }

  const db = getPgDb();

  // Verificar dedup
  const existing = await db
    .select({ id: emailLog.id })
    .from(emailLog)
    .where(eq(emailLog.dedupeKey, opts.dedupeKey))
    .limit(1);

  if (existing.length > 0) {
    logger.debug({ dedupeKey: opts.dedupeKey }, "Email já enviado — pulando");
    return false;
  }

  try {
    const { error } = await resend.emails.send({
      from: FROM,
      to: opts.to,
      subject: opts.subject,
      html: opts.html,
    });

    if (error) {
      logger.error({ error, to: opts.to, subject: opts.subject }, "Erro ao enviar email via Resend");
      return false;
    }

    await db.insert(emailLog).values({
      dedupeKey: opts.dedupeKey,
      recipientEmail: opts.to,
      subject: opts.subject,
    });

    logger.info({ to: opts.to, subject: opts.subject }, "Email enviado");
    return true;
  } catch (err) {
    logger.error({ err, to: opts.to }, "Exceção ao enviar email");
    return false;
  }
}

/** Formata YYYYMM como "jan/2026" */
function formatYM(ym: string): string {
  const ms = ["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"];
  const m = parseInt(ym.slice(4, 6), 10);
  return `${ms[m - 1] ?? ym.slice(4, 6)}/${ym.slice(0, 4)}`;
}

export interface AlertDigestItem {
  type: string;
  severity: string;
  activeIngredient?: string;
  cityName?: string;
  state?: string;
  ratio?: number;
  units?: number;
  yearMonth?: string;
}

/** Gera HTML do digest de alertas para email. */
export function buildAlertDigestHtml(items: AlertDigestItem[], appUrl: string): string {
  const typeLabel: Record<string, string> = {
    demand_spike: "⬆ Alta de demanda",
    demand_drop: "⬇ Queda de demanda",
    stockout_predicted: "⚠ Risco de ruptura",
    competitor_gain: "🏃 Concorrente em alta",
    price_change: "💰 Mudança de preço",
  };
  const severityLabel: Record<string, string> = {
    critical: "🔴 Crítico",
    high: "🟠 Alto",
    medium: "🟡 Médio",
    low: "🔵 Baixo",
  };

  const rows = items
    .slice(0, 20)
    .map((a) => `
      <tr>
        <td style="padding:6px 10px;border-bottom:1px solid #f0f0f0">${typeLabel[a.type] ?? a.type}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #f0f0f0">${severityLabel[a.severity] ?? a.severity}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #f0f0f0">${a.activeIngredient ?? "—"}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #f0f0f0">${a.cityName ? `${a.cityName}/${a.state ?? ""}` : (a.state ?? "—")}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #f0f0f0;text-align:right">${a.ratio == null ? "—" : a.type === "demand_drop" ? `${Math.round((1 - a.ratio) * 100)}% abaixo da média` : a.type === "demand_spike" ? `${a.ratio.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}× a média` : "—"}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #f0f0f0;text-align:right">${a.units != null ? a.units.toLocaleString("pt-BR") : "—"}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #f0f0f0">${a.yearMonth ? formatYM(a.yearMonth) : "—"}</td>
      </tr>
    `)
    .join("");

  const remaining = items.length > 20 ? `<p style="color:#888;font-size:13px">+${items.length - 20} alertas adicionais…</p>` : "";

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"></head>
<body style="font-family:Arial,sans-serif;color:#1a1a1a;max-width:700px;margin:0 auto;padding:20px">
  <h2 style="color:#dc2626;border-bottom:2px solid #dc2626;padding-bottom:8px">
    🔔 Pharma BI — Digest de Alertas
  </h2>
  <p style="color:#555;font-size:14px">
    Você tem <strong>${items.length} alerta(s) não reconhecido(s)</strong> aguardando revisão.
  </p>
  <table style="width:100%;border-collapse:collapse;font-size:13px">
    <thead>
      <tr style="background:#f5f5f5">
        <th style="padding:8px 10px;text-align:left">Tipo</th>
        <th style="padding:8px 10px;text-align:left">Severidade</th>
        <th style="padding:8px 10px;text-align:left">Princípio Ativo</th>
        <th style="padding:8px 10px;text-align:left">Localidade</th>
        <th style="padding:8px 10px;text-align:right">Ratio</th>
        <th style="padding:8px 10px;text-align:right">Unidades</th>
        <th style="padding:8px 10px;text-align:left">Período</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  ${remaining}
  <div style="margin-top:24px">
    <a href="${appUrl}/alerts"
       style="background:#dc2626;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:14px">
      Ver todos os alertas →
    </a>
  </div>
  <p style="color:#aaa;font-size:11px;margin-top:24px">
    Pharma BI AI · Este email foi enviado automaticamente.
    Para cancelar, acesse as configurações da sua conta.
  </p>
</body></html>`;
}
