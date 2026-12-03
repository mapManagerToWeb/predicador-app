import { colorFuerte } from '../../core/map/colores';
import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { TerritorioService } from '../../core/services/territorio';
import { Profile } from '../../core/services/profile';
import { Toast } from '../../core/services/toast';
import { DraftMarksService } from '../../core/services/map-draft';
import { PracticeDraftService, leerPracticaDatos } from '../../core/services/practice-draft';
import { MODO_PRACTICA } from '../../core/map/modo-practica';
import { estaEnLista, idsDeLista, situacionDe, type EstadoTerritorioPublico, type SituacionTerritorio } from '../../core/map/estado-publico';
import type { Reporte } from '../../core/models/models';
import { WhatsAppService } from '../../core/services/whatsapp';
import { getColorForTerritorio } from './utils/territory-colors';
import { calcularLados, callesDeZonas, leerZonas, serializarZonas, type GeometriaManzana } from '../../core/map/lados';
import { comodidadDeToque } from '../../core/map/geometria';
import { leerBorrador, serializarBorrador, type Borrador } from './utils/borrador';
import { guardarCopia, indexarManzanas, leerCopia, type DatosMapa } from './mapa.datos';
import {
  abrirTerritorio,
  alternarManzana,
  BASE_VACIA,
  baseDesdeEstado,
  envioDeReportes,
  guardarLados,
  hayCambios,
  ladosElegidos,
  ladosDeLaBase,
  enteraEnLaBase,
  rebasar,
  registroDe,
  resumir,
  turnoPorHora,
  type BaseTerritorio,
  type Manzana,
  type ResumenTerritorio,
  type TerritorioSalida,
} from './utils/salida';
import { DIAS_ATRAS, diaElegible, fechaParaMensaje, mediodiaChile } from './utils/dia';
import type { EdicionLados, ModoMarcado, Pregunta } from './mapa.types';
import type { EstadoVista, Toque } from './mapa-vista';

/** Lo que el store usa del mapa (interfaz chica para poder probarlo sin WebGL). */
export interface VistaMapa {
  mostrar(e: EstadoVista): void;
  encuadrar(territorios: number[], animar?: boolean): void;
  mostrarLados(ed: EdicionLados | null, encuadrar?: boolean): void;
  /** `situaciones`: el color que deben tener en la foto los números de estos territorios. */
  capturar(territorios: number[], situaciones?: Map<number, SituacionTerritorio>): Promise<string | null>;
  /** Práctica del tutorial: un aro que late sobre la manzana a tocar (null lo quita). */
  resaltarManzana?(id: string | null): void;
  /** Acerca el mapa a una manzana (la práctica la muestra grande, fácil de tocar). */
  encuadrarManzana?(id: string): void;
  /** Centro del mapa [lng, lat], para elegir un territorio de práctica cercano. */
  centro?(): [number, number];
  /** Lo que tapan la tarjeta del tutorial (arriba) y el panel (abajo, o a la derecha con el teléfono de lado), en px. */
  ajustarMargenes?(m: { arriba?: number; abajo?: number; derecha?: number }): void;
}

export interface ResumenAbierto extends ResumenTerritorio {
  color: string;
  base: BaseTerritorio | null;
}

/** Al abrir un territorio se vuelve a pedir el estado si el que hay tiene más que esto. */
const EDAD_MAXIMA_ESTADO_MS = 15_000;
const INTENTOS_CARGA = 6;
const ESPERA_REINTENTO_MS = 3000;

/**
 * Estado y reglas del mapa de marcado. Un toque en una manzana:
 * - sin territorio abierto, abre su territorio;
 * - en un territorio abierto, la marca o la desmarca (modo "manzana entera"),
 *   o abre sus calles (modo "por calles");
 * - en otro territorio, pregunta si agregarlo a la salida.
 * Nada se borra ni se envía sin preguntar.
 */
@Injectable()
export class MapaStore {
  private readonly http = inject(HttpClient);
  private readonly territorios = inject(TerritorioService);
  private readonly perfil = inject(Profile);
  private readonly toast = inject(Toast);
  private readonly whatsapp = inject(WhatsAppService);
  private readonly borrador = inject(DraftMarksService);
  private readonly borradorPractica = inject(PracticeDraftService);
  private readonly destruccion = inject(DestroyRef);
  /** `/practice`: se practica con el mapa real, pero nada sale del teléfono. */
  readonly modoPractica = inject(MODO_PRACTICA);

  private vista: VistaMapa | null = null;
  private manzanasPorId = new Map<string, Manzana>();
  private manzanasPorTerritorio = new Map<number, Manzana[]>();
  private colores: Record<number, string> = {};
  private restaurado = false;
  /** Último pedido del estado de los territorios (se reusa unos segundos). */
  private refresco: { hora: number; promesa: Promise<boolean> } | null = null;
  private temporizadorBorrador: ReturnType<typeof setTimeout> | null = null;
  /** Lo que se guardaría al vencer el temporizador (y al destruir el store). */
  private pendiente: { datos: Borrador; borrador: unknown; practica: EstadoTerritorioPublico[] } | null = null;

