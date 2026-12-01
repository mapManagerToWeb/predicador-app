import { unzipSync, strFromU8 } from 'fflate';
import type { ReporteAdmin } from '../admin.models';
import { anioDeServicio, asignaciones, lineasDeNombres, paginasS13, rangoAnioDeServicio, tiemposPorTerritorio } from './s13';
import { documentoS13 } from './s13-docx';

let id = 1;
function reporte(territorio: number, fecha: string, nombre: string, estado = 'incomplete', p: Partial<ReporteAdmin> = {}): ReporteAdmin {
  const [n, a] = nombre.split(' ');
  return {
    id: id++, fecha: `${fecha}T15:00:00`, inicioSesion: null, encargadoId: null, encargadoNombre: n, encargadoApellido: a ?? '',
    territorio, estado, tipoSesion: 'parcial', totalManzanas: 5, manzanasMarcadas: 1, manzanasIds: `${id}`, tieneParcial: false,
    origen: 'salida', ...p,
  };
}

/** Mismo patrón que un territorio real del S-13 de ejemplo (nombres inventados). */
const T64 = [
  reporte(64, '2025-09-10', 'Juan Pérez'),
  reporte(64, '2025-09-16', 'Pedro Rojas'),
  reporte(64, '2025-10-02', 'Pedro Rojas'),
  reporte(64, '2025-10-16', 'Pedro Rojas', 'completed'),
  reporte(64, '2025-11-07', 'Mario Vera'),
  reporte(64, '2025-11-12', 'Mario Vera', 'completed'),
  reporte(64, '2025-12-10', 'Juan Pérez'),
];

const dm = (d: Date | null) => (d ? `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}` : null);

