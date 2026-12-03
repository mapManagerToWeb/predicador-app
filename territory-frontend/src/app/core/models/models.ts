export interface UserProfile {
  name: string;
  lastName: string;
  avatar: number;
  telefono?: string;
  encargadoId?: number;
}

/** 'reiniciado': reporte de reinicio al cerrar un ciclo desde el panel (ADR 0011). */
export type EstadoReporte = 'completed' | 'incomplete' | 'reiniciado';
export type TipoSesion = 'completa' | 'parcial';

export interface Reporte {
  id: number;
  manzanaId: string | null;
  fecha: string;
  encargadoId: number;
  encargadoNombre: string;
  encargadoApellido: string;
  sessionTime: string;
  estado: EstadoReporte;
  territorioNumero: number;
  totalManzanas: number;
  manzanasMarcadas: number;
  tipoSesion: TipoSesion;
  geometriaParcial: string | null;
  puntosParciales: string | null;
  manzanasIds: string | null;
}

export interface RegistroReporte {
  territorioNumero: number;
  manzanaId: string | null;
  encargadoId: number | null;
  encargadoNombre: string;
  encargadoApellido: string;
  sessionTime: string;
  estado: EstadoReporte;
  totalManzanas: number;
  manzanasMarcadas: number;
  tipoSesion: TipoSesion;
  geometriaParcial?: string | null;
  puntosParciales?: string | null;
  manzanasIds?: string | null;
  /** Primera manzana marcada de la salida (ISO-8601), para medir tiempos en el panel. */
  inicioSesion?: string | null;
  /** Día en que se predicó, "AAAA-MM-DD" (ADR 0018): puede ser anterior al envío. */
  fechaPredicacion?: string | null;
  turno?: 'mañana' | 'tarde' | null;
}

export interface TerritorioReporteEnvio {
  numero: number;
  finalizado: boolean;
  totalManzanas: number;
  manzanasMarcadas: number;
}

export interface TerritoriosEnvio {
  territorios: TerritorioReporteEnvio[];
}

export interface WhatsAppSendRequest {
  encargadoNombre: string;
  encargadoApellido: string;
  fechaRegistro: string;
  predicacion: string;
  territorios: TerritorioReporteEnvio[];
  screenshotBase64: string | null;
  destinationNumber: string | null;
  /** Ids de los reportes que lleva el mensaje: el panel los usa para reenviarlo si no salió. */
  reporteIds?: number[];
}

export interface WhatsAppSendResponse {
  success: boolean;
  messageId: string | null;
  error: string | null;
  /**
   * 'enviado': el servidor confirmó el WhatsApp. 'fallo': el servidor dijo
   * claramente que no se envió (o rechazó el pedido). 'sin-confirmar': con
   * poca señal no se supo; el servidor pudo haberlo enviado igual, así que lo
   * guardado NO se deshace.
   */
  estado: 'enviado' | 'fallo' | 'sin-confirmar';
}

export type WhatsAppDeliveryStatus = 'IN_PROGRESS' | 'SUCCEEDED' | 'FAILED';

export interface WhatsAppDeliveryDto {
  idempotencyKey: string;
  status: WhatsAppDeliveryStatus;
  messageId: string | null;
  error: string | null;
}
