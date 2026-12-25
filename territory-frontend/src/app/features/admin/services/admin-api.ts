import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type {
  EstadoCapacitacion,
  CicloAdmin,
  CorreccionRequest,
  EstadoTerritorioAdmin,
  CalidadDatos,
  EncargadoAdmin,
  EncargadoRequest,
  EnvioWhatsApp,
  EstadoSistema,
  ManzanaGuardada,
  ManzanaRequest,
  ManzanasCollection,
  RegistroSalidaRequest,
  ReporteAdmin,
  ResultadoImportacion,
  ResultadoPruebaWhatsApp,
  MensajeEntrante,
  ResultadoMeta,
  CorreccionSalidaRequest,
  ResultadoCorreccionSalida,
  SalidaAdmin,
  SalidaRegistrada,
} from '../admin.models';
import type { FilaLista } from '../utils/lista-hermanos';
import type { EstadoTerritorioPublico } from '../../../core/map/estado-publico';

/**
 * El service worker guarda /api/v1/territories/** para usarlo sin señal
 * (estrategia "freshness": primero pregunta al servidor). El panel tiene que
 * ver siempre el dato vivo, así que todas sus peticiones saltan el SW.
 */
const SIN_SW = new HttpHeaders({ 'ngsw-bypass': 'true' });

/** Cliente HTTP de los endpoints /admin (todos exigen sesión de administrador). */
@Injectable({ providedIn: 'root' })
export class AdminApi {
  private readonly http = inject(HttpClient);
  private readonly territorios = `${environment.apiUrl}/territories`;
  private readonly reportes = `${environment.apiUrl}/reports/admin`;
  private readonly encargados = `${environment.apiUrl}/encargados/admin`;
  private readonly sistema = `${environment.apiUrl}/sistema`;

  // ── Territorios y manzanas ──

  manzanas(): Promise<ManzanasCollection> {
    return this.get<ManzanasCollection>(`${this.territorios}/admin/manzanas`);
  }

  crearManzana(req: ManzanaRequest): Promise<ManzanaGuardada> {
    return this.send(this.http.post<ManzanaGuardada>(`${this.territorios}/admin/manzanas`, req, { headers: SIN_SW }));
  }

  actualizarManzana(id: number, req: ManzanaRequest): Promise<ManzanaGuardada> {
    return this.send(
      this.http.put<ManzanaGuardada>(`${this.territorios}/admin/manzanas/${id}`, req, { headers: SIN_SW }),
    );
  }

  eliminarManzana(id: number): Promise<void> {
    return this.send(this.http.delete<void>(`${this.territorios}/admin/manzanas/${id}`, { headers: SIN_SW }));
  }

  /** Varias manzanas a la vez (todas o ninguna), p. ej. una población demolida. */
  eliminarManzanas(ids: number[]): Promise<{ eliminadas: number }> {
    const params = new HttpParams().set('ids', ids.join(','));
    return this.send(this.http.delete<{ eliminadas: number }>(`${this.territorios}/admin/manzanas`, { params, headers: SIN_SW }));
  }

  repararManzana(id: number): Promise<ManzanaGuardada> {
    return this.send(
      this.http.post<ManzanaGuardada>(`${this.territorios}/admin/manzanas/${id}/reparar`, {}, { headers: SIN_SW }),
    );
  }

  reasignarManzanas(ids: number[], territorio: number): Promise<{ actualizadas: number }> {
    return this.send(
      this.http.post<{ actualizadas: number }>(
        `${this.territorios}/admin/manzanas/reasignar`,
        { ids, territorio },
        { headers: SIN_SW },
      ),
    );
  }

  eliminarTerritorio(numero: number): Promise<{ eliminadas: number }> {
    return this.send(
      this.http.delete<{ eliminadas: number }>(`${this.territorios}/admin/territorios/${numero}`, { headers: SIN_SW }),
    );
  }

  importarManzanas(featureCollection: string): Promise<{ creadas: number; territorios: number[] }> {
    return this.send(
      this.http.post<{ creadas: number; territorios: number[] }>(`${this.territorios}/admin/importar`, featureCollection, {
        headers: SIN_SW.set('Content-Type', 'application/json'),
      }),
    );
  }

  calidad(): Promise<CalidadDatos> {
    return this.get<CalidadDatos>(`${this.territorios}/admin/calidad`);
  }

