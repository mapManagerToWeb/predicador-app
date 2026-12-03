package com.predicador.reporting.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;

import java.util.List;

public record WhatsAppSendRequest(
    @NotBlank(message = "encargadoNombre es obligatorio")
    String encargadoNombre,
    String encargadoApellido,
    @NotBlank(message = "fechaRegistro es obligatoria")
    String fechaRegistro,
    String predicacion,
    @NotEmpty(message = "territorios no puede estar vacío")
    @Valid
    List<TerritorioReporte> territorios,
    String screenshotBase64,
    /**
     * No-op: el destino siempre es `whatsapp.destinationNumber` (configuración del servidor).
     * No re-conectar este campo (residual LOW, seguridad).
     */
    @Deprecated
    String destinationNumber,
    /**
     * Ids de los reportes que lleva el mensaje (opcional). Solo se anotan en el
     * registro de envíos, para que el panel pueda reenviarlo; no deciden nada.
     */
    List<Long> reporteIds
) {
    /** Sin ids de reportes (clientes y pruebas anteriores). */
    public WhatsAppSendRequest(String encargadoNombre, String encargadoApellido, String fechaRegistro, String predicacion,
                               List<TerritorioReporte> territorios, String screenshotBase64, String destinationNumber) {
        this(encargadoNombre, encargadoApellido, fechaRegistro, predicacion, territorios, screenshotBase64,
                destinationNumber, null);
    }

    public record TerritorioReporte(
        @NotNull(message = "numero de territorio es obligatorio")
        @PositiveOrZero(message = "numero de territorio debe ser >= 0")
        Long numero,
        boolean finalizado,
        @PositiveOrZero(message = "totalManzanas debe ser >= 0")
        int totalManzanas,
        @PositiveOrZero(message = "manzanasMarcadas debe ser >= 0")
        int manzanasMarcadas
    ) {}
}