  readonly cargando = signal(true);
  readonly errorCarga = signal(false);
  readonly numeros = signal<number[]>([]);
  readonly estados = signal<Map<number, EstadoTerritorioPublico>>(new Map());
  /**
   * Reportes simulados de `/practice`: se guardan en el almacén de la práctica
   * y se ponen encima del estado real (que nunca se toca).
   */
  private readonly estadosPractica = signal<Map<number, EstadoTerritorioPublico>>(new Map());
  /** Lo último guardado en la práctica, para no reescribirlo (ni renovar sus 7 días) al recargar. */
  private practicaCanonica: string | null = null;

  readonly abiertos = signal<number[]>([]);
  readonly salida = signal<Map<number, TerritorioSalida>>(new Map());
  readonly cargandoTerritorio = signal<number | null>(null);
  readonly modo = signal<ModoMarcado>('manzana');
  readonly edicion = signal<EdicionLados | null>(null);
  readonly predicacion = signal<'mañana' | 'tarde'>(turnoPorHora());
  /** Qué día se predicó: 0 = hoy, 1 = ayer… Se elige al enviar (ADR 0018). */
  readonly diaAtras = signal(0);
  readonly inicioSesion = signal<string | null>(null);
  readonly enviando = signal(false);
  readonly pregunta = signal<Pregunta | null>(null);
  /**
   * Práctica del tutorial: un territorio de ejemplo sin marcas. Lo que se hace
   * no se guarda en el borrador ni se envía, y al terminar todo vuelve a como
   * estaba (incluidos los territorios que el encargado tenía abiertos).
   */
  readonly practicaTutorial = signal(false);
  private antesDePracticar: {
    abiertos: number[];
    salida: Map<number, TerritorioSalida>;
    modo: ModoMarcado;
    predicacion: 'mañana' | 'tarde';
    inicioSesion: string | null;
  } | null = null;

  readonly resumenes = computed<ResumenAbierto[]>(() => {
    const salida = this.salida();
    return this.abiertos()
      .filter(n => salida.has(n))
      .map(n => ({
        ...resumir(salida.get(n)!, this.total(n)),
        color: this.colorDe(n),
        base: salida.get(n)!.base,
      }));
  });
  readonly hayCambios = computed(() => this.resumenes().some(r => r.cambios));

  /** Manzanas de la vuelta en curso de cada territorio (para los que no están abiertos). */
  private readonly predicadas = computed(() => {
    const ids = new Set<string>();
    for (const e of this.estados().values()) {
      const lista = idsDeLista(e.manzanasIds);
      for (const m of this.manzanasPorTerritorio.get(e.territorio) ?? []) {
        if (estaEnLista(lista, m.id, m.mid)) ids.add(m.id);
      }
    }
    return ids;
  });

