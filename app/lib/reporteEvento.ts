/* =====================================================================
   wedo. — app/lib/reporteEvento.ts  (solo server)
   Reporte post-evento para el anfitrión: invitaciones, RSVP, personas
   confirmadas, regalos y mensajes. Lo usa el cron diario
   (app/api/cron/reporte-eventos), que lo manda 2 días después del evento.
   Las líneas se escriben una vez con **negritas** y de ahí salen la
   versión HTML (escapada) y la de texto plano. Sin guiones largos.
   ===================================================================== */
import type { SupabaseClient } from "@supabase/supabase-js";
import { personasRsvp } from "./rsvpConteo";

export interface ReporteEvento {
  asunto: string;
  html: string;
  text: string;
  vacio: boolean; // sin invitados ni regalos: no vale la pena enviarlo
}

const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const aHtml = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
const aTexto = (s: string) => s.replace(/\*\*/g, "");

const fmtQ = (n: number) =>
  "Q " + (n || 0).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

/** "Anita Silva, Pao y Pili" */
const lista = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`);

function fraseEvento(tipo: string | null, n1: string, plural: boolean): { frase: string; personal: boolean } {
  const pos = plural ? "su" : "tu";
  switch (tipo) {
    case "boda": return { frase: `${pos} boda`, personal: true };
    case "quince": return { frase: `${pos} fiesta de XV años`, personal: true };
    case "cumple_adulto": return { frase: `${pos} cumpleaños`, personal: true };
    case "despedida": return { frase: `${pos} despedida`, personal: true };
    case "baby_shower": return { frase: `${pos} baby shower`, personal: true };
    case "cumple_nino": return { frase: `la fiesta de ${n1}`, personal: false };
    case "bautizo": return { frase: `el bautizo de ${n1}`, personal: false };
    default: return { frase: `${pos} evento`, personal: true };
  }
}

const P = "font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6";
const TD = "padding:6px 0;border-bottom:1px solid #F0E6D6";

export async function armarReporte(admin: SupabaseClient, pareja: any): Promise<ReporteEvento> {
  const n1 = (pareja.nombre1 || "").trim();
  const n2 = (pareja.nombre2 || "").trim();
  const plural = !!n2;
  const pl = (dos: string, uno: string) => (plural ? dos : uno);
  const nombres = n2 ? `${n1} y ${n2}` : n1;
  const { frase, personal } = fraseEvento(pareja.tipo_evento, n1, plural);

  const [{ data: invitados }, { data: rsvpRows }, { data: fondos }] = await Promise.all([
    admin.from("invitados").select("id,nombre,asientos,miembros").eq("pareja_id", pareja.id),
    admin.from("rsvp").select("invitado_id,asistencia,acompanantes,asistentes,mensaje,created_at").eq("pareja_id", pareja.id).order("created_at", { ascending: false }),
    admin.from("fondos").select("id,nombre,meta,orden").eq("pareja_id", pareja.id).order("orden"),
  ]);
  const invs = invitados || [];
  const fondosList = fondos || [];
  const { data: contribs } = fondosList.length
    ? await admin.from("contribuciones").select("fondo_id,nombre_invitado,monto,mensaje,created_at")
        .in("fondo_id", fondosList.map((f: any) => f.id)).eq("estado", "pagado").order("created_at", { ascending: true })
    : { data: [] as any[] };
  const aportes = contribs || [];

  // la respuesta vigente de cada invitación es la más reciente
  const rsvpDe = new Map<string, any>();
  for (const r of rsvpRows || []) if (r.invitado_id && !rsvpDe.has(r.invitado_id)) rsvpDe.set(r.invitado_id, r);

  const totalInv = invs.length;
  const lugares = invs.reduce((s: number, i: any) => s + (i.asientos || 1), 0);
  const si = invs.filter((i: any) => rsvpDe.get(i.id)?.asistencia === "si");
  const no = invs.filter((i: any) => rsvpDe.get(i.id) && rsvpDe.get(i.id).asistencia !== "si");
  const sinResp = invs.filter((i: any) => !rsvpDe.get(i.id)).map((i: any) => i.nombre).sort((a: string, b: string) => a.localeCompare(b, "es"));
  const personas = si.reduce((s: number, i: any) => s + personasRsvp(rsvpDe.get(i.id), i), 0);
  const msjRsvp = [...rsvpDe.values()].filter((r) => (r.mensaje || "").trim()).length;

  const totalRegalos = aportes.reduce((s: number, c: any) => s + Number(c.monto || 0), 0);
  const fondoNombre = (id: string) => fondosList.find((f: any) => f.id === id)?.nombre || "";
  const porFondo = fondosList
    .map((f: any) => {
      const de = aportes.filter((c: any) => c.fondo_id === f.id);
      return { nombre: f.nombre, meta: Number(f.meta || 0), n: de.length, total: de.reduce((s: number, c: any) => s + Number(c.monto || 0), 0) };
    })
    .filter((f: any) => f.n > 0)
    .sort((a: any, b: any) => b.total - a.total);
  const msjRegalo = aportes.filter((c: any) => (c.mensaje || "").trim()).length;

  const fecha = pareja.fecha
    ? new Date(`${pareja.fecha}T12:00:00Z`).toLocaleDateString("es-GT", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).replace(",", "")
    : "";
  const donde = (pareja.lugar || "").trim();
  const asunto = `🎉 Reporte de ${frase}${personal && nombres ? `, ${nombres}` : ""}`;
  const saludo = personal && nombres ? `¡Hola ${nombres}! 🎉` : "¡Hola! 🎉";
  const intro = `${pl("Les", "Te")} compartimos el resumen de ${frase}${fecha ? ` del ${fecha}` : ""}${donde ? ` en ${donde}` : ""}.`;

  const T: string[] = [saludo, "", intro];
  const H: string[] = [
    `<h1 style="font-size:26px;font-weight:normal;margin:18px 0 6px">${esc(saludo)}</h1>`,
    `<p style="${P};margin:0 0 22px;color:#4A3B33">${esc(intro)}</p>`,
  ];
  const titulo = (t: string) => {
    T.push("", t.toUpperCase());
    H.push(`<h2 style="font-size:19px;font-weight:normal;margin:0 0 8px;color:#E84B8A">${esc(t)}</h2>`);
  };
  const parrafo = (s: string, extra = "") => {
    T.push(aTexto(s));
    H.push(`<p style="${P};margin:0 0 22px${extra}">${aHtml(s)}</p>`);
  };
  const vinetas = (items: string[], size = 15) => {
    T.push(...items.map((x) => `• ${aTexto(x)}`));
    H.push(`<ul style="font-family:Arial,Helvetica,sans-serif;font-size:${size}px;line-height:1.7;margin:0 0 22px;padding-left:20px">${items.map((x) => `<li>${aHtml(x)}</li>`).join("")}</ul>`);
  };

  if (totalInv > 0) {
    titulo("💌 Invitaciones");
    const items = [
      `${pl("Enviaron", "Enviaste")} **${totalInv} ${totalInv === 1 ? "invitación" : "invitaciones"}** (${lugares} lugares en total)`,
      `Respondieron **${si.length + no.length} de ${totalInv}** 🙌`,
      `**${si.length} dijeron que sí**` +
        (no.length ? ` y ${no.length} no ${no.length === 1 ? "pudo" : "pudieron"} ir${no.length <= 8 ? ` (${lista(no.map((i: any) => i.nombre))})` : ""}` : ""),
    ];
    if (sinResp.length) items.push(sinResp.length <= 10 ? `Sin respuesta: ${lista(sinResp)}` : `${sinResp.length} invitaciones quedaron sin respuesta`);
    vinetas(items);

    titulo(`👥 Personas confirmadas: ${personas}`);
    parrafo(`Entre las ${si.length} invitaciones que dijeron que sí, confirmaron **${personas} ${personas === 1 ? "persona" : "personas"}**.`);
  }

  if (aportes.length > 0) {
    titulo(`🎁 Regalos: ${aportes.length} ${aportes.length === 1 ? "regalo" : "regalos"} por ${fmtQ(totalRegalos)}`);
    const nombre = (c: any) => (c.nombre_invitado || "").trim() || "Anónimo";
    T.push(...aportes.map((c: any) => `• ${nombre(c)} · ${fondoNombre(c.fondo_id)} · ${fmtQ(Number(c.monto))}`));
    H.push(
      `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;margin:0 0 16px;border-collapse:collapse">` +
      aportes.map((c: any) =>
        `<tr><td style="${TD}">${esc(nombre(c))}</td><td style="${TD};padding-left:8px;padding-right:8px;color:#6B5A50">${esc(fondoNombre(c.fondo_id))}</td><td style="${TD};text-align:right;white-space:nowrap">${fmtQ(Number(c.monto))}</td></tr>`
      ).join("") +
      `<tr><td colspan="2" style="padding:8px 0;font-weight:bold">Total</td><td style="padding:8px 0;text-align:right;font-weight:bold;white-space:nowrap">${fmtQ(totalRegalos)}</td></tr></table>`
    );

    if (porFondo.length > 1) {
      T.push("", "Por regalo");
      H.push(`<p style="${P};font-size:14px;font-weight:bold;margin:0 0 6px">Por regalo</p>`);
      vinetas(porFondo.map((f: any) =>
        `${f.nombre}: ${fmtQ(f.total)}${f.meta > 0 && f.total < f.meta ? ` de ${fmtQ(f.meta)}` : ""}${f.n > 1 ? ` (${f.n} regalos)` : ""}`), 14);
    }
    T.push("");
    parrafo(`Los ${fmtQ(totalRegalos)} ${pl("les", "te")} llegan completos: la comisión la pagaron ${pl("sus", "tus")} invitados al regalar. 🤍`,
      ";background:#FDF1F6;border-radius:10px;padding:12px 14px");
  }

  if (msjRsvp + msjRegalo > 0) {
    titulo("💬 Mensajes");
    const partes = [
      msjRsvp ? `${msjRsvp} ${msjRsvp === 1 ? "invitado" : "invitados"} ${pl("les", "te")} ${msjRsvp === 1 ? "dejó" : "dejaron"} un mensaje al confirmar` : "",
      msjRegalo ? `${msjRegalo} ${pl("les", "te")} ${msjRegalo === 1 ? "escribió" : "escribieron"} con su regalo` : "",
    ].filter(Boolean);
    const s = lista(partes);
    parrafo(`${s.charAt(0).toUpperCase()}${s.slice(1)}. ${pl("Pueden", "Puedes")} leerlos todos en ${pl("su", "tu")} panel de wedo. 🥹`);
  }

  const panel = "https://wedo.gifts/dashboard";
  T.push("", `Ver el detalle completo: ${panel}`, "", "Con cariño,", "El equipo de wedo.");
  H.push(
    `<p style="${P};margin:0 0 26px"><a href="${panel}" style="color:#E84B8A">Ver el detalle completo en ${pl("su", "tu")} panel</a></p>`,
    `<p style="${P};margin:0">Con cariño,<br>El equipo de <i>wedo<span style="color:#E84B8A">.</span></i></p>`,
  );

  const html =
    `<div style="margin:0;padding:24px 12px;background:#F7F0E5;font-family:Georgia,'Times New Roman',serif;color:#231712">` +
    `<div style="max-width:560px;margin:0 auto;background:#FFFDF8;border:1px solid #EADFCC;border-radius:14px;padding:32px 28px">` +
    `<div style="font-size:26px;font-style:italic;margin-bottom:4px">wedo<span style="color:#E84B8A">.</span></div>` +
    H.join("\n") + `</div></div>`;

  return { asunto, html, text: T.join("\n"), vacio: totalInv === 0 && aportes.length === 0 };
}
