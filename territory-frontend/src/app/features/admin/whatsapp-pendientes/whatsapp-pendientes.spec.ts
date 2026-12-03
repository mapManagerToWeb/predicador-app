import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { EnvioWhatsApp } from '../admin.models';
import { AdminApi } from '../services/admin-api';
import { WhatsappPendientes } from './whatsapp-pendientes';

function envio(p: Partial<EnvioWhatsApp>): EnvioWhatsApp {
  return {
    id: 'k1', fecha: new Date().toISOString(), estado: 'FAILED', exito: false, messageId: null, error: 'x', statusCode: 400,
    tipo: 'hermano', encargado: 'Juan Pérez', territorios: '12 (completo), 14 (3 de 8)', dia: 'martes · mañana', destino: '5678',
    reportes: [700, 701], ...p,
  };
}

describe('WhatsappPendientes', () => {
  async function montar(envios: () => Promise<EnvioWhatsApp[]>) {
    const navigate = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: AdminApi, useValue: { enviosWhatsApp: envios } },
        { provide: Router, useValue: { navigate } },
      ],
    });
    const fixture = TestBed.createComponent(WhatsappPendientes);
    await fixture.whenStable();
    fixture.detectChanges();
    return { el: fixture.nativeElement as HTMLElement, navigate };
  }

  it('muestra los WhatsApp que no salieron y «Reenviar» abre ese reporte en Reportes', async () => {
    const { el, navigate } = await montar(() => Promise.resolve([envio({})]));
    expect(el.textContent).toContain('1 WhatsApp sin salir');
    expect(el.textContent).toContain('Juan Pérez');
    expect(el.textContent).toContain('Territorios 12 (completo), 14 (3 de 8)');
    (el.querySelector('button') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith(['/admin/reportes'], { queryParams: { reenviar: 700 } });
  });

  it('no muestra nada si todo salió o si no se pudo leer la lista', async () => {
    const { el } = await montar(() => Promise.resolve([envio({ estado: 'SUCCEEDED', exito: true })]));
    expect(el.querySelector('section')).toBeNull();
    TestBed.resetTestingModule();
    const caido = await montar(() => Promise.reject(new Error('caído')));
    expect(caido.el.querySelector('section')).toBeNull();
  });
});
