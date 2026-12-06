/* =====================================================================
   wedo. — app/api/aportes/estado/route.ts (GET ?c=contribucion_id)
   Estado de una contribución para el agradecimiento al volver del pago
   (?pago=ok&c=id). Corre con service role porque el invitado es anónimo.
   Solo expone lo necesario para el mensaje: estado, monto y el regalo.
   ===================================================================== */
import { NextResponse } from "next/server";
import { supabaseAdmin } from "../../../lib/supabaseServer";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const id = new URL(req.url).searchParams.get("c") || "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Solicitud inválida." }, { status: 400 });
    const admin = supabaseAdmin();
    const { data: c } = await admin.from("contribuciones")
      .select("estado,monto,fondo_id,nombre_invitado").eq("id", id).single();
    if (!c) return NextResponse.json({ error: "No encontrada." }, { status: 404 });
    const { data: f } = await admin.from("fondos").select("nombre").eq("id", c.fondo_id).single();
    return NextResponse.json({
      estado: c.estado,
      monto: Number(c.monto) || 0,
      fondo_id: c.fondo_id,
      fondo_nombre: f?.nombre || null,
      nombre: c.nombre_invitado || null,
    });
  } catch (e: any) {
    console.error("aportes/estado:", e?.message || e);
    return NextResponse.json({ error: "No pudimos consultar el aporte." }, { status: 500 });
  }
}
