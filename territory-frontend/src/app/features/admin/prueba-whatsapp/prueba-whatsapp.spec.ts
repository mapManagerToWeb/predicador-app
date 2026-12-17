import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import type { ResultadoPruebaWhatsApp } from '../admin.models';
import { AdminApi } from '../services/admin-api';
import { fotoDePrueba, PruebaWhatsapp } from './prueba-whatsapp';

function resultado(cambios: Partial<ResultadoPruebaWhatsApp> = {}): ResultadoPruebaWhatsApp {
  return {
    enviado: true,
    estadoMeta: 'accepted',
    msFoto: 0,
    msMensaje: 950,
    msTotal: 2300,
    destino: '5678',
    hora: '21:38:15',
    conFoto: false,
    error: null,
    ...cambios,
  };
}

/** Un contexto 2D que no dibuja nada (jsdom no sabe dibujar). */
function lienzoFalso() {
  const ctx = { fillRect: vi.fn(), fillText: vi.fn(), fillStyle: '', font: '', textAlign: '', textBaseline: '' };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,QUJD');
  return ctx;
}

describe('PruebaWhatsapp: probar cuánto tarda el WhatsApp', () => {
  let api: { probarWhatsApp: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    // Solo el reloj y el intervalo: Angular sigue usando sus propios temporizadores.
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('2026-12-16T21:38:00-03:00'));
    lienzoFalso();
    api = { probarWhatsApp: vi.fn().mockResolvedValue(resultado()) };
    TestBed.configureTestingModule({
      imports: [PruebaWhatsapp],
      providers: [{ provide: AdminApi, useValue: api }],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function crear() {
    const fixture = TestBed.createComponent(PruebaWhatsapp);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const boton = (texto: string) =>
      [...el.querySelectorAll('button')].find(b => b.textContent?.includes(texto)) as HTMLButtonElement | undefined;
    const escribir = async (valor: string) => {
      const input = el.querySelector('input') as HTMLInputElement;
      input.value = valor;
      input.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    const elegirImagen = async (valor: 'foto' | 'enlace') => {
      const select = el.querySelector('select') as HTMLSelectElement;
      select.value = valor;
      select.dispatchEvent(new Event('change'));
      await fixture.whenStable();
    };
    const enviar = async () => {
      boton('Enviar prueba')!.click();
      await fixture.whenStable();
      await fixture.whenStable();
    };
    return { fixture, el, boton, escribir, elegirImagen, enviar };
  }

  it('un número que no es celular chileno no se manda', async () => {
    const { el, escribir, enviar } = await crear();
    await escribir('12345');
    await enviar();
    expect(api.probarWhatsApp).not.toHaveBeenCalled();
    expect(el.textContent).toContain('9 dígitos');
  });

  it('dice cuánto tardó el servidor y mide cuánto tarda en llegar al teléfono', async () => {
    const { fixture, el, boton, escribir, elegirImagen, enviar } = await crear();
    await escribir('9 1234 5678');
    await elegirImagen('enlace');
    await enviar();

    expect(api.probarWhatsApp).toHaveBeenCalledWith('9 1234 5678', null);
    expect(el.textContent).toContain('Meta lo aceptó en 2,3 s');
    expect(el.textContent).toContain('imagen fija');
    expect(el.textContent).toContain('«accepted»');
    expect(el.textContent).toContain('enviada a las 21:38:15');
    expect(el.textContent).toContain('···5678');
    expect(el.textContent).toContain('Esperando que llegue… 0 s');
    // Mientras espera no se puede mandar otra.
    expect(boton('Enviar prueba')!.disabled).toBe(true);

    vi.advanceTimersByTime(58_000);
    await fixture.whenStable();
    expect(el.textContent).toContain('Esperando que llegue… 58 s');

    boton('Ya me llegó')!.click();
    await fixture.whenStable();
    expect(el.textContent).toContain('Llegó 58 s después de que Meta lo aceptó');
    expect(el.textContent).toContain('Esa espera es de WhatsApp');
    expect(boton('Enviar prueba')!.disabled).toBe(false);
  });

  it('avisa cuando Meta retiene el mensaje', async () => {
    api.probarWhatsApp.mockResolvedValue(resultado({ estadoMeta: 'held_for_quality_assessment' }));
    const { el, escribir, enviar } = await crear();
    await escribir('912345678');
    await enviar();
    expect(el.textContent).toContain('retuvo el mensaje');
    expect(el.textContent).toContain('held_for_quality_assessment');
  });

  it('si no salió dice por qué y no queda esperando', async () => {
    api.probarWhatsApp.mockResolvedValue(
      resultado({ enviado: false, estadoMeta: null, error: 'WhatsApp respondió con error (HTTP 400)' }),
    );
    const { el, boton, escribir, enviar } = await crear();
    await escribir('912345678');
    await enviar();
    expect(el.textContent).toContain('No salió: WhatsApp respondió con error (HTTP 400)');
    expect(boton('Ya me llegó')).toBeUndefined();
    expect(boton('Enviar prueba')!.disabled).toBe(false);
  });

  it('si el servidor no responde muestra el error', async () => {
    api.probarWhatsApp.mockRejectedValue(new HttpErrorResponse({ status: 0 }));
    const { el, escribir, enviar } = await crear();
    await escribir('912345678');
    await enviar();
    expect(el.textContent).toContain('Servidor no disponible');
  });

  it('con «foto subida» manda una foto como la de un reporte y guarda las pruebas de la visita', async () => {
    api.probarWhatsApp
      .mockResolvedValueOnce(resultado({ conFoto: true, msFoto: 1300 }))
      .mockResolvedValueOnce(resultado({ hora: '21:40:02' }));
    const { fixture, el, boton, escribir, elegirImagen, enviar } = await crear();
    await escribir('912345678');
    await enviar();
    expect(api.probarWhatsApp).toHaveBeenLastCalledWith('912345678', 'QUJD');
    expect(el.textContent).toContain('subir la foto 1,3 s');

    vi.advanceTimersByTime(4000);
    boton('Ya me llegó')!.click();
    await fixture.whenStable();
    expect(el.textContent).toContain('Es lo normal.');

    await elegirImagen('enlace');
    await enviar();
    expect(api.probarWhatsApp).toHaveBeenLastCalledWith('912345678', null);
    const filas = [...el.querySelectorAll('.pw-historial tbody tr')].map(tr => tr.textContent ?? '');
    expect(filas).toHaveLength(2);
    expect(filas[0]).toContain('21:40:02');
    expect(filas[1]).toContain('Foto subida');
    expect(filas[1]).toContain('4 s');
  });
});

describe('fotoDePrueba', () => {
  afterEach(() => vi.restoreAllMocks());

  it('dibuja «Prueba de envío» con la hora y la entrega en base64 sin el prefijo', () => {
    const ctx = lienzoFalso();
    expect(fotoDePrueba(new Date(2026, 11, 16, 21, 38, 15))).toBe('QUJD');
    expect(ctx.fillText).toHaveBeenCalledWith('Prueba de envío', 600, 410);
    expect(ctx.fillText).toHaveBeenCalledWith(expect.stringContaining('21:38:15'), 600, 500);
    // Toda la foto con cuadritos: 120 × 90, más el recuadro del texto.
    expect(ctx.fillRect).toHaveBeenCalledTimes(120 * 90 + 1);
  });

  it('sin dibujo en el navegador no hay foto (va la imagen fija)', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(fotoDePrueba(new Date())).toBeNull();
  });
});
