/* =====================================================================
   wedo. — app/api/cron/reporte-eventos/route.ts (GET)
   Cron diario (vercel.json): 2 días después de cada evento le manda al
   anfitrión el reporte (RSVP, personas, regalos, mensajes) por correo,
   con copia a REPORTE_CC. Revisa una ventana de 2 a 4 días atrás para
   recuperar ejecuciones perdidas; parejas.reporte_enviado_at evita
   reenvíos. Eventos sin invitados ni regalos se omiten.

   Auth: Vercel Cron manda `Authorization: Bearer $CRON_SECRET`.
   Prueba manual: ?slug=<slug>&dry=1 devuelve el HTML sin enviar.
   Env: CRON_SECRET, RESEND_API_KEY, REPORTE_FROM (opcional),
        REPORTE_CC (opcional, separado por comas).
   ===================================================================== */
import { NextResponse } from "next/server";
import { supabaseAdmin } from "../../../lib/supabaseServer";
import { armarReporte } from "../../../lib/reporteEvento";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CAMPOS = "id,slug,nombre1,nombre2,fecha,lugar,tipo_evento,user_id,reporte_enviado_at";

/** Fecha (YYYY-MM-DD) en Guatemala, desplazada `dias` hacia atrás. */
function fechaGT(dias: number): string {
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
  const d = new Date(`${hoy}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - dias);
  return d.toISOString().slice(0, 10);
}

async function enviar(para: string, asunto: string, html: string, text: string, idem: string) {
  const cc = (process.env.REPORTE_CC || "").split(",").map((s) => s.trim()).filter(Boolean);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idem,
    },
    body: JSON.stringify({
      from: process.env.REPORTE_FROM || "wedo. <hola@wedo.gifts>",
      to: [para],
      ...(cc.length ? { cc } : {}),
      subject: asunto,
      html,
      text,
      tags: [{ name: "tipo", value: "reporte_evento" }],
    }),
  });
  if (!res.ok) throw new Error(`resend ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const admin = supabaseAdmin();
  const url = new URL(req.url);

  // vista previa de un evento puntual, sin enviar ni marcar
  const slug = url.searchParams.get("slug");
  if (slug && url.searchParams.get("dry") === "1") {
    const { data: p } = await admin.from("parejas").select(CAMPOS).eq("slug", slug).maybeSingle();
    if (!p) return NextResponse.json({ error: "No existe" }, { status: 404 });
    const r = await armarReporte(admin, p);
    return new Response(`<!-- ${r.asunto} -->\n${r.html}`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }

  if (!process.env.RESEND_API_KEY) {
    return NextResponse.json({ error: "RESEND_API_KEY no está configurada" }, { status: 500 });
  }

  const { data: eventos, error } = await admin.from("parejas").select(CAMPOS)
    .gte("fecha", fechaGT(4)).lte("fecha", fechaGT(2)).is("reporte_enviado_at", null);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const resultado: { slug: string; estado: string }[] = [];
  for (const p of eventos || []) {
    try {
      const r = await armarReporte(admin, p);
      if (r.vacio) { resultado.push({ slug: p.slug, estado: "omitido (sin invitados ni regalos)" }); continue; }
      const { data: u } = await admin.auth.admin.getUserById(p.user_id);
      const correo = u?.user?.email;
      if (!correo) { resultado.push({ slug: p.slug, estado: "omitido (sin correo)" }); continue; }
      await enviar(correo, r.asunto, r.html, r.text, `reporte-${p.id}`);
      await admin.from("parejas").update({ reporte_enviado_at: new Date().toISOString() }).eq("id", p.id);
      resultado.push({ slug: p.slug, estado: "enviado" });
    } catch (e: any) {
      console.error("reporte-eventos:", p.slug, e?.message);
      resultado.push({ slug: p.slug, estado: "error" });
    }
  }
  return NextResponse.json({ ok: true, revisados: (eventos || []).length, resultado });
}
