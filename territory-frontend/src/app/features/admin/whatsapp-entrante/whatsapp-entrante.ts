import { ChangeDetectionStrategy, Component, DestroyRef, afterNextRender, inject, signal } from '@angular/core';
import type { MensajeEntrante, ResultadoMeta } from '../admin.models';
import { AdminApi, mensajeDeError } from '../services/admin-api';
import { fmtFechaHora } from '../utils/formato';

/** Cada cuánto se miran los mensajes nuevos mientras la tarjeta está abierta. */
export const CONSULTA_ENTRANTES_MS = 5000;

/**
 * «Mensajes que llegan al número de la app» (Reportes → Envíos de WhatsApp).
 * El número de la API de Meta no se puede abrir en un teléfono, así que lo que
 * le escriben solo se ve aquí: por ejemplo, el código con que Facebook confirma
 * el inicio de sesión cuando los SMS no llegan. «Activar» le pide a Meta que
 * mande esos mensajes al servidor; se guardan solo unas horas, en memoria.
 */
@Component({
  selector: 'app-whatsapp-entrante',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="adm-card we-tarjeta" aria-labelledby="we-titulo">
      <h2 id="we-titulo">Mensajes que llegan al número de la app</h2>
      <p class="adm-sub">
        El número de WhatsApp de la app no se puede abrir en un teléfono. Con esto ves aquí lo que le escriben, por ejemplo el
        código de verificación de Facebook: toca «Activar», pide el código por WhatsApp y espera unos segundos. Se guardan
        solo por unas horas y no quedan en la base de datos.
      </p>
      <div class="adm-actions we-acciones">
        <button class="adm-btn primary" type="button" [disabled]="ocupado()" (click)="activar()">Activar</button>
        <button class="adm-btn" type="button" [disabled]="ocupado()" (click)="desactivar()">Desactivar</button>
        <button class="adm-btn ghost" type="button" [disabled]="ocupado()" (click)="cargar()">Actualizar</button>
      </div>
      @if (resultado(); as r) {
        <div class="adm-alert" [class.we-mal]="!r.ok" role="status"><span>{{ r.detalle }}</span></div>
      }
      @if (error(); as e) {
        <div class="adm-alert we-mal" role="alert"><span>{{ e }}</span></div>
      }

      @if (mensajes().length) {
        <ul class="we-lista" aria-live="polite">
          @for (m of mensajes(); track m.recibido + m.crudo) {
            <li>
              <div class="we-cabeza">
                <strong>{{ m.nombre || 'Sin nombre' }}</strong>
                <span class="adm-muted">{{ m.de ? '+' + m.de : '' }} · {{ fmtFechaHora(m.recibido) }}</span>
              </div>
              @if (m.codigo) {
                <p class="we-codigo">Código: <strong>{{ m.codigo }}</strong></p>
              }
              @if (m.texto) {
                <p class="we-texto">{{ m.texto }}</p>
              } @else {
                <p class="adm-muted">Mensaje de tipo «{{ m.tipo || 'desconocido' }}» sin texto.</p>
              }
              <details>
                <summary>Ver el mensaje completo</summary>
                <pre class="we-crudo">{{ m.crudo }}</pre>
              </details>
            </li>
          }
        </ul>
      } @else {
        <p class="adm-muted">Todavía no llega ningún mensaje.</p>
      }
    </section>
  `,
  styles: `
    :host { display: contents; }
    .we-tarjeta { margin-bottom: var(--space-4); }
    .we-tarjeta .adm-sub { max-width: 70ch; line-height: 1.5; }
    .we-acciones { justify-content: flex-start; margin: var(--space-2) 0 var(--space-3); }
    .we-mal { border-left-color: var(--st-critical); }
    .we-lista { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-3); }
    .we-lista li { border-top: 1px solid var(--color-border-solid, #ddd); padding-top: var(--space-2); }
    .we-cabeza { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: baseline; }
    .we-codigo { font-size: 1.75rem; margin: var(--space-1) 0; letter-spacing: 0.08em; font-variant-numeric: tabular-nums; }
    .we-texto { margin: var(--space-1) 0; white-space: pre-wrap; }
    .we-crudo { white-space: pre-wrap; word-break: break-all; font-size: var(--text-sm); max-height: 240px; overflow: auto; }
  `,
})
export class WhatsappEntrante {
  private readonly api = inject(AdminApi);

  protected readonly mensajes = signal<MensajeEntrante[]>([]);
  protected readonly resultado = signal<ResultadoMeta | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly fmtFechaHora = fmtFechaHora;

  private consulta: ReturnType<typeof setInterval> | null = null;

  constructor() {
    // Solo en el navegador: el servidor que arma la página no consulta.
    afterNextRender(() => {
      void this.cargar();
      this.consulta = setInterval(() => void this.cargar(), CONSULTA_ENTRANTES_MS);
    });
    inject(DestroyRef).onDestroy(() => {
      if (this.consulta !== null) clearInterval(this.consulta);
    });
  }

  protected async cargar(): Promise<void> {
    try {
      this.mensajes.set(await this.api.mensajesEntrantes());
      this.error.set(null);
    } catch (e) {
      this.error.set(mensajeDeError(e, 'No se pudieron leer los mensajes'));
    }
  }

  protected async activar(): Promise<void> {
    await this.pedir(() => this.api.activarEntrantes(location.origin));
  }

  protected async desactivar(): Promise<void> {
    await this.pedir(() => this.api.desactivarEntrantes());
  }

  private async pedir(accion: () => Promise<ResultadoMeta>): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.resultado.set(await accion());
    } catch (e) {
      this.resultado.set(null);
      this.error.set(mensajeDeError(e, 'No se pudo hablar con el servidor'));
    } finally {
      this.ocupado.set(false);
    }
  }
}
