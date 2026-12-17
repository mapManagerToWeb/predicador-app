package com.predicador.reporting.dto;

/**
 * @param telefono celular chileno al que va la prueba.
 * @param foto     JPEG en Base64 (sin el prefijo {@code data:}) que se sube a Meta como la foto
 *                 del mapa de un reporte; vacío = la imagen fija por enlace.
 */
public record PruebaWhatsAppRequest(String telefono, String foto) {}
