package com.predicador.reporting.service;

import com.predicador.reporting.client.WhatsAppMediaClient;
import com.predicador.reporting.client.WhatsAppMessageClient;
import com.predicador.reporting.client.WhatsAppMessageResponse;
import com.predicador.reporting.config.WhatsAppProperties;
import com.predicador.reporting.dto.WhatsAppSendRequest;
import com.predicador.reporting.dto.WhatsAppSendResponse;
import com.predicador.reporting.model.WhatsAppDelivery;
import com.predicador.reporting.repository.WhatsAppDeliveryRepository;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.TransactionStatus;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import org.mockito.ArgumentCaptor;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class ReportSendServiceTest {

    @Mock private ReportMessageService messageService;
    @Mock private WhatsAppMediaClient mediaClient;
    @Mock private WhatsAppMessageClient messageClient;
    @Mock private WhatsAppProperties props;
    @Mock private WhatsAppDeliveryRepository deliveryRepository;
    @Mock private TransactionTemplate txTemplate;

    private ReportSendService sendService;

    @BeforeEach
    void setUp() {
        sendService = new ReportSendService(messageService, mediaClient, messageClient, props,
                new SimpleMeterRegistry(), deliveryRepository, txTemplate);
    }

    @Test
    void sendReport_conScreenshot_territorioIncompleto() {
        var request = new WhatsAppSendRequest(
            "Daniel", "Uribe", "21-07-2026", "tarde",
            List.of(
                new WhatsAppSendRequest.TerritorioReporte(1L, true, 12, 12),
                new WhatsAppSendRequest.TerritorioReporte(2L, false, 8, 5)
            ),
            "base64image", null
        );

        Map<String, String> templateParams = Map.of(
            "fecha", "21-07-2026",
            "encargado", "Daniel Uribe",
            "territorio", "1, 2",
            "estado", "tarde"
        );

        when(messageService.generarParametrosTemplate(request)).thenReturn(templateParams);
        when(mediaClient.uploadImage("base64image", "image/jpeg")).thenReturn("media_123");
        when(props.apiVersion()).thenReturn("v21.0");
        when(props.phoneNumberId()).thenReturn("123");
        when(props.templateName()).thenReturn("asignacion_territorio");
        when(props.languageCode()).thenReturn("es_CL");
        when(props.destinationNumber()).thenReturn("56936577203");
        when(props.defaultImageUrl()).thenReturn("https://example.com/image.png");
        when(messageClient.sendTemplateMessage(anyString(), anyString(), anyString(), anyList()))
            .thenReturn(new WhatsAppMessageResponse(null, "msg_456"));

        WhatsAppSendResponse response = sendService.sendReport(request);

        assertTrue(response.success());
        assertEquals("msg_456", response.messageId());
        verify(mediaClient).uploadImage("base64image", "image/jpeg");
    }

    @Test
    void sendReport_sinScreenshot_imagenPorDefecto_territorioCompletado() {
        var request = new WhatsAppSendRequest(
            "Daniel", "Uribe", "21-07-2026", "tarde",
            List.of(new WhatsAppSendRequest.TerritorioReporte(1L, true, 12, 12)),
            null, null
        );

        Map<String, String> templateParams = Map.of(
            "fecha", "21-07-2026",
            "encargado", "Daniel Uribe",
            "territorio", "1",
            "estado", "tarde"
        );

        when(messageService.generarParametrosTemplate(request)).thenReturn(templateParams);
        when(props.apiVersion()).thenReturn("v21.0");
        when(props.phoneNumberId()).thenReturn("123");
        when(props.templateName()).thenReturn("asignacion_territorio");
        when(props.languageCode()).thenReturn("es_CL");
        when(props.destinationNumber()).thenReturn("56936577203");
        when(props.defaultImageUrl()).thenReturn("https://example.com/image.png");
        when(messageClient.sendTemplateMessage(anyString(), anyString(), anyString(), anyList()))
            .thenReturn(new WhatsAppMessageResponse(null, "msg_default"));

        WhatsAppSendResponse response = sendService.sendReport(request);

        assertTrue(response.success());
        assertEquals("msg_default", response.messageId());
        verify(mediaClient, never()).uploadImage(anyString(), anyString());
    }

    @Test
    void sendReport_territorioUnicoCompletado_vaConLaCapturaDelMapa() {
        var request = new WhatsAppSendRequest(
            "Daniel", "Uribe", "21-07-2026", "tarde",
            List.of(new WhatsAppSendRequest.TerritorioReporte(1L, true, 12, 12)),
            "base64image", null
        );

        Map<String, String> templateParams = Map.of(
            "fecha", "21-07-2026",
            "encargado", "Daniel Uribe",
            "territorio", "1",
            "estado", "tarde"
        );

        when(messageService.generarParametrosTemplate(request)).thenReturn(templateParams);
        when(mediaClient.uploadImage("base64image", "image/jpeg")).thenReturn("media_123");
        when(props.apiVersion()).thenReturn("v21.0");
        when(props.phoneNumberId()).thenReturn("123");
        when(props.templateName()).thenReturn("asignacion_territorio");
        when(props.languageCode()).thenReturn("es_CL");
        when(props.destinationNumber()).thenReturn("56936577203");
        when(props.defaultImageUrl()).thenReturn("https://example.com/image.png");
        when(messageClient.sendTemplateMessage(anyString(), anyString(), anyString(), anyList()))
            .thenReturn(new WhatsAppMessageResponse(null, "msg_default"));

        WhatsAppSendResponse response = sendService.sendReport(request);

        assertTrue(response.success());
        verify(mediaClient).uploadImage("base64image", "image/jpeg");
    }

    /**
     * C1: el destino lo decide la configuración del servidor. Un
     * {@code destinationNumber} en el cuerpo de la petición se ignora, para
     * que ningún usuario registrado pueda mandar desde la cuenta de Meta a un
     * número arbitrario.
     */
    @Test
    void sendReport_ignoraElDestinoDelClienteYUsaElConfigurado() {
        var request = new WhatsAppSendRequest(
            "Daniel", "Uribe", "21-07-2026", "tarde",
            List.of(new WhatsAppSendRequest.TerritorioReporte(1L, true, 12, 12)),
            "base64image", "+15551234567"
        );

        Map<String, String> templateParams = Map.of(
            "fecha", "21-07-2026",
            "encargado", "Daniel Uribe",
            "territorio", "1",
            "estado", "tarde"
        );

        when(messageService.generarParametrosTemplate(request)).thenReturn(templateParams);
        when(mediaClient.uploadImage("base64image", "image/jpeg")).thenReturn("media_123");
        when(props.apiVersion()).thenReturn("v21.0");
        when(props.phoneNumberId()).thenReturn("123");
        when(props.templateName()).thenReturn("asignacion_territorio");
        when(props.languageCode()).thenReturn("es_CL");
        when(props.destinationNumber()).thenReturn("56999999999");
        when(props.defaultImageUrl()).thenReturn("https://example.com/image.png");
        when(messageClient.sendTemplateMessage(anyString(), anyString(), anyString(), anyList()))
            .thenReturn(new WhatsAppMessageResponse(null, "msg_custom"));

        WhatsAppSendResponse response = sendService.sendReport(request);

        assertTrue(response.success());
        verify(messageClient).sendTemplateMessage(eq("56999999999"), anyString(), anyString(), anyList());
    }

    /** El servidor resuelve el destino (el teléfono registrado del encargado con sesión): va a ese. */
    @Test
    void sendReport_vaAlDestinoQueResolvioElServidor_noAlDelCliente() {
        var request = new WhatsAppSendRequest(
            "Daniel", "Uribe", "21-07-2026", "tarde",
            List.of(new WhatsAppSendRequest.TerritorioReporte(1L, true, 12, 12)),
            null, "+15551234567"
        );
        when(messageService.generarParametrosTemplate(request)).thenReturn(Map.of(
            "fecha", "21-07-2026", "encargado", "Daniel Uribe", "territorio", "1", "estado", "tarde"));
        when(props.templateName()).thenReturn("asignacion_territorio");
        when(props.languageCode()).thenReturn("es_CL");
        when(props.defaultImageUrl()).thenReturn("https://example.com/image.png");
        when(messageClient.sendTemplateMessage(anyString(), anyString(), anyString(), anyList()))
            .thenReturn(new WhatsAppMessageResponse(null, "msg_1"));

        WhatsAppSendResponse response = sendService.sendReport(request, null, "56912345678");

        assertTrue(response.success());
        verify(messageClient).sendTemplateMessage(eq("56912345678"), anyString(), anyString(), anyList());
    }

    @Test
    void sendReport_unexpectedRuntimeException_marksFailedAndRethrowsAsWhatsApp() {
        var request = new WhatsAppSendRequest(
            "Daniel", "Uribe", "21-07-2026", "tarde",
            List.of(new WhatsAppSendRequest.TerritorioReporte(1L, true, 12, 12)),
            "base64image", null
        );

        when(messageService.generarParametrosTemplate(request)).thenReturn(Map.of(
            "fecha", "21-07-2026",
            "encargado", "Daniel Uribe",
            "territorio", "1",
            "estado", "tarde"
        ));
        when(props.templateName()).thenReturn("asignacion_territorio");
        when(props.languageCode()).thenReturn("es_CL");
        when(props.destinationNumber()).thenReturn("+54911111111");
        when(props.defaultImageUrl()).thenReturn("https://example.com/image.png");
        // Reserve must succeed so we have a delivery to mark FAILED.
        WhatsAppDelivery delivery = new WhatsAppDelivery("idempotent-key-fallback");
        when(deliveryRepository.saveAndFlush(any(WhatsAppDelivery.class))).thenReturn(delivery);
        when(messageClient.sendTemplateMessage(anyString(), anyString(), anyString(), anyList()))
            .thenThrow(new org.springframework.web.client.HttpClientErrorException(
                org.springframework.http.HttpStatus.BAD_REQUEST, "bad template"));

        com.predicador.reporting.client.WhatsAppIntegrationException thrown =
            assertThrows(com.predicador.reporting.client.WhatsAppIntegrationException.class,
                () -> sendService.sendReport(request, "idempotent-key-fallback"));

        assertEquals(502, thrown.status());
        assertNotNull(thrown.getCause());

        // Verify the delivery was marked as FAILED.
        ArgumentCaptor<WhatsAppDelivery> captor = ArgumentCaptor.forClass(WhatsAppDelivery.class);
        verify(deliveryRepository).save(captor.capture());
        WhatsAppDelivery saved = captor.getValue();
        assertEquals(com.predicador.reporting.model.WhatsAppDeliveryStatus.FAILED, saved.getStatus());
        assertEquals(502, saved.getStatusCode());
        assertNotNull(saved.getError());
    }

    @Test
    void sendReport_anotaDeQuienEsQueLlevaYAQueNumeroVa() {
        var request = new WhatsAppSendRequest(
            "Juan", "Pérez", "martes 2 de diciembre", "mañana",
            List.of(new WhatsAppSendRequest.TerritorioReporte(12L, true, 8, 8),
                    new WhatsAppSendRequest.TerritorioReporte(14L, false, 8, 3)),
            null, "56900000000", List.of(700L, 701L));
        when(messageService.generarParametrosTemplate(request)).thenReturn(Map.of(
            "fecha", "x", "encargado", "Juan Pérez", "territorio", "12, 14", "estado", "x"));
        when(props.templateName()).thenReturn("asignacion_territorio");
        when(props.languageCode()).thenReturn("es_CL");
        when(props.defaultImageUrl()).thenReturn("https://example.com/image.png");
        WhatsAppDelivery delivery = new WhatsAppDelivery("k-detalle");
        when(deliveryRepository.saveAndFlush(any(WhatsAppDelivery.class))).thenReturn(delivery);
        when(messageClient.sendTemplateMessage(anyString(), anyString(), anyString(), anyList()))
            .thenThrow(new org.springframework.web.client.HttpClientErrorException(
                org.springframework.http.HttpStatus.BAD_REQUEST, "bad template"));

        assertThrows(com.predicador.reporting.client.WhatsAppIntegrationException.class,
            () -> sendService.sendReport(request, "k-detalle", "+56 9 1234 5678", "hermano"));

        ArgumentCaptor<WhatsAppDelivery> captor = ArgumentCaptor.forClass(WhatsAppDelivery.class);
        verify(deliveryRepository).save(captor.capture());
        WhatsAppDelivery saved = captor.getValue();
        assertEquals("hermano", saved.getTipo());
        assertEquals("Juan Pérez", saved.getEncargado());
        assertEquals("12 (completo), 14 (3 de 8)", saved.getTerritorios());
        assertEquals("martes 2 de diciembre · mañana", saved.getDia());
        // Solo los últimos 4 dígitos: el número entero no queda guardado.
        assertEquals("5678", saved.getDestino());
        assertEquals("700,701", saved.getReportes());
    }

    @SuppressWarnings("unchecked")
    @Test
    void reserve_raceCondition_usesSeparateTransactionForRecovery() {
        WhatsAppDelivery existing = com.predicador.reporting.model.WhatsAppDelivery.stale("idempotent-key");

        when(deliveryRepository.findById("idempotent-key"))
            .thenReturn(Optional.empty(), Optional.of(existing));
        when(deliveryRepository.saveAndFlush(any(WhatsAppDelivery.class)))
            .thenThrow(new org.springframework.dao.DataIntegrityViolationException("duplicate"));
        when(txTemplate.execute(any(org.springframework.transaction.support.TransactionCallback.class)))
            .thenAnswer(invocation -> {
                org.springframework.transaction.support.TransactionCallback<?> callback = invocation.getArgument(0);
                return callback.doInTransaction(null);
            });
        when(deliveryRepository.claimStale(eq("idempotent-key"), any(), any(), any())).thenReturn(1);

        sendService.reserve("idempotent-key");

        verify(txTemplate).execute(any(org.springframework.transaction.support.TransactionCallback.class));
        verify(deliveryRepository, times(2)).findById("idempotent-key");
    }

    /** El caso de producción: WHATSAPP_DEFAULT_IMAGE_URL sin configurar (vacía o ausente). */
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.NullAndEmptySource
    @org.junit.jupiter.params.provider.ValueSource(strings = {"   "})
    void territorioCompletadoSinImagenConfigurada_usaLaImagenDeSiempre(String configurada) {
        var request = new WhatsAppSendRequest(
            "Ana", "Soto", "27-09-2026", "tarde",
            List.of(new WhatsAppSendRequest.TerritorioReporte(71L, true, 4, 4)),
            null, null
        );
        when(messageService.generarParametrosTemplate(request)).thenReturn(Map.of(
            "fecha", "27-09-2026", "encargado", "Ana Soto", "territorio", "71", "estado", "tarde"));
        when(props.phoneNumberId()).thenReturn("123");
        when(props.templateName()).thenReturn("asignacion_territorio");
        when(props.languageCode()).thenReturn("es_CL");
        when(props.destinationNumber()).thenReturn("56900000000");
        when(props.defaultImageUrl()).thenReturn(configurada);
        when(messageClient.sendTemplateMessage(anyString(), anyString(), anyString(), anyList()))
            .thenReturn(new WhatsAppMessageResponse(null, "msg_ok"));

        WhatsAppSendResponse response = sendService.sendReport(request);

        assertTrue(response.success());
        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<Map<String, Object>>> componentes = ArgumentCaptor.forClass(List.class);
        verify(messageClient).sendTemplateMessage(anyString(), anyString(), anyString(), componentes.capture());
        assertTrue(componentes.getValue().toString().contains("link=" + ReportSendService.IMAGEN_POR_DEFECTO),
            "el encabezado debe llevar la imagen de siempre");
    }

    @Test
    void imagenConfiguradaTienePrioridad() {
        when(props.defaultImageUrl()).thenReturn(" https://example.com/otra.png ");
        assertEquals("https://example.com/otra.png", sendService.imagenPorDefecto());
    }

    @Test
    @SuppressWarnings("unchecked")
    void enviarPlantilla_subeLaFotoYDevuelveLoQueDijoMeta() {
        when(mediaClient.uploadImage("Zm90bw==", "image/jpeg")).thenReturn("media_1");
        when(props.templateName()).thenReturn("asignacion_territorio");
        when(props.languageCode()).thenReturn("es_CL");
        when(messageClient.sendTemplateMessage(anyString(), anyString(), anyString(), anyList()))
                .thenReturn(new WhatsAppMessageResponse(
                        List.of(new WhatsAppMessageResponse.Message("wamid.1", "held_for_quality_assessment")), null));

        var envio = sendService.enviarPlantilla("56912345678",
                Map.of("fecha", "16-12-2026", "encargado", "Prueba", "territorio", "T", "estado", "E"), "Zm90bw==");

        assertTrue(envio.conFoto());
        assertTrue(envio.msFoto() >= 0 && envio.msMensaje() >= 0);
        assertEquals("wamid.1", envio.respuesta().stableMessageId());
        assertEquals("held_for_quality_assessment", envio.respuesta().estadoMeta());
        ArgumentCaptor<List<Map<String, Object>>> componentes = ArgumentCaptor.forClass(List.class);
        verify(messageClient).sendTemplateMessage(eq("56912345678"), eq("asignacion_territorio"), eq("es_CL"),
                componentes.capture());
        var encabezado = (List<Map<String, Object>>) componentes.getValue().get(0).get("parameters");
        assertEquals(Map.of("id", "media_1"), encabezado.get(0).get("image"));
        var cuerpo = (List<Map<String, Object>>) componentes.getValue().get(1).get("parameters");
        assertEquals("fecha_registro", cuerpo.get(0).get("parameter_name"));
        assertEquals("16-12-2026", cuerpo.get(0).get("text"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void enviarPlantilla_sinFoto_vaConLaImagenFija() {
        when(props.defaultImageUrl()).thenReturn("https://example.com/fija.png");
        when(messageClient.sendTemplateMessage(any(), any(), any(), anyList()))
                .thenReturn(new WhatsAppMessageResponse(null, "msg_1"));

        var envio = sendService.enviarPlantilla("56912345678",
                Map.of("fecha", "f", "encargado", "e", "territorio", "t", "estado", "s"), null);

        assertFalse(envio.conFoto());
        assertEquals(0, envio.msFoto());
        verify(mediaClient, never()).uploadImage(any(), any());
        ArgumentCaptor<List<Map<String, Object>>> componentes = ArgumentCaptor.forClass(List.class);
        verify(messageClient).sendTemplateMessage(any(), any(), any(), componentes.capture());
        var encabezado = (List<Map<String, Object>>) componentes.getValue().get(0).get("parameters");
        assertEquals(Map.of("link", "https://example.com/fija.png"), encabezado.get(0).get("image"));
    }
}
