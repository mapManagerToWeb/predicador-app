package com.predicador.reporting.model;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Column;
import java.time.Instant;
import java.time.Duration;

@Entity
@Table(name = "whatsapp_delivery_idempotency")
public class WhatsAppDelivery {
    @Id
    @Column(name = "idempotency_key")
    private String idempotencyKey;
    private boolean success;
    @jakarta.persistence.Enumerated(jakarta.persistence.EnumType.STRING)
    private WhatsAppDeliveryStatus status;
    @Column(name = "message_id")
    private String messageId;
    private String error;
    @Column(name = "status_code")
    private Integer statusCode;
    @Column(name = "lease_until")
    private Instant leaseUntil;
    @Column(name = "created_at")
    private Instant createdAt;
    /** hermano (desde la app), panel («Registrar salida»), copia o reenvio. Null en envíos antiguos. */
    private String tipo;
    /** Nombre y apellido que van en el mensaje. */
    private String encargado;
    /** «12 (completo), 14 (3 de 8)». */
    private String territorios;
    /** El día y turno de predicación, como van en el mensaje. */
    private String dia;
    /** Últimos 4 dígitos del número al que fue (no se guarda el número entero). */
    private String destino;
    /** Ids de los reportes de este envío, separados por coma (para reenviarlo desde el panel). */
    private String reportes;

    protected WhatsAppDelivery() {}

    public WhatsAppDelivery(String idempotencyKey) {
        this.idempotencyKey = idempotencyKey;
        this.createdAt = Instant.now();
        this.status = WhatsAppDeliveryStatus.IN_PROGRESS;
        this.leaseUntil = Instant.now().plus(Duration.ofMinutes(5));
    }

    public static WhatsAppDelivery stale(String idempotencyKey) {
        WhatsAppDelivery delivery = new WhatsAppDelivery(idempotencyKey);
        delivery.leaseUntil = Instant.now().minusSeconds(1);
        return delivery;
    }

    public static WhatsAppDelivery failed(String idempotencyKey, String error, int statusCode) {
        WhatsAppDelivery delivery = new WhatsAppDelivery(idempotencyKey);
        delivery.markFailed(error, statusCode);
        return delivery;
    }

    public String getIdempotencyKey() { return idempotencyKey; }
    public boolean isSuccess() { return success; }
    public void setSuccess(boolean success) { this.success = success; }
    public String getMessageId() { return messageId; }
    public void setMessageId(String messageId) { this.messageId = messageId; }
    public String getError() { return error; }
    public void setError(String error) { this.error = error; }
    public Integer getStatusCode() { return statusCode; }
    public WhatsAppDeliveryStatus getStatus() { return status; }
    public Instant getLeaseUntil() { return leaseUntil; }
    public boolean isCompleted() { return status == WhatsAppDeliveryStatus.SUCCEEDED || status == WhatsAppDeliveryStatus.FAILED; }
    public boolean isLeaseActive(Instant now) { return status == WhatsAppDeliveryStatus.IN_PROGRESS && leaseUntil != null && leaseUntil.isAfter(now); }
    public void renewLease(Instant until) { this.leaseUntil = until; }
    public void markSucceeded(String messageId) {
        this.success = true;
        this.status = WhatsAppDeliveryStatus.SUCCEEDED;
        this.messageId = messageId;
        this.error = null;
        this.statusCode = null;
        this.leaseUntil = null;
    }
    public void markFailed(String error, int statusCode) {
        this.success = false;
        this.status = WhatsAppDeliveryStatus.FAILED;
        this.messageId = null;
        this.error = error;
        this.statusCode = statusCode;
        this.leaseUntil = null;
    }
    public Instant getCreatedAt() { return createdAt; }

    /** Anota de quién es el envío, qué lleva y a qué número va, para el panel. */
    public void describir(String tipo, String encargado, String territorios, String dia, String destino, String reportes) {
        this.tipo = recortar(tipo, 20);
        this.encargado = recortar(encargado, 200);
        this.territorios = recortar(territorios, 500);
        this.dia = recortar(dia, 100);
        this.destino = destino == null ? null : recortar(destino.replaceAll("\\D", ""), 0);
        this.reportes = recortar(reportes, 500);
    }

    private static String recortar(String valor, int maximo) {
        if (valor == null || valor.isBlank()) return null;
        String limpio = valor.strip();
        // maximo 0 = los últimos 4 dígitos del teléfono.
        if (maximo == 0) return limpio.length() <= 4 ? limpio : limpio.substring(limpio.length() - 4);
        return limpio.length() <= maximo ? limpio : limpio.substring(0, maximo);
    }

    public String getTipo() { return tipo; }
    public String getEncargado() { return encargado; }
    public String getTerritorios() { return territorios; }
    public String getDia() { return dia; }
    public String getDestino() { return destino; }
    public String getReportes() { return reportes; }
}
