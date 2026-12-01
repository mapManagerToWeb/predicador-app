import type { ReporteAdmin } from '../admin.models';
import { completado, deduplicar, diaLocal, esSalida, fechaDeTrabajo } from './analytics';

/**
 * S-13 (Registro de asignación de territorio) a partir de los reportes.
 *
 * En la app no se "asigna" un territorio: los encargados reportan salidas.
 * Una asignación es una vuelta del territorio (una columna del papel): empieza
 * con el primer reporte después de que se completó (o de un reinicio) y termina
 * con el reporte que lo completa. Si otro hermano lo continúa, se suma a la
 * misma asignación («Juan Pérez / Pedro Díaz»): así lo pidió el encargado de
 * territorios, para no gastar una columna por cada hermano. Una corrección del
 * administrador que lo deja completo también la cierra; un reinicio de ciclo
 * la cierra sin completarla.
 */

export interface AsignacionS13 {
  territorio: number;
  /** Quienes trabajaron la vuelta, en orden (un nombre se repite solo si vuelve después de otro). */
  encargados: string[];
  /** Cuándo la tomó el primero. */
  asignado: Date;
  completado: Date | null;
  /** Primera asignación después de un reinicio de ciclo: ahí empieza una vuelta nueva. */
  trasReinicio?: boolean;
}

export interface FilaS13 {
  territorio: number;
  /** Última vez que se completó antes de las asignaciones de esta fila. */
  ultimaCompletada: Date | null;
  /** Siempre 4 casillas (null = vacía). */
  asignaciones: (AsignacionS13 | null)[];
}

export interface PaginaS13 {
  filas: FilaS13[];
}

export const TERRITORIOS_POR_PAGINA = 20;
export const ASIGNACIONES_POR_FILA = 4;

/** "Juan Pérez": nombre y primer apellido (la casilla del formulario es angosta). */
export function nombreS13(r: Pick<ReporteAdmin, 'encargadoNombre' | 'encargadoApellido'>): string {
  const nombre = (r.encargadoNombre ?? '').trim().split(/\s+/)[0] ?? '';
  const apellido = (r.encargadoApellido ?? '').trim().split(/\s+/)[0] ?? '';
  return `${nombre} ${apellido}`.trim() || 'Sin nombre';
}

/** «Juan Pérez» → «J. Pérez». */
function corto(nombre: string): string {
  const [primero, ...resto] = nombre.split(' ');
  return resto.length ? `${primero[0]}. ${resto.join(' ')}` : nombre;
}

/** Más hermanos que esto en una vuelta no caben en la casilla: los demás van como «y N más». */
const NOMBRES_EN_CASILLA = 4;

/**
 * Cómo va la casilla «Asignado a» del papel, línea por línea: un hermano con su
 * nombre; dos, uno por línea («Juan Pérez /», «Pedro Díaz»); tres o más, inicial
 * y apellido de a dos por línea. Es el formato que aprobó el encargado.
 */
export function lineasDeNombres(encargados: readonly string[]): string[] {
  if (encargados.length <= 1) return [...encargados];
  if (encargados.length === 2) return [`${encargados[0]} /`, encargados[1]];
  const sobran = encargados.length - NOMBRES_EN_CASILLA;
  const cortos = encargados.slice(0, sobran > 0 ? NOMBRES_EN_CASILLA - 1 : NOMBRES_EN_CASILLA).map(corto);
  const lineas: string[] = [];
  for (let i = 0; i < cortos.length; i += 2) lineas.push(cortos.slice(i, i + 2).join(' / ') + (i + 2 < cortos.length ? ' /' : ''));
  if (sobran > 0) lineas[lineas.length - 1] += ` y ${sobran + 1} más`;
  return lineas;
}

function ms(fecha: string): number {
  return new Date(fecha).getTime();
}

/**
 * Cuándo se predicó, para ordenar el S-13: el día y el turno (la mañana antes
 * que la tarde). Sin turno guardado (reportes antiguos), la hora del trabajo.
 */