describe('S-13', () => {
  it('usa el día de la predicación, no el del envío, cuando el hermano informó después (ADR 0018)', () => {
    const a = asignaciones([
      reporte(70, '2025-09-17', 'Juan Pérez', 'incomplete', { fechaPredicacion: '2025-09-16', turno: 'tarde' }),
      reporte(70, '2025-09-20', 'Juan Pérez', 'completed', { fechaPredicacion: '2025-09-19', turno: 'mañana' }),
    ]);
    expect(a).toHaveLength(1);
    expect(dm(a[0].asignado)).toBe('16-09');
    expect(dm(a[0].completado)).toBe('19-09');
  });

  it('una vuelta por columna: si otro hermano la sigue, va en la misma asignación', () => {
    const a = asignaciones(T64);
    expect(a.map(x => [x.encargados, dm(x.asignado), dm(x.completado)])).toEqual([
      [['Juan Pérez', 'Pedro Rojas'], '10-09', '16-10'],
      [['Mario Vera'], '07-11', '12-11'],
      [['Juan Pérez'], '10-12', null],
    ]);
  });

  it('un hermano que vuelve después de otro se anota otra vez; el mismo seguido, una sola vez', () => {
    const a = asignaciones([
      reporte(8, '2026-12-03', 'Luis Rojas'),
      reporte(8, '2026-12-04', 'Luis Rojas'),
      reporte(8, '2026-12-05', 'Marcos Fuentes'),
      reporte(8, '2026-12-08', 'Luis Rojas', 'completed'),
    ]);
    expect(a.map(x => [x.encargados, dm(x.asignado), dm(x.completado)])).toEqual([
      [['Luis Rojas', 'Marcos Fuentes', 'Luis Rojas'], '03-12', '08-12'],
    ]);
  });

  it('los nombres de la casilla: completos hasta dos, inicial y apellido de a dos desde tres', () => {
    expect(lineasDeNombres(['Juan Pérez'])).toEqual(['Juan Pérez']);
    expect(lineasDeNombres(['Juan Pérez', 'Pedro Díaz'])).toEqual(['Juan Pérez /', 'Pedro Díaz']);
    expect(lineasDeNombres(['Juan Pérez', 'Luis Rojas', 'Tomás Vergara'])).toEqual(['J. Pérez / L. Rojas /', 'T. Vergara']);
    expect(lineasDeNombres(['Felipe Contreras', 'Sergio Castillo', 'Juan Pérez', 'Pedro Díaz'])).toEqual([
      'F. Contreras / S. Castillo /',
      'J. Pérez / P. Díaz',
    ]);
    expect(lineasDeNombres(['Ana Soto', 'Luis Díaz', 'Juan Pérez', 'Pedro Díaz', 'Mario Vera'])).toEqual([
      'A. Soto / L. Díaz /',
      'J. Pérez y 2 más',
    ]);
  });

  it('usa el inicio de la salida como fecha de asignación y junta los dobles envíos', () => {
    const r = reporte(5, '2025-10-01', 'Ana Soto', 'incomplete', { inicioSesion: '2025-10-01T10:00:00', manzanasIds: 'a' });
    const doble = { ...r, id: 999, fecha: '2025-10-01T15:02:00' };
    const a = asignaciones([r, doble]);
    expect(a).toHaveLength(1);
    expect(a[0].asignado.getHours()).toBe(10);
  });

  it('un reinicio de ciclo cierra la asignación sin completarla; una corrección que completa, la completa', () => {
    const a = asignaciones([
      reporte(7, '2025-10-01', 'Ana Soto'),
      reporte(7, '2025-10-05', 'Administrador', 'completed', { origen: 'correccion' }),
      reporte(7, '2025-11-01', 'Luis Díaz'),
      reporte(7, '2025-11-02', 'Administrador', 'reiniciado', { origen: 'reinicio' }),
      reporte(7, '2025-11-03', 'Luis Díaz'),
    ]);
    expect(a.map(x => [x.encargados.join(), dm(x.completado), !!x.trasReinicio])).toEqual([
      ['Ana Soto', '05-10', false],
      ['Luis Díaz', null, false],
      ['Luis Díaz', null, true],
    ]);
  });

  it('ordena por el día en que se predicó, no por el día en que llegó el reporte', () => {
    // Juan predicó el lunes y envió el miércoles; Pedro predicó y envió el martes.
    const a = asignaciones([
      reporte(20, '2026-11-11', 'Juan Pérez', 'incomplete', { fechaPredicacion: '2026-11-09', turno: 'mañana' }),
      reporte(20, '2026-11-10', 'Pedro Rojas', 'completed', { fechaPredicacion: '2026-11-10', turno: 'mañana' }),
    ]);
    expect(a.map(x => [x.encargados, dm(x.asignado), dm(x.completado)])).toEqual([[['Juan Pérez', 'Pedro Rojas'], '09-11', '10-11']]);
  });

  it('el mismo día va primero la mañana; sin turno guardado decide la hora', () => {
    const a = asignaciones([
      reporte(21, '2026-11-12', 'Ana Soto', 'incomplete', { fechaPredicacion: '2026-11-10', turno: 'tarde' }),
      reporte(21, '2026-11-13', 'Luis Díaz', 'incomplete', { fechaPredicacion: '2026-11-10', turno: 'mañana' }),
      { ...reporte(22, '2026-11-10', 'Ana Soto'), fecha: '2026-11-10T17:00:00' },
      { ...reporte(22, '2026-11-10', 'Luis Díaz'), fecha: '2026-11-10T11:00:00' },
    ]);
    expect(a.filter(x => x.territorio === 21).map(x => x.encargados)).toEqual([['Luis Díaz', 'Ana Soto']]);
    expect(a.filter(x => x.territorio === 22).map(x => x.encargados)).toEqual([['Luis Díaz', 'Ana Soto']]);
  });

  it('un reporte de la misma mañana que llega al día siguiente no repite la «última fecha completada»', () => {
    // Como el 45 y el 46: dos encargados completan la misma mañana; uno lo envía al día siguiente.
    const reportes = [
      reporte(45, '2026-08-20', 'Ana Soto', 'completed', { fechaPredicacion: '2026-08-20' }),
      { ...reporte(45, '2026-11-10', 'Pedro Rojas', 'completed', { fechaPredicacion: '2026-11-10', turno: 'mañana' }), fecha: '2026-11-10T12:30:00' },
      reporte(45, '2026-11-11', 'Juan Pérez', 'completed', { fechaPredicacion: '2026-11-10', turno: 'mañana' }),
    ];
    const { desde, hasta } = rangoAnioDeServicio(2027);
    const [pagina] = paginasS13(asignaciones(reportes), [45], desde, hasta);
    const fila = pagina.filas[0];
    expect(fila.asignaciones.filter(Boolean).map(x => [x!.encargados.join(), dm(x!.completado)])).toEqual([
      ['Pedro Rojas', '10-11'],
      ['Juan Pérez', '10-11'],
    ]);
    expect(dm(fila.ultimaCompletada)).toBe('20-08');
  });

  it('un territorio sin asignaciones en el período muestra lo último completado antes', () => {
    const { desde, hasta } = rangoAnioDeServicio(2027);
    const [pagina] = paginasS13(asignaciones([reporte(30, '2026-08-20', 'Ana Soto', 'completed')]), [30, 31], desde, hasta);
    expect(pagina.filas.map(f => dm(f.ultimaCompletada))).toEqual(['20-08', null]);
  });

  it('año de servicio: de septiembre a agosto', () => {
    expect(anioDeServicio(new Date(2025, 8, 1))).toBe(2026);
    expect(anioDeServicio(new Date(2026, 7, 31))).toBe(2026);
    const { desde, hasta } = rangoAnioDeServicio(2026);
    expect([desde.getFullYear(), desde.getMonth(), hasta.getFullYear(), hasta.getMonth()]).toEqual([2025, 8, 2026, 8]);
  });

  it('pagina de a 20 territorios y 4 asignaciones; la página siguiente trae la última fecha completada', () => {
    const extra = [
      ...T64,
      reporte(64, '2026-01-05', 'Ana Soto', 'completed'),
      reporte(64, '2026-02-05', 'Luis Díaz', 'completed'),
      reporte(64, '2026-03-05', 'Mario Vera', 'completed'),
    ];
    const territorios = Array.from({ length: 25 }, (_, i) => 50 + i);
    const { desde, hasta } = rangoAnioDeServicio(2026);
    const paginas = paginasS13(asignaciones(extra), territorios, desde, hasta);
    // 50-69 necesita 2 páginas (el 64 tiene 5 asignaciones); 70-74, una.
    expect(paginas).toHaveLength(3);
    expect(paginas[0].filas).toHaveLength(20);
    expect(paginas[2].filas.map(f => f.territorio)).toEqual([70, 71, 72, 73, 74]);
    const f64 = paginas[0].filas.find(f => f.territorio === 64)!;
    expect(f64.asignaciones.filter(Boolean)).toHaveLength(4);
    const f64b = paginas[1].filas.find(f => f.territorio === 64)!;
    expect(f64b.asignaciones[0]?.encargados).toEqual(['Mario Vera']);
    expect(dm(f64b.ultimaCompletada)).toBe('05-02');
  });

  it('tiempo por territorio: días desde la primera asignación de la vuelta hasta completarla', () => {
    const { desde, hasta } = rangoAnioDeServicio(2026);
    const [t] = tiemposPorTerritorio(asignaciones(T64), desde, hasta);
    // Vuelta 1: 10-09 → 16-10 (36 días); vuelta 2: 07-11 → 12-11 (5 días).
    expect(t).toMatchObject({ territorio: 64, vueltas: 2, promedioDias: 21 });
  });

  it('genera un .docx válido con el formulario', () => {
    const { desde, hasta } = rangoAnioDeServicio(2026);
    const bytes = documentoS13(paginasS13(asignaciones(T64), [61, 62, 63, 64], desde, hasta), '2026');
    const archivos = unzipSync(bytes);
    expect(Object.keys(archivos)).toEqual(
      expect.arrayContaining(['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml']),
    );
    const xml = strFromU8(archivos['word/document.xml']);
    expect(xml).toContain('REGISTRO DE ASIGNACIÓN DE TERRITORIO');
    // Dos hermanos en la misma vuelta: dos líneas y la fila más alta, sin cambiar el alto del territorio.
    expect(xml).toContain('Juan Pérez /</w:t>');
    expect(xml).toContain('<w:br/><w:t xml:space="preserve">Pedro Rojas</w:t>');
    expect(xml).toContain('<w:trHeight w:val="412" w:hRule="exact"/>');
    expect(xml).toContain('<w:trHeight w:val="224" w:hRule="exact"/>');
    expect(xml).toContain('16-10');
    expect(new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('parsererror')).toHaveLength(0);
  });
});