  /**
   * Colores vigentes. El endpoint público lleva Cache-Control de 10 min para
   * el mapa; el parámetro `v` evita la copia del navegador tras un cambio.
   */
  colores(): Promise<Record<number, string>> {
    return this.get<Record<number, string>>(`${this.territorios}/colors`, new HttpParams().set('v', Date.now()));
  }

  asignarColor(numero: number, color: string): Promise<void> {
    return this.send(this.http.put<void>(`${this.territorios}/${numero}/color`, { color }, { headers: SIN_SW }));
  }

  // ── Reportes ──

  reportesEntre(desde: Date, hasta: Date): Promise<ReporteAdmin[]> {
    const params = new HttpParams().set('desde', desde.toISOString()).set('hasta', hasta.toISOString());
    return this.get<ReporteAdmin[]>(this.reportes, params);
  }

  eliminarReportes(ids: number[]): Promise<{ eliminados: number }> {
    const params = new HttpParams().set('ids', ids.join(','));
    return this.send(this.http.delete<{ eliminados: number }>(this.reportes, { params, headers: SIN_SW }));
  }

  enviosWhatsApp(): Promise<EnvioWhatsApp[]> {
    return this.get<EnvioWhatsApp[]>(`${this.reportes}/whatsapp`);
  }

  /**
   * Manda un WhatsApp de prueba con la plantilla de la app al número elegido
   * y espera la respuesta de Meta (unos 3 s). Nunca se reintenta: cada intento
   * es un mensaje que Meta cobra.
   */
  /** Los WhatsApp que llegaron al número de la app en las últimas horas (solo en memoria del servidor). */
  mensajesEntrantes(): Promise<MensajeEntrante[]> {
    return this.get<MensajeEntrante[]>(`${this.reportes}/whatsapp/entrantes`);
  }

  /** Le pide a Meta que mande al servidor los WhatsApp que lleguen al número de la app. */
  activarEntrantes(origen: string): Promise<ResultadoMeta> {
    return this.send(this.http.post<ResultadoMeta>(`${this.reportes}/whatsapp/entrantes/activar`, { origen }, { headers: SIN_SW }));
  }

  desactivarEntrantes(): Promise<ResultadoMeta> {
    return this.send(this.http.post<ResultadoMeta>(`${this.reportes}/whatsapp/entrantes/desactivar`, {}, { headers: SIN_SW }));
  }

  probarWhatsApp(telefono: string, foto: string | null): Promise<ResultadoPruebaWhatsApp> {
    return this.send(
      this.http.post<ResultadoPruebaWhatsApp>(`${this.reportes}/whatsapp/prueba`, { telefono, foto }, { headers: SIN_SW }),
    );
  }

  /** Cómo va cada territorio en la vuelta actual (el mismo estado público de los mapas). */
  estadoPublico(): Promise<EstadoTerritorioPublico[]> {
    return this.get<EstadoTerritorioPublico[]>(`${environment.apiUrl}/reports/public/estado`);
  }

  /** Territorios que no cuentan en el avance de la vuelta (rurales, los que no se harán en la campaña). */
  async fueraDeMeta(): Promise<number[]> {
    return (await this.get<{ territorios: number[] }>(`${this.reportes}/fuera-de-meta`)).territorios ?? [];
  }

  async setFueraDeMeta(territorios: number[]): Promise<number[]> {
    const r = await this.send(
      this.http.put<{ territorios: number[] }>(`${this.reportes}/fuera-de-meta`, { territorios }, { headers: SIN_SW }),
    );
    return r.territorios ?? [];
  }

  // ── Cómo se ven los mapas ──

  /** Guarda la intensidad de lo predicado en los mapas de los hermanos; devuelve la que quedó. */
  async setOpacidadPredicadas(opacidad: number): Promise<number> {
    const r = await this.send(
      this.http.put<{ opacidadPredicadas: number }>(
        `${this.reportes}/apariencia`,
        { opacidadPredicadas: opacidad },
        { headers: SIN_SW },
      ),
    );
    return r.opacidadPredicadas;
  }

  // ── Capacitación ──

  /** La capacitación en curso y sus reportes de prueba. */
  capacitacion(): Promise<EstadoCapacitacion> {
    return this.get<EstadoCapacitacion>(`${this.reportes}/capacitacion`);
  }

