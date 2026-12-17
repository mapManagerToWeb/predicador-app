package com.predicador.reporting.service;

import com.predicador.reporting.client.WhatsAppIntegrationException;
import com.predicador.reporting.client.WhatsAppMessageResponse;
import com.predicador.reporting.dto.ResultadoPruebaWhatsApp;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.HttpClientErrorException;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class PruebaWhatsAppTest {

    private final ReportSendService envios = mock(ReportSendService.class);
    /** 00:38:15 UTC del 17-12 = 21:38:15 del 16-12 en Chile (horario de verano, UTC−3). */
    private final PruebaWhatsApp prueba = new PruebaWhatsApp(envios,
            Clock.fixed(Instant.parse("2026-12-17T00:38:15Z"), ZoneOffset.UTC));

    private static ReportSendService.EnvioPlantilla aceptado(String estadoMeta, long msFoto, long msMensaje, boolean conFoto) {
        var respuesta = new WhatsAppMessageResponse(List.of(new WhatsAppMessageResponse.Message("wamid.1", estadoMeta)), null);
        return new ReportSendService.EnvioPlantilla(respuesta, msFoto, msMensaje, conFoto);
    }

    @Test
    @SuppressWarnings("unchecked")
    void mandaLaPlantillaDeLaAppAlNumeroElegido_yDiceCuantoTardoCadaPaso() {
        when(envios.enviarPlantilla(eq("56912345678"), anyMap(), eq("Zm90bw==")))
                .thenReturn(aceptado("accepted", 1300, 950, true));

        ResultadoPruebaWhatsApp r = prueba.enviar("9 1234 5678", "Zm90bw==");

        assertTrue(r.enviado());
        assertEquals("accepted", r.estadoMeta());
        assertEquals(1300, r.msFoto());
        assertEquals(950, r.msMensaje());
        assertEquals("5678", r.destino());
        assertEquals("21:38:15", r.hora());
        assertTrue(r.conFoto());
        assertNull(r.error());
        ArgumentCaptor<Map<String, String>> params = ArgumentCaptor.forClass(Map.class);
        verify(envios).enviarPlantilla(eq("56912345678"), params.capture(), eq("Zm90bw=="));
        // La fecha y la hora son las de Chile, no las del servidor (UTC).
        assertEquals("16-12-2026", params.getValue().get("fecha"));
        assertEquals("enviada a las 21:38:15", params.getValue().get("estado"));
        assertEquals("Prueba de envío", params.getValue().get("encargado"));
        assertEquals("Prueba de velocidad", params.getValue().get("territorio"));
    }

    @Test
    void diceCuandoMetaRetieneElMensaje() {
        when(envios.enviarPlantilla(anyString(), anyMap(), any()))
                .thenReturn(aceptado("held_for_quality_assessment", 1200, 900, true));

        ResultadoPruebaWhatsApp r = prueba.enviar("+56 9 1234 5678", "Zm90bw==");

        assertTrue(r.enviado());
        assertEquals("held_for_quality_assessment", r.estadoMeta());
    }

    @Test
    void sinFoto_vaConLaImagenFija() {
        when(envios.enviarPlantilla(anyString(), anyMap(), isNull())).thenReturn(aceptado("accepted", 0, 800, false));

        ResultadoPruebaWhatsApp r = prueba.enviar("912345678", null);

        assertTrue(r.enviado());
        assertFalse(r.conFoto());
        verify(envios).enviarPlantilla(eq("56912345678"), anyMap(), isNull());
    }

    @Test
    void unNumeroQueNoEsCelularChileno_noSeEnvia() {
        assertThrows(IllegalArgumentException.class, () -> prueba.enviar("12345", null));
        assertThrows(IllegalArgumentException.class, () -> prueba.enviar(null, null));
        verifyNoInteractions(envios);
    }

    @Test
    void siMetaLoRechaza_muestraLoQueRespondio() {
        var meta = new HttpClientErrorException(HttpStatus.BAD_REQUEST, "Bad Request",
                "{\"error\":{\"message\":\"(#132000) Number of parameters does not match\"}}".getBytes(StandardCharsets.UTF_8),
                StandardCharsets.UTF_8);
        when(envios.enviarPlantilla(anyString(), anyMap(), any()))
                .thenThrow(new WhatsAppIntegrationException("WhatsApp respondió con error", 400, meta));

        ResultadoPruebaWhatsApp r = prueba.enviar("912345678", null);

        assertFalse(r.enviado());
        assertNull(r.estadoMeta());
        assertTrue(r.error().contains("HTTP 400"), r.error());
        assertTrue(r.error().contains("#132000"), r.error());
    }

    @Test
    void siMetaNoDevuelveIdDeMensaje_noCuentaComoEnviado() {
        when(envios.enviarPlantilla(anyString(), anyMap(), any()))
                .thenReturn(new ReportSendService.EnvioPlantilla(new WhatsAppMessageResponse(null, null), 0, 700, false));

        ResultadoPruebaWhatsApp r = prueba.enviar("912345678", null);

        assertFalse(r.enviado());
        assertNotNull(r.error());
    }
}
