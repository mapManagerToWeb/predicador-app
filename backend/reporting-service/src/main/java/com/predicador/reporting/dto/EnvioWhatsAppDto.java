package com.predicador.reporting.dto;

import java.time.Instant;
import java.util.List;

/** Un envío de WhatsApp, para ver en el panel cuáles fallaron. */
public record EnvioWhatsAppDto(
        String id,
        Instant fecha,
        String estado,
        boolean exito,
        String messageId,
        String error,
        Integer statusCode,
        /** hermano / panel / copia / reenvio; null en envíos antiguos. */
        String tipo,
        String encargado,
        String territorios,
        String dia,
        /** Últimos 4 dígitos del número al que fue. */
        String destino,
        List<Long> reportes
) {}