function momentoDePredicacion(r: ReporteAdmin): [string, number] {
  const trabajo = fechaDeTrabajo(r);
  const turno = r.turno === 'mañana' ? 0 : r.turno === 'tarde' ? 1 : trabajo.getHours() < 14 ? 0 : 1;
  return [diaLocal(trabajo), turno];
}

export function asignaciones(reportes: ReporteAdmin[]): AsignacionS13[] {
  // En el orden en que se predicó, no en el que se envió: un reporte que llega
  // días después va en su lugar (el estado del territorio sigue el orden de envío, ADR 0013).
  const momentos = new Map(reportes.map(r => [r, momentoDePredicacion(r)]));
  const ordenados = deduplicar(reportes).sort((a, b) => {
    const [diaA, turnoA] = momentos.get(a)!;
    const [diaB, turnoB] = momentos.get(b)!;
    return a.territorio - b.territorio || diaA.localeCompare(diaB) || turnoA - turnoB || ms(a.fecha) - ms(b.fecha) || a.id - b.id;
  });
  const resultado: AsignacionS13[] = [];
  let abierta: AsignacionS13 | null = null;
  let territorio: number | null = null;
  let reiniciado = false;

  for (const r of ordenados) {
    if (r.territorio !== territorio) {
      territorio = r.territorio;
      abierta = null;
      reiniciado = false;
    }
    if (r.origen === 'reinicio') {
      abierta = null;
      reiniciado = true;
      continue;
    }
    if (!esSalida(r)) {
      // Corrección del administrador: solo cuenta si deja el territorio completo.
      if (abierta && completado(r)) {
        abierta.completado = fechaDeTrabajo(r);
        abierta = null;
      }
      continue;
    }
    const encargado = nombreS13(r);
    if (abierta) {
      // Otro hermano sigue la misma vuelta: va en la misma casilla.
      if (abierta.encargados.at(-1) !== encargado) abierta.encargados.push(encargado);
    } else {
      // El día de la predicación manda (ADR 0018); si es el mismo día del envío, la hora de inicio.
      const trabajo = fechaDeTrabajo(r);
      const inicio = r.inicioSesion && ms(r.inicioSesion) <= ms(r.fecha) ? new Date(r.inicioSesion) : new Date(r.fecha);
      abierta = { territorio: r.territorio, encargados: [encargado], asignado: diaLocal(inicio) === diaLocal(trabajo) ? inicio : trabajo, completado: null };
      if (reiniciado) abierta.trasReinicio = true;
      reiniciado = false;
      resultado.push(abierta);
    }
    if (completado(r)) {
      abierta.completado = fechaDeTrabajo(r);
      abierta = null;
    }
  }
  return resultado;
}

/** Año de servicio: del 1 de septiembre del año anterior al 31 de agosto. */
export function anioDeServicio(fecha: Date): number {
  return fecha.getMonth() >= 8 ? fecha.getFullYear() + 1 : fecha.getFullYear();
}

export function rangoAnioDeServicio(anio: number): { desde: Date; hasta: Date } {
  return { desde: new Date(anio - 1, 8, 1), hasta: new Date(anio, 8, 1) };
}

/**
 * Páginas del formulario para las asignaciones que empezaron en [desde, hasta):
 * 20 territorios por página y 4 asignaciones por fila. Un territorio con más
 * de 4 sigue en otra página, que repite el bloque de territorios; en esa fila,
 * "última fecha en que se completó" es la anterior a sus asignaciones.
 */
