import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { CALIDAD_FOTO } from '../../../core/map/captura';
import { esCelularChileno, MENSAJE_TELEFONO_INVALIDO } from '../../../core/utils/phone';
import type { ResultadoPruebaWhatsApp } from '../admin.models';
import { AdminApi, mensajeDeError } from '../services/admin-api';

/** Cómo va la imagen: subida a Meta como la foto del mapa de un reporte, o la imagen fija por enlace. */
export type ImagenPrueba = 'foto' | 'enlace';

interface Prueba {
  resultado: ResultadoPruebaWhatsApp;
  /** Cuándo llegó al panel la respuesta de Meta (reloj del navegador, ms). */
  aceptadoEn: number;
  /** Segundos desde que Meta lo aceptó hasta «Ya me llegó»; null mientras no se marque. */
  llegoEnS: number | null;
}

/** Lado mayor de la foto de prueba, como una captura del mapa. */
const ANCHO_FOTO = 1200;
const ALTO_FOTO = 900;
/** Cuadritos de colores: dan a la foto un peso parecido al de un mapa (una foto lisa pesaría muy poco). */
const CUADRO_PX = 10;

/**
 * «Probar el WhatsApp» (Reportes → Envíos de WhatsApp): manda la misma
 * plantilla de la app a un número que se elige y mide cuánto tarda. El
 * servidor dice cuánto tardó en subir la foto y en que Meta aceptara el
 * mensaje; lo que tarda después en llegar al teléfono se mide con «Ya me
 * llegó». Así se sabe si una demora es de la app o de WhatsApp (el 16-12-2026
 * llegaban un minuto tarde aunque Meta los aceptaba en 1 s).
 */