  empezarCapacitacion(): Promise<EstadoCapacitacion> {
    return this.send(this.http.post<EstadoCapacitacion>(`${this.reportes}/capacitacion/empezar`, {}, { headers: SIN_SW }));
  }

  /** Termina la capacitación y borra sus reportes de prueba; devuelve cuántos se borraron. */
  async terminarCapacitacion(): Promise<number> {
    const r = await this.send(
      this.http.post<{ borrados: number }>(`${this.reportes}/capacitacion/terminar`, { borrar: true }, { headers: SIN_SW }),
    );
    return r.borrados ?? 0;
  }

  // ── Ciclos y correcciones ──

  ciclos(): Promise<CicloAdmin[]> {
    return this.get<CicloAdmin[]>(`${this.reportes}/ciclos`);
  }

  /** `desde` ("AAAA-MM-DD"): día en que empieza la vuelta nueva; null = hoy. */
  cerrarCiclo(nota: string | null, desde: string | null = null): Promise<CicloAdmin> {
    return this.send(this.http.post<CicloAdmin>(`${this.reportes}/ciclos/cerrar`, { nota, desde }, { headers: SIN_SW }));
  }

  /** Corrige el día en que empezó la vuelta actual (sin cerrar otro ciclo). */
  cambiarInicioCiclo(desde: string): Promise<{ ciclo: CicloAdmin; enLaVueltaAnterior: number }> {
    return this.send(
      this.http.post<{ ciclo: CicloAdmin; enLaVueltaAnterior: number }>(`${this.reportes}/ciclos/inicio`, { desde }, { headers: SIN_SW }),
    );
  }

  /** Salida que un hermano informó; queda como suya (S-13, reportes). */
  registrarSalida(req: RegistroSalidaRequest): Promise<SalidaRegistrada> {
    return this.send(this.http.post<SalidaRegistrada>(`${this.reportes}/salidas`, req, { headers: SIN_SW }));
  }

  /** Una salida con varios territorios: se guardan todos o ninguno. */
  registrarSalidas(req: RegistroSalidaRequest[]): Promise<SalidaRegistrada[]> {
    return this.send(this.http.post<SalidaRegistrada[]>(`${this.reportes}/salidas/varias`, req, { headers: SIN_SW }));
  }

  /** Número al que llega el WhatsApp de lo que se registra desde el panel ("" = el del servidor). */
  whatsappDestino(): Promise<{ telefono: string }> {
    return this.get<{ telefono: string }>(`${this.reportes}/whatsapp-destino`);
  }

  setWhatsappDestino(telefono: string): Promise<{ telefono: string }> {
    return this.send(this.http.put<{ telefono: string }>(`${this.reportes}/whatsapp-destino`, { telefono }, { headers: SIN_SW }));
  }

  /** Número al que llega una copia de cada reporte de los hermanos ('' = sin copia). */
  whatsappCopia(): Promise<{ telefono: string }> {
    return this.get<{ telefono: string }>(`${this.reportes}/whatsapp-copia`);
  }

  setWhatsappCopia(telefono: string): Promise<{ telefono: string }> {
    return this.send(this.http.put<{ telefono: string }>(`${this.reportes}/whatsapp-copia`, { telefono }, { headers: SIN_SW }));
  }

  /** Estado actual de un territorio; null si nunca se trabajó (204). */
  async estadoTerritorio(numero: number): Promise<EstadoTerritorioAdmin | null> {
    return (await this.get<EstadoTerritorioAdmin | null>(`${this.reportes}/estado/${numero}`)) ?? null;
  }

  corregir(req: CorreccionRequest): Promise<{ id: number }> {
    return this.send(this.http.post<{ id: number }>(`${this.reportes}/correccion`, req, { headers: SIN_SW }));
  }

  /** Un reporte de salida y lo que había antes en su territorio. */
  salida(id: number): Promise<SalidaAdmin> {
    return this.get<SalidaAdmin>(`${this.reportes}/${id}/salida`);
  }

  /** Corrige o anula el reporte de una salida (ADR 0014). */
  corregirSalida(id: number, req: CorreccionSalidaRequest): Promise<ResultadoCorreccionSalida> {
    return this.send(this.http.post<ResultadoCorreccionSalida>(`${this.reportes}/${id}/corregir`, req, { headers: SIN_SW }));
  }

