import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import type { MensajeEntrante } from '../admin.models';
import { AdminApi } from '../services/admin-api';
import { CONSULTA_ENTRANTES_MS, WhatsappEntrante } from './whatsapp-entrante';

function mensaje(cambios: Partial<MensajeEntrante> = {}): MensajeEntrante {
  return {
    recibido: '2026-12-25T15:00:00Z',
    de: '15550001234',
    nombre: 'Facebook',
    tipo: 'text',
    texto: '482913 es tu código de confirmación de Facebook',
    codigo: '482913',
    crudo: '{"type":"text"}',
    ...cambios,
  };
}

describe('WhatsappEntrante: mensajes que llegan al número de la app', () => {
  let api: {
    mensajesEntrantes: ReturnType<typeof vi.fn>;
    activarEntrantes: ReturnType<typeof vi.fn>;
    desactivarEntrantes: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    api = {
      mensajesEntrantes: vi.fn().mockResolvedValue([]),
      activarEntrantes: vi.fn().mockResolvedValue({ ok: true, detalle: 'Meta respondió: {"success":true}' }),
      desactivarEntrantes: vi.fn().mockResolvedValue({ ok: true, detalle: 'Meta respondió: listo' }),
    };
    TestBed.configureTestingModule({ imports: [WhatsappEntrante], providers: [{ provide: AdminApi, useValue: api }] });
  });

  afterEach(() => vi.useRealTimers());

  async function crear() {
    const fixture = TestBed.createComponent(WhatsappEntrante);
    fixture.detectChanges();
    await fixture.whenStable();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const boton = (texto: string) => [...el.querySelectorAll('button')].find(b => b.textContent?.trim() === texto) as HTMLButtonElement;
    return { fixture, el, boton };
  }

  it('sin mensajes lo dice, y al activar muestra lo que respondió Meta con la dirección de la app', async () => {
    const { fixture, el, boton } = await crear();
    expect(el.textContent).toContain('Todavía no llega ningún mensaje');

    boton('Activar').click();
    await fixture.whenStable();
    expect(api.activarEntrantes).toHaveBeenCalledWith(location.origin);
    expect(el.textContent).toContain('Meta respondió: {"success":true}');
  });

  it('muestra el código bien grande y revisa cada 5 segundos si llegó algo', async () => {
    const { fixture, el } = await crear();
    expect(api.mensajesEntrantes).toHaveBeenCalledTimes(1);

    api.mensajesEntrantes.mockResolvedValue([mensaje()]);
    vi.advanceTimersByTime(CONSULTA_ENTRANTES_MS);
    await fixture.whenStable();
    await fixture.whenStable();

    expect(api.mensajesEntrantes).toHaveBeenCalledTimes(2);
    expect(el.querySelector('.we-codigo')?.textContent).toContain('482913');
    expect(el.textContent).toContain('Facebook');
    expect(el.textContent).toContain('+15550001234');
    expect(el.textContent).toContain('es tu código de confirmación');
  });

  it('un mensaje sin texto dice de qué tipo es y deja ver el original', async () => {
    api.mensajesEntrantes.mockResolvedValue([mensaje({ texto: '', codigo: null, tipo: 'unsupported', crudo: '{"type":"unsupported"}' })]);
    const { el } = await crear();
    expect(el.textContent).toContain('Mensaje de tipo «unsupported» sin texto');
    expect(el.querySelector('.we-crudo')?.textContent).toContain('unsupported');
    expect(el.querySelector('.we-codigo')).toBeNull();
  });

  it('si Meta rechaza o el servidor no responde, lo muestra', async () => {
    api.activarEntrantes.mockResolvedValue({ ok: false, detalle: 'Meta rechazó el pedido (HTTP 400): Callback verification failed' });
    api.desactivarEntrantes.mockRejectedValue(new HttpErrorResponse({ status: 0 }));
    const { fixture, el, boton } = await crear();

    boton('Activar').click();
    await fixture.whenStable();
    expect(el.querySelector('.we-mal')?.textContent).toContain('Callback verification failed');

    boton('Desactivar').click();
    await fixture.whenStable();
    expect(el.textContent).toContain('Servidor no disponible');
  });

  it('«Actualizar» vuelve a mirar; un error al leer se muestra', async () => {
    const { fixture, el, boton } = await crear();
    api.mensajesEntrantes.mockRejectedValue(new HttpErrorResponse({ status: 0 }));
    boton('Actualizar').click();
    await fixture.whenStable();
    await fixture.whenStable();
    expect(el.textContent).toContain('Servidor no disponible');
  });

  it('al cerrar deja de consultar', async () => {
    const { fixture } = await crear();
    fixture.destroy();
    vi.advanceTimersByTime(CONSULTA_ENTRANTES_MS * 3);
    expect(api.mensajesEntrantes).toHaveBeenCalledTimes(1);
  });
});