  readonly estadoVista = computed<EstadoVista>(() => {
    const abiertos = new Set(this.abiertos());
    const marcadas = new Set<string>();
    const zonas: EstadoVista['zonas']['features'] = [];
    const calles: EstadoVista['calles']['features'] = [];
    const geometriaDe = (id: string) => this.manzanasPorId.get(id)?.geometria;
    const agregar = (territorio: number, lista: ReturnType<typeof leerZonas>) => {
      const color = this.colorDe(territorio);
      for (const z of lista) zonas.push({ type: 'Feature', geometry: z.geometria, properties: { territorio, color } });
      for (const puntos of callesDeZonas(lista, geometriaDe)) {
        calles.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: puntos }, properties: { territorio, color } });
      }
    };
    for (const id of this.predicadas()) {
      if (!abiertos.has(this.manzanasPorId.get(id)?.territorio ?? -1)) marcadas.add(id);
    }
    for (const e of this.estados().values()) {
      if (abiertos.has(e.territorio) || !e.geometriaParcial) continue;
      agregar(e.territorio, leerZonas(e.geometriaParcial, e.puntosParciales ?? null));
    }
    for (const t of this.salida().values()) {
      if (!abiertos.has(t.numero)) continue;
      for (const id of t.marcadas) marcadas.add(id);
      agregar(t.numero, t.zonas);
    }
    return {
      abiertos: [...abiertos],
      marcadas,
      zonas: { type: 'FeatureCollection', features: zonas },
      calles: { type: 'FeatureCollection', features: calles },
      editando: this.edicion()?.manzanaId ?? null,
      situaciones: this.situaciones(),
    };
  });

  /** Cómo va cada territorio según su último reporte (color del cuadrito de su número). */
  readonly situaciones = computed(() => {
    const s = new Map<number, SituacionTerritorio>();
    for (const e of this.estados().values()) s.set(e.territorio, situacionDe(e));
    return s;
  });

  constructor() {
    // Borrador: lo marcado sin enviar sobrevive a recargas y cierres del navegador.
    // En `/practice` va a su propio almacén (con los reportes simulados) y se
    // borra solo a los 7 días.
    effect(() => {
      const datos = this.datosBorrador();
      const practica = this.modoPractica ? [...this.estadosPractica().values()] : [];
      const borrador = datos.territorios.length > 0 ? serializarBorrador(datos, 0) : null;
      const canonico = this.modoPractica ? JSON.stringify({ borrador, estados: practica }) : '';
      const enPracticaTutorial = this.practicaTutorial();
      untracked(() => {
        if (!this.restaurado || enPracticaTutorial) return;
        if (this.modoPractica) {
          if (canonico === this.practicaCanonica) return;
          this.practicaCanonica = canonico;
        }
        if (this.temporizadorBorrador) clearTimeout(this.temporizadorBorrador);
        this.pendiente = { datos, borrador, practica };
        this.temporizadorBorrador = setTimeout(() => {
          this.temporizadorBorrador = null;
          this.persistirBorrador();
        }, 300);
      });
    });

    // Al salir de la pantalla no se pierde lo marcado en los últimos 300 ms:
    // se guarda ya, en vez de dejar el temporizador pendiente.
    this.destruccion.onDestroy(() => {
      if (this.temporizadorBorrador) clearTimeout(this.temporizadorBorrador);
      this.temporizadorBorrador = null;
      this.persistirBorrador();
    });
  }

  /** Guarda lo que dejó el temporizador (o la salida de la pantalla). */
  private persistirBorrador(): void {
    const pendiente = this.pendiente;
    this.pendiente = null;
    if (!pendiente) return;
    const { datos, borrador, practica } = pendiente;
    if (this.modoPractica) {
      if (!borrador && practica.length === 0) this.borradorPractica.clear();
      else this.borradorPractica.guardar({ borrador, estados: practica });
    } else if (!borrador) {
      this.borrador.clear();
    } else {
      this.borrador.guardar(serializarBorrador(datos));
    }
  }

  /** Lo que se guarda como borrador (en la práctica, sin dueño: es de quien practica). */
  private datosBorrador(): Borrador {
    return {
      abiertos: this.abiertos(),
      territorios: [...this.salida().values()],
      predicacion: this.predicacion(),
      inicioSesion: this.inicioSesion(),
      dueno: this.modoPractica ? null : this.dueno(),
    };
  }

  conectar(vista: VistaMapa): void {
    this.vista = vista;
  }

  // ── Datos ──

  manzanas(): Manzana[] {
    return [...this.manzanasPorId.values()];
  }

  manzana(id: string): Manzana | undefined {
    return this.manzanasPorId.get(id);
  }

  /** Color para pintar el territorio (los muy claros, reforzados: `colorFuerte`). */
  colorDe(territorio: number): string {
    return colorFuerte(this.colores[territorio] ?? getColorForTerritorio(territorio, null));
  }

  total(territorio: number): number {
    return this.manzanasPorTerritorio.get(territorio)?.length ?? 0;
  }

  /**
   * Carga manzanas, colores y el estado de cada territorio (con reintentos:
   * tras un reinicio del servidor los servicios tardan en estar listos). Sin
   * red usa la última copia guardada en el teléfono.
   */
  async cargar(): Promise<boolean> {
    this.cargando.set(true);
    this.errorCarga.set(false);
    try {
      let datos: DatosMapa | null = null;
      let deLaRed = false;
      for (let intento = 1; intento <= INTENTOS_CARGA && !datos; intento++) {
        try {
          datos = await this.descargar();
          deLaRed = true;
          this.refresco = { hora: Date.now(), promesa: Promise.resolve(true) };
          guardarCopia(datos);
        } catch (e) {
          const copia = leerCopia();
          if (copia) {
            datos = copia;
            this.toast.show('Sin conexión: se muestra la última copia guardada', 4000, 'warning');
          } else if (intento === INTENTOS_CARGA || (e instanceof HttpErrorResponse && e.status === 401)) {
            throw e;
          } else {
            await new Promise(r => setTimeout(r, ESPERA_REINTENTO_MS));
          }
        }
      }
      this.procesar(datos!);
      this.restaurarBorrador(deLaRed);
      return true;
    } catch {
      this.errorCarga.set(true);
      return false;
    } finally {
      this.cargando.set(false);
    }
  }

  private async descargar(): Promise<DatosMapa> {
    const [geojson, colores, estados] = await Promise.all([
      this.territorios.getAllGeoJson(),
      this.territorios.getColores(),
      firstValueFrom(
        this.http.get<EstadoTerritorioPublico[]>(`${environment.apiUrl}/reports/public/estado`, {
          headers: new HttpHeaders({ 'ngsw-bypass': 'true' }),
        }),
      ),
    ]);
    return { geojson, colores, estados };
  }

  private procesar(datos: DatosMapa): void {
    const { porId, porTerritorio, colores } = indexarManzanas(datos);
    this.colores = colores;
    this.manzanasPorId = porId;
    this.manzanasPorTerritorio = porTerritorio;
    this.numeros.set([...porTerritorio.keys()].sort((a, b) => a - b));
    this.estados.set(this.conPractica(new Map((datos.estados ?? []).map(e => [e.territorio, e]))));
  }

  /** El estado real, con los reportes simulados de `/practice` encima. */
  private conPractica(estados: Map<number, EstadoTerritorioPublico>): Map<number, EstadoTerritorioPublico> {
    if (this.estadosPractica().size === 0) return estados;
    const nuevos = new Map(estados);
    for (const [numero, estado] of this.estadosPractica()) nuevos.set(numero, estado);
    return nuevos;
  }

  /** Quién tiene la sesión: el borrador queda a su nombre. */
  private dueno(): string | null {
    const p = this.perfil.currentUser();
    return p?.encargadoId != null ? String(p.encargadoId) : (p?.telefono ?? null);
  }

  private restaurarBorrador(estadoAlDia: boolean): void {
    let b: Borrador | null;
    if (this.modoPractica) {
      const guardada = leerPracticaDatos(this.borradorPractica.cargar());
      this.estadosPractica.set(new Map(guardada.estados.map(e => [e.territorio, e])));
      this.estados.set(this.conPractica(this.estados()));
      b = leerBorrador(guardada.borrador);
    } else {
      b = leerBorrador(this.borrador.cargar());
    }
    if (b && !this.modoPractica) {
      // Lo dejó marcado otra persona (su sesión venció y entró alguien más): no se hereda.
      const dueno = this.dueno();
      if (b.dueno && dueno && b.dueno !== dueno) {
        this.borrador.clear();
        b = null;
      }
    }
    if (b) {
      // Lo marcado se pone sobre el estado actual de cada territorio: el
      // borrador puede ser de días (otro hermano reportó, se cerró el ciclo).
      // Con la copia sin red no se toca: puede ser más vieja que el borrador.
      const existentes = b.territorios
        .filter(t => this.manzanasPorTerritorio.has(t.numero))
        .map(t => (estadoAlDia || !t.base ? rebasar(t, this.baseActual(t.numero), id => this.manzanasPorId.get(id)) : t));
      this.salida.set(new Map(existentes.map(t => [t.numero, t])));
      this.abiertos.set(b.abiertos.filter(n => this.manzanasPorTerritorio.has(n)));
      if (existentes.some(hayCambios)) {
        this.predicacion.set(b.predicacion);
        this.inicioSesion.set(b.inicioSesion);
      }
    }
    // Al recargar no se reescribe la práctica: así sus 7 días cuentan desde el
    // último cambio de verdad y no desde la última visita.
    if (this.modoPractica) this.practicaCanonica = this.canonicoPractica();
    this.restaurado = true;
  }

  /** Serialización estable de la práctica (sin `savedAt`) para detectar cambios reales. */
  private canonicoPractica(): string {
    const datos = this.datosBorrador();
    const borrador = datos.territorios.length > 0 ? serializarBorrador(datos, 0) : null;
    return JSON.stringify({ borrador, estados: [...this.estadosPractica().values()] });
  }

  /** Lo predicado del territorio según el último estado descargado. */
  private baseActual(numero: number): BaseTerritorio {
    return baseDesdeEstado(this.estados().get(numero), this.manzanasPorTerritorio.get(numero) ?? []);
  }

  /** Qué dice el último reporte del territorio (con el estado recién pedido si se puede). */
  private async cargarBase(numero: number): Promise<BaseTerritorio> {
    await this.refrescarEstados(EDAD_MAXIMA_ESTADO_MS);
    return this.baseActual(numero);
  }

  /**
   * Vuelve a pedir el estado de los territorios (el mismo del visor; 14 kB)
   * si el que hay es más viejo que `edadMaximaMs`. Sin red se queda con el
   * que tenía. Devuelve si quedó al día.
   */
  private refrescarEstados(edadMaximaMs: number): Promise<boolean> {
    if (this.refresco && Date.now() - this.refresco.hora < edadMaximaMs) return this.refresco.promesa;
    const promesa = firstValueFrom(
      this.http.get<EstadoTerritorioPublico[]>(`${environment.apiUrl}/reports/public/estado`, {
        headers: new HttpHeaders({ 'ngsw-bypass': 'true' }),
        // Sin caché del navegador (el servidor permite 60 s): se quiere el estado de ahora.
        params: { al: Date.now() },
      }),
    ).then(
      estados => {
        this.estados.set(this.conPractica(new Map((estados ?? []).map(e => [e.territorio, e]))));
        return true;
      },
      () => {
        this.refresco = null;
        return false;
      },
    );
    this.refresco = { hora: Date.now(), promesa };
    return promesa;
  }

  // ── Territorios ──

  /** Abre un territorio para marcar (o lo encuadra si ya estaba abierto). */
  async abrir(numero: number): Promise<void> {
    if (this.avisarPractica()) return;
    if (!this.manzanasPorTerritorio.has(numero)) {
      this.toast.show(`No existe el territorio ${numero}`, 3000, 'warning');
      return;
    }
    if (this.abiertos().includes(numero)) {
      this.vista?.encuadrar([numero]);
      return;
    }
    this.abiertos.update(a => [...a, numero]);
    this.vista?.encuadrar(this.abiertos());
    if (this.salida().has(numero)) return;
    this.cargandoTerritorio.set(numero);
    try {
      const base = await this.cargarBase(numero);
      if (!this.abiertos().includes(numero)) return;
      this.salida.update(s => new Map(s).set(numero, abrirTerritorio(numero, base)));
    } finally {
      this.cargandoTerritorio.set(null);
    }
  }

  /** Abre los territorios escritos en el buscador ("71" o "71, 72"). */
  async buscar(texto: string): Promise<void> {
    const numeros = [...new Set((texto.match(/\d+/g) ?? []).map(Number))];
    for (const n of numeros) await this.abrir(n);
  }

  /** Cierra un territorio; si tiene algo sin enviar, pregunta antes. */
  cerrar(numero: number): void {
    if (this.avisarPractica()) return;
    const t = this.salida().get(numero);
    if (t && hayCambios(t)) {
      this.pregunta.set({
        titulo: `¿Descartar lo marcado en el territorio ${numero}?`,
        texto: 'Todavía no lo enviaste. Si cierras el territorio, se pierde.',
        si: 'Descartar',
        no: 'Seguir marcando',
        peligro: true,
        alConfirmar: () => this.quitar(numero),
      });
      return;
    }
    this.quitar(numero);
  }

  private quitar(numero: number): void {
    if (this.edicion()?.territorio === numero) this.cancelarLados();
    this.abiertos.update(a => a.filter(n => n !== numero));
    this.salida.update(s => {
      const nueva = new Map(s);
      nueva.delete(numero);
      return nueva;
    });
    if (this.abiertos().length === 0) {
      this.modo.set('manzana');
      this.inicioSesion.set(null);
    }
  }

  private proponerAgregar(numero: number): void {
    const abiertos = this.abiertos().join(', ');
    this.pregunta.set({
      titulo: `¿Agregar el territorio ${numero}?`,
      texto: `Tienes abierto el ${abiertos}. Si lo agregas, se marcan y se envían juntos.`,
      si: `Agregar el ${numero}`,
      no: 'No',
      alConfirmar: () => void this.abrir(numero),
    });
  }

  // ── Práctica del tutorial ──

  private avisarPractica(): boolean {
    if (this.practicaTutorial()) this.toast.show('Estás en la práctica: sigue los pasos del tutorial', 2500);
    return this.practicaTutorial();
  }

  /**
   * Territorio y manzana para practicar: el territorio de la manzana más
   * cercana al centro del mapa (uno que el encargado reconoce) y, dentro de
   * él, la manzana grande y compacta más fácil de tocar (no una franja larga).
   */
  sugerirPractica(): { territorio: number; manzana: string } | null {
    const centro = this.vista?.centro?.();
    let cercana: Manzana | undefined;
    let mejor = Infinity;
    for (const m of this.manzanasPorId.values()) {
      if (!centro) {
        cercana = m;
        break;
      }
      const [x, y] = primerPunto(m.geometria);
      const d = (x - centro[0]) ** 2 + (y - centro[1]) ** 2;
      if (d < mejor) {
        mejor = d;
        cercana = m;
      }
    }
    if (!cercana) return null;
    const delTerritorio = this.manzanasPorTerritorio.get(cercana.territorio) ?? [cercana];
    const comoda = delTerritorio.reduce(
      (a, b) => (comodidadDeToque(b.geometria) > comodidadDeToque(a.geometria) ? b : a),
      delTerritorio[0],
    );
    return { territorio: cercana.territorio, manzana: comoda.id };
  }

  iniciarPractica(territorio: number): void {
    if (this.practicaTutorial() || !this.manzanasPorTerritorio.has(territorio)) return;
    if (this.edicion()) this.cerrarLados();
    this.pregunta.set(null);
    this.antesDePracticar = {
      abiertos: this.abiertos(),
      salida: this.salida(),
      modo: this.modo(),
      predicacion: this.predicacion(),
      inicioSesion: this.inicioSesion(),
    };
    this.practicaTutorial.set(true);
    this.abiertos.set([territorio]);
    this.salida.set(new Map([[territorio, abrirTerritorio(territorio, BASE_VACIA)]]));
    this.modo.set('manzana');
  }

  terminarPractica(): void {
    if (!this.practicaTutorial()) return;
    this.cerrarLados();
    this.vista?.resaltarManzana?.(null);
    const antes = this.antesDePracticar!;
    this.abiertos.set(antes.abiertos);
    this.salida.set(antes.salida);
    this.modo.set(antes.modo);
    this.predicacion.set(antes.predicacion);
    this.inicioSesion.set(antes.inicioSesion);
    this.antesDePracticar = null;
    this.practicaTutorial.set(false);
    if (antes.abiertos.length) this.vista?.encuadrar(antes.abiertos);
  }

  resaltarManzana(id: string | null): void {
    this.vista?.resaltarManzana?.(id);
  }

  encuadrarManzana(id: string): void {
    this.vista?.encuadrarManzana?.(id);
  }

  ajustarMargenes(m: { arriba?: number; abajo?: number; derecha?: number }): void {
    this.vista?.ajustarMargenes?.(m);
  }

  // ── Marcado ──

  /** Qué hacer con un toque en el mapa (ver la descripción de la clase). */
  tocar(t: Toque): void {
    if (this.enviando() || this.pregunta()) return;
    const porCalles = this.modo() === 'calles';
    const id = t.manzana ?? (porCalles ? t.cercana : null);
    const m = id ? this.manzanasPorId.get(id) : undefined;
    if (!m) return;

    if (this.abiertos().length === 0) {
      void this.abrir(m.territorio);
      return;
    }
    if (!this.abiertos().includes(m.territorio)) {
      if (!this.avisarPractica()) this.proponerAgregar(m.territorio);
      return;
    }
    if (this.cargandoTerritorio() === m.territorio || !this.salida().has(m.territorio)) return;

    if (porCalles) {
      const ed = this.edicion();
      if (ed?.manzanaId === m.id) return;
      if (ed) this.guardarLados(false);
      this.abrirLados(m);
      return;
    }
    const antes = this.salida().get(m.territorio)!;
    if (antes.marcadas.includes(m.id) && enteraEnLaBase(antes, m.id)) {
      this.avisarYaReportada(m, antes);
      return;
    }
    this.actualizar(m.territorio, t => alternarManzana(t, m));
    const marcada = this.salida().get(m.territorio)!.marcadas.includes(m.id);
    if (!marcada && antes.marcadas.includes(m.id)) this.toast.show(`Manzana ${m.nombre} desmarcada`, 1500);
  }

  /**
   * Lo que ya llegó en un reporte enviado no se deshace desde el mapa: se
   * corrige desde el panel de administración (queda registrado).
   */
  private avisarYaReportada(m: Manzana, t: TerritorioSalida): void {
    const fecha = t.base?.fecha ? ` el ${new Date(t.base.fecha).toLocaleDateString('es-CL', { day: 'numeric', month: 'long' })}` : '';
    this.toast.show(`La manzana ${m.nombre} ya se reportó${fecha}. Si fue un error, avisa al administrador.`, 4000, 'warning');
  }

  cambiarModo(modo: ModoMarcado): void {
    if (this.modo() === modo) return;
    if (this.edicion()) this.guardarLados(false);
    this.modo.set(modo);
  }

  private abrirLados(m: Manzana): void {
    const lados = calcularLados(m.geometria);
    if (lados.length === 0) {
      this.toast.show('No se pudieron calcular las calles de esta manzana', 3000, 'warning');
      return;
    }
    const t = this.salida().get(m.territorio)!;
    if (enteraEnLaBase(t, m.id)) {
      this.avisarYaReportada(m, t);
      return;
    }
    const ed: EdicionLados = {
      manzanaId: m.id,
      nombre: m.nombre,
      territorio: m.territorio,
      color: this.colorDe(m.territorio),
      geometria: m.geometria,
      lados,
      seleccion: ladosElegidos(t, m.id, lados.length),
      bloqueados: ladosDeLaBase(t, m.id, lados.length),
    };
    this.edicion.set(ed);
    this.vista?.mostrarLados(ed, true);
  }

  tocarLado(indice: number): void {
    const ed = this.edicion();
    if (!ed) return;
    if (ed.bloqueados.includes(indice)) {
      this.toast.show('Esa calle ya se reportó. Si fue un error, avisa al administrador.', 3500, 'warning');
      return;
    }
    const seleccion = ed.seleccion.includes(indice)
      ? ed.seleccion.filter(i => i !== indice)
      : [...ed.seleccion, indice].sort((a, b) => a - b);
    const nueva = { ...ed, seleccion };
    this.edicion.set(nueva);
    this.vista?.mostrarLados(nueva);
  }

  /** "Listo": guarda las calles elegidas de la manzana abierta. */
  guardarLados(avisar = true): void {
    const ed = this.edicion();
    const m = ed ? this.manzanasPorId.get(ed.manzanaId) : undefined;
    if (!ed || !m) return;
    this.actualizar(ed.territorio, t => guardarLados(t, m, ed.seleccion, ed.lados.length));
    this.cerrarLados();
    if (!avisar) return;
    if (ed.seleccion.length === 0) this.toast.show(`Manzana ${ed.nombre} sin marcar`, 2000);
    else if (ed.seleccion.length >= ed.lados.length) this.toast.show(`Manzana ${ed.nombre} completa`, 2000, 'success');
    else this.toast.show(`Manzana ${ed.nombre}: ${ed.seleccion.length} de ${ed.lados.length} calles`, 2000, 'success');
  }

  cancelarLados(): void {
    this.cerrarLados();
  }

  todaLaManzana(): void {
    const ed = this.edicion();
    if (!ed) return;
    this.edicion.set({ ...ed, seleccion: ed.lados.map(l => l.indice) });
    this.guardarLados();
  }

  private cerrarLados(): void {
    this.edicion.set(null);
    this.vista?.mostrarLados(null);
  }

  private actualizar(numero: number, cambio: (t: TerritorioSalida) => TerritorioSalida): void {
    this.salida.update(s => {
      const t = s.get(numero);
      return t ? new Map(s).set(numero, cambio(t)) : s;
    });
    if (!this.practicaTutorial() && !this.inicioSesion() && this.hayCambios()) this.inicioSesion.set(new Date().toISOString());
  }

  // ── Envío ──

  /** Muestra el resumen y pide confirmar antes de enviar. */
  pedirEnvio(): void {
    if (this.enviando()) return;
    if (this.practicaTutorial()) {
      this.toast.show('Es una práctica: no se envía nada', 2500);
      return;
    }
    if (this.edicion()) this.guardarLados(false);
    const conCambios = this.resumenes().filter(r => r.cambios);
    if (conCambios.length === 0) {
      this.toast.show('No hay cambios para enviar', 2500);
      return;
    }
    if (!this.modoPractica && !this.perfil.currentUser()) {
      this.toast.show('No hay perfil configurado', 3000, 'error');
      return;
    }
    this.diaAtras.set(0);
    this.pregunta.set({
      titulo: '¿Enviar el reporte?',
      cuando: true,
      detalle: conCambios.map(r => {
        const calles = r.porCalles ? ` y ${r.porCalles} por calles` : '';
        return `Territorio ${r.numero}: ${r.enteras} de ${r.total} manzanas${calles}${r.completo ? ' — ¡completo!' : ''}`;
      }),
      si: 'Enviar',
      no: 'Volver',
      alConfirmar: () => void this.enviar(conCambios),
    });
  }

  responder(si: boolean): void {
    const p = this.pregunta();
    this.pregunta.set(null);
    if (si) p?.alConfirmar();
  }

  /**
   * Guarda y envía. Primero se guarda (si falla, no se envía nada); si el
   * WhatsApp no sale, se borra lo guardado para que no quede un reporte sin
   * aviso al grupo.
   */
  private async enviar(resumenes: ResumenAbierto[]): Promise<void> {
    if (this.modoPractica) {
      this.enviarEnPractica(resumenes);
      return;
    }
    const perfil = this.perfil.currentUser();
    if (!perfil || this.enviando()) return;
    this.enviando.set(true);
    let guardados: Reporte[] = [];
    let confirmado = false;
    try {
      await this.ponerSobreElEstadoActual(resumenes.map(r => r.numero));
      const numeros = resumenes.map(r => r.numero);
      const locales = this.resumenes().filter(r => numeros.includes(r.numero) && r.cambios);
      if (locales.length === 0) {
        this.toast.show('Otro hermano ya reportó eso mismo: no quedó nada nuevo que enviar', 4000, 'info');
        return;
      }
      // En la foto, cada número ya con el color que tendrá con este reporte
      // (verde si quedó completo): antes salía con el color de antes de enviar.
      const situacionesFoto = new Map(locales.map(r => [r.numero, r.completo ? 'completado' : 'en-curso'] as const));
      const captura = (await this.vista?.capturar(numeros, situacionesFoto)) ?? null;
      const dia = diaElegible(Math.min(Math.max(this.diaAtras(), 0), DIAS_ATRAS));
      const cuando = { fechaPredicacion: dia.iso, turno: this.predicacion() };
      const registros = locales.map(r =>
        registroDe(this.salida().get(r.numero)!, r.total, perfil, this.inicioSesion(), new Date(), cuando),
      );
      guardados = await this.territorios.crearReportes(registros);
      // El servidor suma la salida al estado del territorio (ADR 0013): el
      // mensaje dice cómo quedó de verdad (p. ej. completo con marcas de otro).
      const envio = envioDeReportes(guardados);
      const respuesta = await this.whatsapp.sendReport({
        encargadoNombre: perfil.name,
        encargadoApellido: perfil.lastName,
        fechaRegistro: fechaParaMensaje(dia.iso),
        predicacion: this.predicacion(),
        territorios: envio.territorios,
        screenshotBase64: captura,
        destinationNumber: perfil.telefono || null,
        reporteIds: guardados.map(r => r.id).filter(id => id > 0),
      });
      // Lo guardado nunca se borra por el WhatsApp, ni cuando Meta dice que
      // falló: el reporte es el registro oficial y el encargado puede
      // reenviar el WhatsApp desde el panel. Antes se intentaba borrar, el
      // servidor lo rechazaba sin que se notara y el hermano, que leía «no se
      // guardó», lo enviaba otra vez: quedaba duplicado.
      confirmado = true;
      this.despuesDeEnviar(guardados);
      if (respuesta.estado === 'enviado') this.toast.show('Reporte enviado', 4000, 'sent', 'Te lo enviamos por WhatsApp');
      else if (respuesta.estado === 'fallo') this.avisarGuardadoSinWhatsApp();
      else this.avisarGuardadoSinConfirmar();
    } catch (error) {
      if (guardados.length > 0 && !confirmado) {
        // El reporte ya está guardado: no se borra por un error de conexión.
        this.despuesDeEnviar(guardados);
        this.avisarGuardadoSinConfirmar();
      } else if (!confirmado) {
        const caido = error instanceof HttpErrorResponse && (error.status === 0 || error.status >= 500);
        this.toast.show(
          caido ? 'Sin conexión con el servidor. Tus marcas siguen guardadas en el teléfono; intenta de nuevo.' : 'No se pudo guardar el reporte',
          5000,
          'error',
        );
      }
    } finally {
      this.enviando.set(false);
    }
  }

  /**
   * En `/practice` el reporte no sale del teléfono: se guarda como estado
   * simulado (el número cambia de color como si se hubiera reportado) y se
   * cierra el territorio. Nada viaja a la base ni a WhatsApp.
   */
  private enviarEnPractica(resumenes: ResumenAbierto[]): void {
    const numeros = resumenes.map(r => r.numero);
    // El día elegido en la confirmación también cuenta en la práctica: se
    // guarda el mediodía de Chile de ese día, igual que el servidor.
    const dia = diaElegible(Math.min(Math.max(this.diaAtras(), 0), DIAS_ATRAS));
    const trabajo = mediodiaChile(dia.iso);
    const previos = this.estadosPractica();
    const nuevos = new Map(previos);
    for (const n of numeros) {
      const t = this.salida().get(n);
      if (!t) continue;
      const r = resumir(t, this.total(n));
      const { geometriaParcial, puntosParciales } = serializarZonas(t.zonas);
      nuevos.set(n, {
        territorio: n,
        ultimoTrabajo: trabajo,
        ultimoCompletado: r.completo ? trabajo : (previos.get(n)?.ultimoCompletado ?? null),
        estado: r.completo ? 'completed' : 'incomplete',
        manzanasMarcadas: r.enteras + r.porCalles,
        totalManzanas: r.total,
        manzanasIds: t.marcadas.join(','),
        geometriaParcial,
        puntosParciales,
      });
    }
    this.estadosPractica.set(nuevos);
    this.estados.set(this.conPractica(this.estados()));
    for (const n of numeros) this.quitar(n);
    this.inicioSesion.set(null);
    this.toast.show('Práctica: reporte simulado. No se envió nada.', 4500, 'success', 'Tus marcas viven solo en este teléfono');
  }

  /** Meta dijo que el WhatsApp no salió; el reporte sí quedó guardado. */
  private avisarGuardadoSinWhatsApp(): void {
    this.toast.show(
      'Reporte guardado',
      8000,
      'warning',
      'Pero el WhatsApp no salió. No lo envíes de nuevo: avísale al encargado y él lo reenvía desde el panel.',
    );
  }

  private avisarGuardadoSinConfirmar(): void {
    this.toast.show(
      'Reporte guardado',
      8000,
      'sent',
      'Con poca señal no pudimos confirmar el WhatsApp. No lo envíes de nuevo: si no te llega, el encargado lo reenvía desde el panel.',
    );
  }


  /**
   * Justo antes de enviar: pide el estado de ahora y pone lo marcado encima
   * (otro hermano pudo reportar el territorio mientras tanto). Sin red se
   * envía igual: el servidor también suma.
   */
  private async ponerSobreElEstadoActual(numeros: number[]): Promise<void> {
    if (!(await this.refrescarEstados(0))) return;
    this.salida.update(s => {
      const nueva = new Map(s);
      for (const n of numeros) {
        const t = s.get(n);
        if (t) nueva.set(n, rebasar(t, this.baseActual(n), id => this.manzanasPorId.get(id)));
      }
      return nueva;
    });
  }

  /** Lo que guardó el servidor pasa a ser el estado del territorio, y se cierra. */
  private despuesDeEnviar(guardados: Reporte[]): void {
    this.estados.update(estados => {
      const nuevos = new Map(estados);
      for (const r of guardados) {
        const completo = r.estado === 'completed';
        const fecha = r.fecha || r.sessionTime;
        nuevos.set(r.territorioNumero, {
          territorio: r.territorioNumero,
          ultimoTrabajo: fecha,
          ultimoCompletado: completo ? fecha : estados.get(r.territorioNumero)?.ultimoCompletado ?? null,
          estado: r.estado,
          manzanasMarcadas: r.manzanasMarcadas,
          totalManzanas: r.totalManzanas,
          manzanasIds: r.manzanasIds,
          geometriaParcial: r.geometriaParcial,
          puntosParciales: r.puntosParciales,
        });
      }
      return nuevos;
    });
    for (const r of guardados) this.quitar(r.territorioNumero);
    this.inicioSesion.set(null);
  }
}

function primerPunto(g: GeometriaManzana): number[] {
  return g.type === 'Polygon' ? g.coordinates[0][0] : g.coordinates[0][0][0];
}