export function paginasS13(todas: AsignacionS13[], territorios: number[], desde: Date, hasta: Date): PaginaS13[] {
  const porTerritorio = new Map<number, AsignacionS13[]>();
  for (const a of todas) {
    const lista = porTerritorio.get(a.territorio) ?? [];
    lista.push(a);
    porTerritorio.set(a.territorio, lista);
  }
  const numeros = [...new Set([...territorios, ...porTerritorio.keys()])].sort((a, b) => a - b);

  /**
   * Última vez que se completó antes de la fila: con asignaciones, lo
   * completado en las asignaciones anteriores a la primera de la fila (así
   * nunca repite una fecha que ya sale en ella); sin asignaciones, lo
   * completado antes del período.
   */
  const ultimaAntesDe = (t: number, primera: AsignacionS13 | null, limite: Date | null): Date | null => {
    const lista = porTerritorio.get(t) ?? [];
    const previas = primera ? lista.slice(0, lista.indexOf(primera)) : lista.filter(a => limite && a.completado && a.completado < limite);
    let ultima: Date | null = null;
    for (const a of previas) if (a.completado && (!ultima || a.completado > ultima)) ultima = a.completado;
    return ultima;
  };

  const paginas: PaginaS13[] = [];
  for (let i = 0; i < numeros.length; i += TERRITORIOS_POR_PAGINA) {
    const grupo = numeros.slice(i, i + TERRITORIOS_POR_PAGINA);
    const bloques = new Map(
      grupo.map(t => {
        const enRango = (porTerritorio.get(t) ?? []).filter(a => a.asignado >= desde && a.asignado < hasta);
        const partes: AsignacionS13[][] = [];
        for (let j = 0; j < enRango.length; j += ASIGNACIONES_POR_FILA) partes.push(enRango.slice(j, j + ASIGNACIONES_POR_FILA));
        return [t, partes] as const;
      }),
    );
    const cantidad = Math.max(1, ...[...bloques.values()].map(p => p.length));
    for (let k = 0; k < cantidad; k++) {
      paginas.push({
        filas: grupo.map(t => {
          const parte = bloques.get(t)![k] ?? [];
          const casillas: (AsignacionS13 | null)[] = [...parte];
          while (casillas.length < ASIGNACIONES_POR_FILA) casillas.push(null);
          const ultima = parte[0] ? ultimaAntesDe(t, parte[0], null) : k === 0 ? ultimaAntesDe(t, null, desde) : null;
          return { territorio: t, ultimaCompletada: ultima, asignaciones: casillas };
        }),
      });
    }
  }
  return paginas;
}

export interface TiempoTerritorio {
  territorio: number;
  /** Vueltas completadas en el período. */
  vueltas: number;
  /** Días promedio desde la primera asignación de la vuelta hasta completarla. */
  promedioDias: number | null;
  ultimaCompletada: Date | null;
}

/**
 * Cuánto tarda cada territorio en completarse: cada vuelta va desde la primera
 * asignación después de la última vez que se completó (o de un reinicio)
 * hasta la asignación que lo completa.
 */
export function tiemposPorTerritorio(todas: AsignacionS13[], desde: Date, hasta: Date): TiempoTerritorio[] {
  const porTerritorio = new Map<number, AsignacionS13[]>();
  for (const a of todas) {
    const lista = porTerritorio.get(a.territorio) ?? [];
    lista.push(a);
    porTerritorio.set(a.territorio, lista);
  }
  return [...porTerritorio.entries()]
    .sort(([a], [b]) => a - b)
    .map(([territorio, lista]) => {
      const dias: number[] = [];
      let inicioVuelta: Date | null = null;
      let ultimaCompletada: Date | null = null;
      for (const a of lista) {
        if (a.trasReinicio) inicioVuelta = null;
        inicioVuelta ??= a.asignado;
        if (!a.completado) continue;
        if (a.completado >= desde && a.completado < hasta) {
          dias.push(Math.max(0, Math.round((a.completado.getTime() - inicioVuelta.getTime()) / 86_400_000)));
          ultimaCompletada = a.completado;
        }
        inicioVuelta = null;
      }
      return {
        territorio,
        vueltas: dias.length,
        promedioDias: dias.length ? Math.round(dias.reduce((s, d) => s + d, 0) / dias.length) : null,
        ultimaCompletada,
      };
    });
}
