import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';

/** Propiedades de una manzana en el editor (GET /territories/admin/manzanas). */
export interface ManzanaProps {
  id: number;
  territorio: number;
  nombre: string;
  areaM2: number;
  valida: boolean;
}

export type ManzanaGeometry = Polygon | MultiPolygon;
export type ManzanaFeature = Feature<ManzanaGeometry, ManzanaProps> & { id: number };
export type ManzanasCollection = FeatureCollection<ManzanaGeometry, ManzanaProps>;

export interface ManzanaGuardada {
  id: number;
  territorio: number;
  nombre: string;
  areaM2: number;
  valida: boolean;
  solapaCon: number[];
  /** GeoJSON de la geometría, como texto. */
  geometria: string;
}

export interface ManzanaRequest {
  territorio: number;
  nombre: string;
  /** GeoJSON de la geometría como texto; null al editar = conservar la actual. */
  geometria: string | null;
}

export interface CalidadDatos {
  invalidas: number[];
  solapes: { a: number; b: number; areaM2: number }[];
}

export type EstadoReporte = 'completed' | 'incomplete';

/** Reporte compacto (GET /reports/admin). Las fechas son ISO-8601 UTC. */
export interface ReporteAdmin {
  id: number;
  fecha: string;
  inicioSesion: string | null;
  encargadoId: number | null;
  encargadoNombre: string;
  encargadoApellido: string | null;
  territorio: number;
  estado: EstadoReporte | string;
  tipoSesion: string | null;
  totalManzanas: number | null;
  manzanasMarcadas: number | null;
  manzanasIds: string | null;
  tieneParcial: boolean;
  /** salida (encargado desde el mapa), correccion o reinicio (administrador). Falta en respuestas viejas. */
  origen?: 'salida' | 'correccion' | 'reinicio' | string;
  nota?: string | null;
  /** El administrador lo anuló (ADR 0014): queda en el historial pero no cuenta. */
  anuladoEn?: string | null;
  /** Id del reporte que este corrige. */
  reemplazaA?: number | null;
  /** Día en que se predicó, "AAAA-MM-DD" (ADR 0018); falta en reportes anteriores: es el día de `fecha`. */
  fechaPredicacion?: string | null;
  turno?: 'mañana' | 'tarde' | string | null;
}

/** Ciclo de territorios (GET /reports/admin/ciclos); `resumen` es JSON al cerrarse. */
export interface CicloAdmin {
  id: number;
  inicio: string;
  fin: string | null;
  nota: string | null;
  resumen: string | null;
}

/** Estado de un territorio al cerrar un ciclo (elemento del JSON `resumen`). */
export interface ResumenTerritorioCiclo {
  territorio: number;
  estado: string | null;
  manzanasMarcadas: number | null;
  totalManzanas: number | null;
  completado: string[];
  primeraSalida: string | null;
  ultimaSalida: string | null;
  encargados: string[];
}

/** Estado actual de un territorio (GET /reports/admin/estado/{n}). */
export interface EstadoTerritorioAdmin {
  territorio: number;
  fecha: string | null;
  estado: string | null;
  origen: string | null;
  encargado: string | null;
  manzanasIds: string | null;
  geometriaParcial: string | null;
  puntosParciales: string | null;
  totalManzanas: number | null;
}

export interface CorreccionRequest {
  territorio: number;
  manzanasIds: string;
  geometriaParcial: string | null;
  puntosParciales: string | null;
  totalManzanas: number;
  manzanasMarcadas: number;
  nota: string | null;
}

export interface EncargadoAdmin {
  id: number;
  nombre: string;
  apellido: string;
  telefono: string | null;
  avatar: number | null;
  activo: boolean;
  tienePin: boolean;
  pinActualizadoEn: string | null;
  bloqueadoHasta: string | null;
  ultimoAcceso: string | null;
  creadoEn: string | null;
  totalReportes: number;
  ultimoReporte: string | null;
}

export interface EncargadoRequest {
  nombre: string;
  apellido: string;
  telefono: string;
  avatar?: number | null;
  activo?: boolean;
}

export interface EnvioWhatsApp {
  id: string;
  fecha: string | null;
  estado: string | null;
  exito: boolean;
  messageId: string | null;
  error: string | null;
  statusCode: number | null;
  /** hermano (desde la app) / panel («Registrar salida») / copia / reenvio. Vacío en envíos antiguos. */
  tipo?: 'hermano' | 'panel' | 'copia' | 'reenvio' | null;
  encargado?: string | null;
  /** «12 (completo), 14 (3 de 8)». */
  territorios?: string | null;
  /** Día y turno de predicación, como van en el mensaje. */
  dia?: string | null;
  /** Últimos 4 dígitos del número al que fue. */
  destino?: string | null;
  /** Ids de los reportes del envío. */
  reportes?: number[];
}

/**
 * Prueba de envío del panel (POST /reports/admin/whatsapp/prueba): la plantilla
 * de la app a un número elegido, con lo que respondió Meta y cuánto tardó cada
 * paso en el servidor.
 */
export interface ResultadoPruebaWhatsApp {
  /** Meta aceptó el mensaje. */
  enviado: boolean;
  /** «accepted», o «held_for_quality_assessment» si Meta lo retiene para revisar la plantilla. */
  estadoMeta: string | null;
  /** Subir la foto a Meta (0 con la imagen fija). */
  msFoto: number;
  /** Mandar el mensaje hasta que Meta lo aceptó. */
  msMensaje: number;
  msTotal: number;
  /** Últimos 4 dígitos del número. */
  destino: string;
  /** La hora (de Chile) escrita en el mensaje. */
  hora: string;
  conFoto: boolean;
  error: string | null;
}

