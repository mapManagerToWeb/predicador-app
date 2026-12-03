import type { EnvioWhatsApp } from '../admin.models';
import { nombreTipo, whatsappSinSalir } from './whatsapp-pendientes';

const ahora = new Date('2026-12-10T12:00:00Z');
let n = 0;
function envio(p: Partial<EnvioWhatsApp>): EnvioWhatsApp {
  return {
    id: `k${n++}`, fecha: '2026-12-09T15:00:00Z', estado: 'FAILED', exito: false, messageId: null, error: 'x', statusCode: 400,
    tipo: 'hermano', encargado: 'Juan Pérez', territorios: '12 (completo)', dia: 'martes', destino: '5678', reportes: [700],
    ...p,
  };
}

describe('whatsappSinSalir', () => {
  it('trae los que fallaron al hermano o desde el panel, el más nuevo primero', () => {
    const a = envio({ fecha: '2026-12-08T10:00:00Z', reportes: [600] });
    const b = envio({ tipo: 'panel', reportes: [601] });
    expect(whatsappSinSalir([a, b], ahora)).toEqual([b, a]);
  });

  it('no cuenta los que salieron, las copias, los en curso, los antiguos sin datos ni los de hace más de 14 días', () => {
    const lista = [
      envio({ estado: 'SUCCEEDED', exito: true }),
      envio({ tipo: 'copia' }),
      envio({ estado: 'IN_PROGRESS' }),
      envio({ tipo: null, reportes: [] }),
      envio({ reportes: [] }),
      envio({ fecha: '2026-11-20T10:00:00Z' }),
    ];
    expect(whatsappSinSalir(lista, ahora)).toEqual([]);
  });

  it('deja de contar cuando se reenvió con éxito alguno de sus reportes', () => {
    const fallido = envio({ reportes: [700, 701] });
    const reenvio = envio({ tipo: 'reenvio', estado: 'SUCCEEDED', exito: true, fecha: '2026-12-09T18:00:00Z', reportes: [701] });
    expect(whatsappSinSalir([fallido, reenvio], ahora)).toEqual([]);
    // Un reenvío que también falló no lo resuelve.
    const otroFallo = { ...reenvio, estado: 'FAILED', exito: false };
    expect(whatsappSinSalir([fallido, otroFallo], ahora)).toEqual([fallido]);
    // Una copia que salió no lo resuelve: al hermano no le llegó.
    const copia = { ...reenvio, tipo: 'copia' as const };
    expect(whatsappSinSalir([fallido, copia], ahora)).toEqual([fallido]);
  });

  it('nombres de los tipos', () => {
    expect(['hermano', 'panel', 'copia', 'reenvio', null].map(t => nombreTipo(t as EnvioWhatsApp['tipo']))).toEqual([
      'Al hermano', 'Registrado en el panel', 'Copia', 'Reenvío', '—',
    ]);
  });
});