@Component({
  selector: 'app-prueba-whatsapp',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="adm-card pw-tarjeta" aria-labelledby="pw-titulo">
      <h2 id="pw-titulo">Probar el WhatsApp</h2>
      <p class="adm-sub">
        Manda un WhatsApp de prueba con la misma plantilla de los reportes y mide cuánto tarda en llegar. Hazlo desde el
        computador, con el teléfono a mano. No se guarda ningún reporte; Meta cobra cada mensaje.
      </p>
      <form class="pw-form" (submit)="$event.preventDefault(); enviar()">
        <label class="adm-field">
          <span>Número que recibe la prueba</span>
          <input
            class="adm-input"
            type="tel"
            inputmode="tel"
            autocomplete="off"
            placeholder="9 1234 5678"
            [value]="telefono()"
            (input)="telefono.set(leer($event))"
          />
        </label>
        <label class="adm-field">
          <span>Imagen</span>
          <select class="adm-input" [value]="imagen()" (change)="imagen.set(leerImagen($event))">
            <option value="foto">Foto subida a Meta, como en los reportes</option>
            <option value="enlace">Imagen fija por enlace</option>
          </select>
        </label>
        <div class="adm-actions">
          <button class="adm-btn primary" type="submit" [disabled]="enviando() || esperando()">
            {{ enviando() ? 'Enviando…' : 'Enviar prueba' }}
          </button>
        </div>
      </form>
      @if (error(); as e) {
        <div class="adm-alert pw-mal pw-error" role="alert"><span>{{ e }}</span></div>
      }

      @if (actual(); as p) {
        <div class="pw-resultado" aria-live="polite">
          @if (p.resultado.enviado) {
            <p>
              <strong>Meta lo aceptó en {{ seg(p.resultado.msTotal) }}</strong>
              <span class="adm-muted">
                ({{ p.resultado.conFoto ? 'subir la foto ' + seg(p.resultado.msFoto) + ' · ' : 'imagen fija · ' }}mensaje
                {{ seg(p.resultado.msMensaje) }})
              </span>
            </p>
            @if (retenido(p.resultado)) {
              <div class="adm-alert">
                <span>
                  Meta dice que <strong>retuvo el mensaje</strong> para revisar la calidad de la plantilla
                  («{{ p.resultado.estadoMeta }}»). La demora es de WhatsApp, no de la app.
                </span>
              </div>
            } @else {
              <p class="adm-muted">Respuesta de Meta: «{{ p.resultado.estadoMeta || 'sin estado' }}».</p>
            }
            <p class="adm-muted">El mensaje dice «enviada a las {{ p.resultado.hora }}» y va al ···{{ p.resultado.destino }}.</p>
            @if (p.llegoEnS === null) {
              <div class="pw-espera">
                <span class="pw-reloj">Esperando que llegue… {{ segundos() }} s</span>
                <button class="adm-btn primary" type="button" (click)="llego()">Ya me llegó</button>
              </div>
            } @else {
              <p class="pw-llego">
                Llegó <strong>{{ p.llegoEnS }} s</strong> después de que Meta lo aceptó.
                {{ p.llegoEnS <= 15 ? 'Es lo normal.' : 'Esa espera es de WhatsApp: nuestro servidor ya había terminado.' }}
              </p>
            }
          } @else {
            <div class="adm-alert pw-mal"><span>No salió: {{ p.resultado.error || 'Meta no respondió' }}</span></div>
          }
        </div>
      }

      @if (pruebas().length > 1) {
        <table class="adm-table pw-historial">
          <caption class="adm-muted">Pruebas de esta visita</caption>
          <thead><tr><th>Hora</th><th>Imagen</th><th>Meta</th><th>Aceptado en</th><th>Llegó después de</th></tr></thead>
          <tbody>
            @for (p of pruebas(); track p.aceptadoEn) {
              <tr>
                <td>{{ p.resultado.hora }}</td>
                <td>{{ p.resultado.conFoto ? 'Foto subida' : 'Imagen fija' }}</td>
                <td>{{ p.resultado.enviado ? (retenido(p.resultado) ? 'Retenido' : 'Aceptado') : 'No salió' }}</td>
                <td>{{ p.resultado.enviado ? seg(p.resultado.msTotal) : '—' }}</td>
                <td>{{ p.llegoEnS === null ? '—' : p.llegoEnS + ' s' }}</td>
              </tr>
            }
          </tbody>
        </table>
      }
    </section>
  `,
  styles: `
    :host { display: contents; }
    .pw-tarjeta { margin-bottom: var(--space-4); }
    .pw-tarjeta .adm-sub { max-width: 70ch; line-height: 1.5; }
    .pw-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--space-3); margin-top: var(--space-2); }
    .pw-form .adm-field { min-width: 220px; }
    .pw-error { margin-top: var(--space-2); }
    .pw-mal { border-left-color: var(--st-critical); }
    .pw-resultado .adm-alert { margin-bottom: 0; }
    .pw-resultado { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-3); }
    .pw-resultado p { margin: 0; }
    .pw-espera { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
    .pw-reloj { font-size: var(--text-lg, 1.125rem); font-variant-numeric: tabular-nums; }
    .pw-llego { font-size: var(--text-lg, 1.125rem); }
    .pw-historial { margin-top: var(--space-3); }
    .pw-historial caption { text-align: left; padding-bottom: var(--space-1); }
  `,
})
export class PruebaWhatsapp {
  private readonly api = inject(AdminApi);

  protected readonly telefono = signal('');
  protected readonly imagen = signal<ImagenPrueba>('foto');
  protected readonly enviando = signal(false);
  protected readonly error = signal<string | null>(null);
  /** La más nueva primero. */
  protected readonly pruebas = signal<Prueba[]>([]);
  /** Avanza cada segundo mientras se espera que llegue. */
  private readonly ahora = signal(Date.now());

  protected readonly actual = computed(() => this.pruebas()[0] ?? null);
  protected readonly esperando = computed(() => {
    const p = this.actual();
    return !!p && p.resultado.enviado && p.llegoEnS === null;
  });
  protected readonly segundos = computed(() => {
    const p = this.actual();
    return p ? Math.max(0, Math.round((this.ahora() - p.aceptadoEn) / 1000)) : 0;
  });

  private reloj: ReturnType<typeof setInterval> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.pararReloj());
  }

  protected async enviar(): Promise<void> {
    if (this.enviando() || this.esperando()) return;
    const telefono = this.telefono().trim();
    if (!esCelularChileno(telefono)) {
      this.error.set(MENSAJE_TELEFONO_INVALIDO);
      return;
    }
    this.error.set(null);
    this.enviando.set(true);
    try {
      const foto = this.imagen() === 'foto' ? fotoDePrueba(new Date()) : null;
      const resultado = await this.api.probarWhatsApp(telefono, foto);
      const ahora = Date.now();
      this.ahora.set(ahora);
      this.pruebas.update(ps => [{ resultado, aceptadoEn: ahora, llegoEnS: null }, ...ps]);
      if (resultado.enviado) this.arrancarReloj();
    } catch (e) {
      this.error.set(mensajeDeError(e, 'No se pudo mandar la prueba'));
    } finally {
      this.enviando.set(false);
    }
  }

  /** El administrador vio el WhatsApp en su teléfono. */
  protected llego(): void {
    const p = this.actual();
    if (!p || p.llegoEnS !== null) return;
    const llegoEnS = Math.max(0, Math.round((Date.now() - p.aceptadoEn) / 1000));
    this.pruebas.update(([primera, ...resto]) => [{ ...primera, llegoEnS }, ...resto]);
    this.pararReloj();
  }

  protected retenido(r: ResultadoPruebaWhatsApp): boolean {
    return !!r.estadoMeta && r.estadoMeta !== 'accepted';
  }

  protected seg(ms: number): string {
    return `${(ms / 1000).toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
  }

  protected leer(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected leerImagen(evento: Event): ImagenPrueba {
    return (evento.target as HTMLSelectElement).value === 'enlace' ? 'enlace' : 'foto';
  }

  private arrancarReloj(): void {
    this.pararReloj();
    this.reloj = setInterval(() => this.ahora.set(Date.now()), 1000);
  }

  private pararReloj(): void {
    if (this.reloj !== null) clearInterval(this.reloj);
    this.reloj = null;
  }
}

/**
 * Foto de prueba (JPEG en base64, sin el prefijo): cuadritos de colores claros
 * con «Prueba de envío» y la hora, del tamaño de una captura del mapa. null si
 * el navegador no puede dibujar; entonces va la imagen fija.
 */
export function fotoDePrueba(cuando: Date): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = ANCHO_FOTO;
  canvas.height = ALTO_FOTO;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  for (let y = 0; y < ALTO_FOTO; y += CUADRO_PX) {
    for (let x = 0; x < ANCHO_FOTO; x += CUADRO_PX) {
      const tono = () => 170 + Math.floor(Math.random() * 86);
      ctx.fillStyle = `rgb(${tono()}, ${tono()}, ${tono()})`;
      ctx.fillRect(x, y, CUADRO_PX, CUADRO_PX);
    }
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.fillRect(160, 330, 880, 240);
  ctx.fillStyle = '#111827';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 72px Inter, system-ui, sans-serif';
  ctx.fillText('Prueba de envío', ANCHO_FOTO / 2, 410);
  ctx.font = '600 48px Inter, system-ui, sans-serif';
  ctx.fillText(cuando.toLocaleTimeString('es-CL', { hour12: false }), ANCHO_FOTO / 2, 500);
  return canvas.toDataURL('image/jpeg', CALIDAD_FOTO).split(',')[1] ?? null;
}
