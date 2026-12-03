import type { EnvioWhatsApp } from '../admin.models';

/** Cuántos días atrás se buscan WhatsApp que no salieron. */
export const DIAS_PENDIENTES = 14;

/**
 * WhatsApp de un reporte que no salieron y que todavía nadie reenvió. El
 * reporte quedó guardado (la app nunca lo borra por el WhatsApp): falta que el
 * administrador lo reenvíe desde Reportes.
 *
 * Cuenta solo los envíos al hermano o del panel que fallaron, con los ids de
 * sus reportes (los anteriores a guardarlos no se pueden reenviar desde aquí).
 * Deja de contar cuando otro envío de alguno de esos reportes salió después
 * (un «Reenviar» o el hermano que lo mandó de nuevo). Las copias no cuentan:
 * si falla la copia, al hermano sí le llegó.
 */
export function whatsappSinSalir(envios: readonly EnvioWhatsApp[], ahora = new Date()): EnvioWhatsApp[] {
  const desde = ahora.getTime() - DIAS_PENDIENTES * 86_400_000;
  const momento = (e: EnvioWhatsApp) => (e.fecha ? new Date(e.fecha).getTime() : 0);
  const salieron = envios.filter(e => e.tipo !== 'copia' && salio(e));
  return envios
    .filter(e => (e.tipo === 'hermano' || e.tipo === 'panel') && fallo(e) && (e.reportes?.length ?? 0) > 0 && momento(e) >= desde)
    .filter(e => !salieron.some(s => momento(s) >= momento(e) && s.reportes?.some(id => e.reportes!.includes(id))))
    .sort((a, b) => momento(b) - momento(a));
}

export function fallo(e: EnvioWhatsApp): boolean {
  return e.estado === 'FAILED' || (!e.exito && e.estado !== 'IN_PROGRESS' && e.estado !== 'SUCCEEDED');
}

export function salio(e: EnvioWhatsApp): boolean {
  return e.estado === 'SUCCEEDED' || (e.exito && e.estado !== 'IN_PROGRESS');
}

/** «Juan Pérez» / «Copia» … para la columna «Tipo» del registro de envíos. */
export function nombreTipo(tipo: EnvioWhatsApp['tipo']): string {
  switch (tipo) {
    case 'hermano':
      return 'Al hermano';
    case 'panel':
      return 'Registrado en el panel';
    case 'copia':
      return 'Copia';
    case 'reenvio':
      return 'Reenvío';
    default:
      return '—';
  }
}