  // ── Encargados y credenciales ──

  listarEncargados(): Promise<EncargadoAdmin[]> {
    return this.get<EncargadoAdmin[]>(this.encargados);
  }

  crearEncargado(req: EncargadoRequest): Promise<EncargadoAdmin> {
    return this.send(this.http.post<EncargadoAdmin>(this.encargados, req, { headers: SIN_SW }));
  }

  actualizarEncargado(id: number, req: EncargadoRequest): Promise<EncargadoAdmin> {
    return this.send(this.http.put<EncargadoAdmin>(`${this.encargados}/${id}`, req, { headers: SIN_SW }));
  }

  eliminarEncargado(id: number): Promise<void> {
    return this.send(this.http.delete<void>(`${this.encargados}/${id}`, { headers: SIN_SW }));
  }

  generarPin(id: number): Promise<{ pin: string }> {
    return this.send(this.http.post<{ pin: string }>(`${this.encargados}/${id}/pin`, {}, { headers: SIN_SW }));
  }

  quitarPin(id: number): Promise<EncargadoAdmin> {
    return this.send(this.http.delete<EncargadoAdmin>(`${this.encargados}/${id}/pin`, { headers: SIN_SW }));
  }

  desbloquearEncargado(id: number): Promise<EncargadoAdmin> {
    return this.send(this.http.post<EncargadoAdmin>(`${this.encargados}/${id}/desbloquear`, {}, { headers: SIN_SW }));
  }

  fusionarEncargados(origenId: number, destinoId: number): Promise<EncargadoAdmin> {
    return this.send(
      this.http.post<EncargadoAdmin>(`${this.encargados}/${origenId}/fusionar/${destinoId}`, {}, { headers: SIN_SW }),
    );
  }

  /** Carga una lista de hermanos; con `simular` solo dice qué pasaría con cada fila. */
  importarEncargados(filas: FilaLista[], simular: boolean): Promise<ResultadoImportacion[]> {
    return this.send(
      this.http.post<ResultadoImportacion[]>(`${this.encargados}/importar`, { filas, simular }, { headers: SIN_SW }),
    );
  }

  configuracion(): Promise<{ registroAbierto: boolean }> {
    return this.get<{ registroAbierto: boolean }>(`${this.encargados}/config`);
  }

  setRegistroAbierto(registroAbierto: boolean): Promise<{ registroAbierto: boolean }> {
    return this.send(
      this.http.put<{ registroAbierto: boolean }>(`${this.encargados}/config`, { registroAbierto }, { headers: SIN_SW }),
    );
  }

  // ── Módulo «Sistema» ──

  /** Vuelve a pedir la contraseña del administrador; el pase queda en una cookie HttpOnly. */
  entrarSistema(clave: string): Promise<void> {
    return this.send(this.http.post<void>(`${this.sistema}/entrar`, { clave }, { headers: SIN_SW }));
  }

  estadoSistema(): Promise<EstadoSistema> {
    return this.get<EstadoSistema>(`${this.sistema}/estado`);
  }

  salirSistema(): Promise<void> {
    return this.send(this.http.post<void>(`${this.sistema}/salir`, {}, { headers: SIN_SW }));
  }

  private get<T>(url: string, params?: HttpParams): Promise<T> {
    return this.send(this.http.get<T>(url, { params, headers: SIN_SW }));
  }

  private send<T>(request: Observable<T>): Promise<T> {
    return firstValueFrom(request);
  }
}

/**
 * Mensaje legible de un error del backend: los endpoints responden
 * ProblemDetail, cuyo `detail` ya viene redactado para el usuario.
 */
export function mensajeDeError(error: unknown, porDefecto = 'No se pudo completar la operación'): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) return 'Servidor no disponible. Revisa la conexión.';
    const cuerpo: unknown = error.error;
    if (cuerpo && typeof cuerpo === 'object') {
      const problema = cuerpo as { detail?: unknown; errors?: { field: string; message: string }[] };
      if (Array.isArray(problema.errors) && problema.errors.length > 0) {
        return problema.errors.map(e => e.message).join('. ');
      }
      if (typeof problema.detail === 'string' && problema.detail.trim()) return problema.detail;
    }
    if (error.status === 403) return 'Tu sesión de administrador no tiene permiso para esto.';
  }
  return porDefecto;
}
