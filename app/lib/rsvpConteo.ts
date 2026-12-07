/* =====================================================================
   wedo. — app/lib/rsvpConteo.ts
   Personas que representa una respuesta de RSVP. Fuente única para el
   dashboard y el editor.
   ===================================================================== */

/** Personas confirmadas por una fila de `rsvp`.
 *  - asistentes con nombres → cuántos son.
 *  - asistentes vacío ([]) con "sí" → respuesta grupal guardada sin
 *    integrantes marcados (bug corregido en el API); se toma el grupo
 *    completo de la invitación.
 *  - asistentes null → formato anterior: acompañantes + 1. */
export function personasRsvp(r: any, inv?: any): number {
  if (!r || r.asistencia !== "si") return 0;
  if (Array.isArray(r.asistentes)) {
    if (r.asistentes.length) return r.asistentes.length;
    const grupo = Array.isArray(inv?.miembros) && inv.miembros.length ? inv.miembros.length : inv?.asientos || 0;
    if (grupo > 0) return grupo;
  }
  return (r.acompanantes || 0) + 1;
}
