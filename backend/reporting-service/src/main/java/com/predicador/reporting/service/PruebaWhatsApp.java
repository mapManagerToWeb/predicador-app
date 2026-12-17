package com.predicador.reporting.service;

import com.predicador.reporting.client.WhatsAppIntegrationException;
import com.predicador.reporting.client.WhatsAppMessageResponse;
import com.predicador.reporting.dto.ResultadoPruebaWhatsApp;
import com.predicador.shared.util.PhoneUtil;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientResponseException;

import java.time.Clock;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Prueba de envío del panel (Reportes → «Envíos de WhatsApp» → «Probar el
 * WhatsApp»). Manda la misma plantilla de la app, por el mismo camino (la foto
 * se sube a Meta y el mensaje la usa por su id), a un número que elige el
 * administrador, y dice cuánto tardó cada paso y qué respondió Meta. Sirve para
 * saber si una demora es nuestra o de WhatsApp: el 16-12-2026 los WhatsApp
 * llegaban un minuto tarde aunque Meta los aceptaba en 1 segundo.
 *
 * <p>No es un reporte: no guarda nada en la base de datos.</p>
 */
@Service
public class PruebaWhatsApp {

    private static final Logger log = LoggerFactory.getLogger(PruebaWhatsApp.class);
    private static final ZoneId CHILE = ZoneId.of("America/Santiago");
    private static final DateTimeFormatter FECHA = DateTimeFormatter.ofPattern("dd-MM-yyyy");
    private static final DateTimeFormatter HORA = DateTimeFormatter.ofPattern("HH:mm:ss");
    /** Lo que se muestra de la respuesta de Meta cuando rechaza el mensaje. */
    private static final int LARGO_ERROR = 300;

    private final ReportSendService envios;
    private final Clock reloj;

    @Autowired
    public PruebaWhatsApp(ReportSendService envios) {
        this(envios, Clock.systemUTC());
    }

    PruebaWhatsApp(ReportSendService envios, Clock reloj) {
        this.envios = envios;
        this.reloj = reloj;
    }

    public ResultadoPruebaWhatsApp enviar(String telefono, String foto) {
        if (!PhoneUtil.esCelularChileno(telefono)) {
            throw new IllegalArgumentException(PhoneUtil.MENSAJE_INVALIDO);
        }
        String destino = PhoneUtil.normalize(telefono);
        String ultimos4 = destino.substring(destino.length() - 4);
        ZonedDateTime ahora = ZonedDateTime.now(reloj).withZoneSameInstant(CHILE);
        String hora = ahora.format(HORA);
        boolean conFoto = foto != null && !foto.isBlank();
        // Los mismos 4 datos que lleva un reporte, para que se lea como prueba.
        Map<String, String> params = Map.of(
                "fecha", ahora.format(FECHA),
                "encargado", "Prueba de envío",
                "territorio", "Prueba de velocidad",
                "estado", "enviada a las " + hora);
        long inicio = System.nanoTime();
        try {
            ReportSendService.EnvioPlantilla envio = envios.enviarPlantilla(destino, params, foto);
            WhatsAppMessageResponse respuesta = envio.respuesta();
            long total = msDesde(inicio);
            if (respuesta == null || respuesta.stableMessageId() == null || respuesta.stableMessageId().isBlank()) {
                return new ResultadoPruebaWhatsApp(false, null, envio.msFoto(), envio.msMensaje(), total, ultimos4,
                        hora, conFoto, "WhatsApp respondió sin id de mensaje");
            }
            log.info("Prueba de WhatsApp outcome=success metaStatus={} fotoMs={} mensajeMs={}",
                    respuesta.estadoMeta(), envio.msFoto(), envio.msMensaje());
            return new ResultadoPruebaWhatsApp(true, respuesta.estadoMeta(), envio.msFoto(), envio.msMensaje(), total,
                    ultimos4, hora, conFoto, null);
        } catch (WhatsAppIntegrationException e) {
            log.info("Prueba de WhatsApp outcome=failure status={}", e.status());
            return new ResultadoPruebaWhatsApp(false, null, 0, 0, msDesde(inicio), ultimos4, hora, conFoto, motivo(e));
        }
    }

    /** El mensaje del error y, si Meta respondió, lo que dijo (sirve para saber qué rechazó). */
    private static String motivo(WhatsAppIntegrationException e) {
        String texto = e.getMessage() + " (HTTP " + e.status() + ")";
        if (e.getCause() instanceof RestClientResponseException meta) {
            String cuerpo = meta.getResponseBodyAsString();
            if (cuerpo != null && !cuerpo.isBlank()) texto += ": " + cuerpo.strip();
        }
        return texto.length() > LARGO_ERROR ? texto.substring(0, LARGO_ERROR) + "…" : texto;
    }

    private static long msDesde(long inicioNanos) {
        return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - inicioNanos);
    }
}