/** Un WhatsApp que llegó al número de la app (GET /reports/admin/whatsapp/entrantes). */
export interface MensajeEntrante {
  recibido: string;
  /** Número que lo mandó. */
  de: string;
  /** Nombre de perfil, si WhatsApp lo da (p. ej. «Facebook»). */
  nombre: string;
  tipo: string;
  texto: string;
  /** Lo que parece un código de verificación (6 a 8 dígitos), si hay. */
  codigo: string | null;
  /** El mensaje tal como lo mandó Meta, para leer lo que no sea texto. */
  crudo: string;
}

/** Lo que respondió Meta al activar o desactivar la recepción. */
export interface ResultadoMeta {
  ok: boolean;
  detalle: string;
}

/** El reporte de una salida con lo que había antes en el territorio (GET /reports/admin/{id}/salida). */
export interface SalidaAdmin {
  id: number;
  fecha: string;
  encargado: string;
  territorio: number;
  origen: string;
  estado: string | null;
  manzanasIds: string | null;
  geometriaParcial: string | null;
  puntosParciales: string | null;
  totalManzanas: number | null;
  anuladoEn: string | null;
  /** null: no había reportes antes en el territorio. */
  anterior: { estado: string | null; manzanasIds: string | null; geometriaParcial: string | null; puntosParciales: string | null } | null;
  /** Reportes del territorio que vinieron después (se recalculan al corregir). */
  posteriores: number;
  fechaPredicacion?: string | null;
  turno?: string | null;
}

export interface CorreccionSalidaRequest {
  anular: boolean;
  manzanasIds: string | null;
  geometriaParcial: string | null;
  puntosParciales: string | null;
  nota: string | null;
  /** Día y turno corregidos; null = se dejan como estaban. */
  fechaPredicacion?: string | null;
  turno?: string | null;
}

export interface ResultadoCorreccionSalida {
  anulado: number;
  reemplazo: number | null;
  recalculados: number;
  /** Después hubo una corrección o un cierre de ciclo: desde ahí el estado no se tocó. */
  detenido: boolean;
}

// ── Módulo «Sistema» (estado del VPS, solo lectura) ──

export interface ServidorSistema {
  memoriaTotal: number;
  memoriaUsada: number;
  discoTotal: number;
  discoUsado: number;
  /** % de uso de CPU medido en medio segundo, o null si no se pudo leer. */
  cpu: number | null;
  nucleos: number;
  encendidoSegundos: number | null;
}

export interface ContenedorSistema {
  nombre: string;
  imagen: string;
  /** Estado de Docker: running, exited, restarting, paused, created, dead. */
  estado: string;
  /** Texto de Docker, p. ej. "Up 3 hours (healthy)" o "Exited (0) 2 days ago". */
  detalle: string;
  /** Cuándo se creó el contenedor: la última vez que se desplegó ese servicio. */
  creado: string | null;
  memoriaUsada: number | null;
  memoriaLimite: number | null;
  /** Proyecto de Docker Compose (la app es uno; en el servidor puede haber otros). */
  proyecto: string | null;
}

export interface RespaldoSistema {
  fecha: string;
  resultado: 'ok' | 'fallo' | 'en-curso';
  tamano: number | null;
  url: string;
}

export interface EstadoSistema {
  hora: string;
  servidor: ServidorSistema;
  /** null: no se pudo consultar Docker. */
  contenedores: ContenedorSistema[] | null;
  /** null: no se pudo consultar GitHub. */
  respaldos: RespaldoSistema[] | null;
  portainerUrl: string | null;
}

/** Salida que el administrador registra por un hermano (lo nuevo de esa salida; el servidor lo suma). */
export interface RegistroSalidaRequest {
  territorio: number;
  /** Encargado de la lista; null = hermano escrito a mano (sin cuenta). */
  encargadoId: number | null;
  encargadoNombre: string;
  encargadoApellido: string;
  /** "AAAA-MM-DD". */
  fechaPredicacion: string;
  turno: 'mañana' | 'tarde' | null;
  manzanasIds: string;
  geometriaParcial: string | null;
  puntosParciales: string | null;
  totalManzanas: number;
  nota: string | null;
}

/** Lo que devuelve el servidor: cómo quedó el territorio después de la salida. */
export interface SalidaRegistrada {
  id: number;
  territorioNumero: number;
  estado: string;
  manzanasMarcadas: number | null;
  totalManzanas: number | null;
  encargadoNombre: string;
  encargadoApellido: string | null;
  fechaPredicacion: string | null;
  turno: string | null;
}

/** Qué pasa (o pasó) con una fila de la lista de hermanos que se carga. */
export interface ResultadoImportacion {
  fila: number;
  nombre: string;
  apellido: string;
  telefono: string | null;
  resultado: 'crear' | 'existe' | 'error';
  detalle: string;
}

/** Un reporte enviado durante la capacitación (se borra al terminarla). */
export interface PruebaCapacitacion {
  id: number;
  fecha: string;
  territorio: number;
  encargado: string | null;
  estado: string | null;
  origen: string | null;
}

/** Modo capacitación: lo enviado desde que empezó es de prueba. */
export interface EstadoCapacitacion {
  activa: boolean;
  desde: string | null;
  pruebas: PruebaCapacitacion[];
}
