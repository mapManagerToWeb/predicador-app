import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { EnvioWhatsApp } from '../admin.models';
import { AdminApi } from '../services/admin-api';
import { fmtFechaHora } from '../utils/formato';
import { whatsappSinSalir } from '../utils/whatsapp-pendientes';

/**
 * «WhatsApp sin salir» (Resumen): cuando el WhatsApp de un reporte falla, la
 * app ya no borra el reporte (queda guardado) y le dice al hermano que no lo
 * envíe de nuevo. Aquí el administrador ve cuáles faltan y los reenvía; la
 * tarjeta solo aparece si hay alguno.
 */
@Component({
  selector: 'app-whatsapp-pendientes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (pendientes().length) {
      <section class="adm-card wp-tarjeta" aria-labelledby="wp-titulo">
        <h2 id="wp-titulo">
          {{ pendientes().length === 1 ? '1 WhatsApp sin salir' : pendientes().length + ' WhatsApp sin salir' }}
        </h2>
        <p class="adm-sub">
          El reporte quedó guardado, pero el WhatsApp no le llegó al hermano. Reenvíalo para que quede el aviso.
        </p>
        <ul class="wp-lista">
          @for (e of pendientes(); track e.id) {
            <li>
              <div class="wp-texto">
                <strong>{{ e.encargado || 'Sin nombre' }}</strong>
                <span>Territorio{{ (e.reportes?.length ?? 0) > 1 ? 's' : '' }} {{ e.territorios || '—' }}</span>
                <span class="adm-muted">{{ e.dia || '' }} · falló el {{ fmtFechaHora(e.fecha) }}</span>
              </div>
              <button class="adm-btn primary small" type="button" (click)="reenviar(e)">Reenviar</button>
            </li>
          }
        </ul>
      </section>
    }
  `,
  styles: `
    :host { display: contents; }
    .wp-tarjeta { grid-column: 1 / -1; border-left: 4px solid var(--critical, #c0392b); margin-bottom: var(--space-4); }
    .wp-lista { list-style: none; margin: var(--space-2) 0 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
    .wp-lista li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); flex-wrap: wrap; }
    .wp-texto { display: flex; flex-direction: column; gap: 2px; font-size: var(--text-sm); }
  `,
})
export class WhatsappPendientes {
  private readonly api = inject(AdminApi);
  private readonly router = inject(Router);

  protected readonly pendientes = signal<EnvioWhatsApp[]>([]);
  protected readonly fmtFechaHora = fmtFechaHora;

  constructor() {
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    try {
      this.pendientes.set(whatsappSinSalir(await this.api.enviosWhatsApp()));
    } catch {
      // Sin la lista de envíos no hay aviso; el resto del Resumen sigue igual.
    }
  }

  protected reenviar(e: EnvioWhatsApp): void {
    const id = e.reportes?.[0];
    if (id) void this.router.navigate(['/admin/reportes'], { queryParams: { reenviar: id } });
  }
}
