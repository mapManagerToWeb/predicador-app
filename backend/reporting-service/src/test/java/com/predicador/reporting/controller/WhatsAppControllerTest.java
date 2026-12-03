package com.predicador.reporting.controller;

import com.predicador.reporting.dto.WhatsAppDeliveryDto;
import com.predicador.reporting.dto.WhatsAppSendRequest;
import com.predicador.reporting.service.WhatsAppSendService;
import com.predicador.shared.security.AuthorizationService;
import com.predicador.reporting.exception.GlobalExceptionHandler;
import com.predicador.shared.security.SessionAuthFilter;
import com.predicador.shared.security.SessionToken;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.validation.beanvalidation.LocalValidatorFactoryBean;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@ExtendWith(MockitoExtension.class)
class WhatsAppControllerTest {

    private MockMvc mockMvc;

    @Mock private WhatsAppSendService whatsAppSendService;
    @Mock private com.predicador.reporting.service.DestinoWhatsApp destino;

    private WhatsAppController controller;
    private final SessionToken owner = new SessionToken("7", SessionToken.ROLE_ENCARGADO, 1L, 2L);

    @BeforeEach
    void setUp() {
        controller = new WhatsAppController(whatsAppSendService, new AuthorizationService(), destino);
        LocalValidatorFactoryBean validator = new LocalValidatorFactoryBean();
        validator.afterPropertiesSet();
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setValidator(validator)
                .setControllerAdvice(new com.predicador.shared.exception.RutaNoEncontradaExceptionHandler(), new GlobalExceptionHandler(), new com.predicador.shared.exception.GlobalExceptionHandler())
                .build();
    }

    private static final String PAYLOAD = """
        {
          "encargadoNombre": "Daniel",
          "encargadoApellido": "Uribe",
          "fechaRegistro": "21-07-2026",
          "territorios": [
            {"numero": 1, "finalizado": true, "totalManzanas": 12, "manzanasMarcadas": 12}
          ],
          "screenshotBase64": null,
          "destinationNumber": null
        }
        """;

    @Test
    void sendWhatsAppReport_returns202AcceptedWhileInProgress() throws Exception {
        when(whatsAppSendService.submit(any(WhatsAppSendRequest.class), isNull(), any(), any()))
                .thenReturn(new WhatsAppDeliveryDto("key-1", "IN_PROGRESS", null, null));

        mockMvc.perform(post("/api/v1/reports/send")
                .contentType(MediaType.APPLICATION_JSON)
                .requestAttr(SessionAuthFilter.ATTR_TOKEN, owner)
                .content(PAYLOAD))
            .andExpect(status().isAccepted())
            .andExpect(jsonPath("$.status").value("IN_PROGRESS"));
    }

    @Test
    void sendWhatsAppReport_completedKey_replays200() throws Exception {
        when(whatsAppSendService.submit(any(WhatsAppSendRequest.class), isNull(), any(), any()))
                .thenReturn(new WhatsAppDeliveryDto("key-1", "SUCCEEDED", "msg_123", null));

        mockMvc.perform(post("/api/v1/reports/send")
                .contentType(MediaType.APPLICATION_JSON)
                .requestAttr(SessionAuthFilter.ATTR_TOKEN, owner)
                .content(PAYLOAD))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("SUCCEEDED"))
            .andExpect(jsonPath("$.messageId").value("msg_123"));
    }

    @Test
    void conCopiaConfigurada_tambienLlegaAlNumeroElegido_conSuPropiaClave() throws Exception {
        when(destino.para(any())).thenReturn("56912345678");
        when(destino.copiaPara(any(), org.mockito.ArgumentMatchers.eq("56912345678"))).thenReturn("56987654321");
        when(whatsAppSendService.submit(any(WhatsAppSendRequest.class), any(), any(), any()))
                .thenReturn(new WhatsAppDeliveryDto("k", "IN_PROGRESS", null, null));

        mockMvc.perform(post("/api/v1/reports/send")
                .contentType(MediaType.APPLICATION_JSON)
                .header("Idempotency-Key", "abc-123")
                .requestAttr(SessionAuthFilter.ATTR_TOKEN, owner)
                .content(PAYLOAD))
            .andExpect(status().isAccepted());

        org.mockito.Mockito.verify(whatsAppSendService).submit(any(WhatsAppSendRequest.class), org.mockito.ArgumentMatchers.eq("abc-123"), org.mockito.ArgumentMatchers.eq("56912345678"), org.mockito.ArgumentMatchers.eq("hermano"));
        org.mockito.Mockito.verify(whatsAppSendService).submit(any(WhatsAppSendRequest.class), org.mockito.ArgumentMatchers.eq("abc-123:copia"), org.mockito.ArgumentMatchers.eq("56987654321"), org.mockito.ArgumentMatchers.eq("copia"));
    }

    @Test
    void siLaCopiaFalla_elEnvioPrincipalSigueIgual() throws Exception {
        when(destino.para(any())).thenReturn("56912345678");
        when(destino.copiaPara(any(), any())).thenReturn("56987654321");
        when(whatsAppSendService.submit(any(WhatsAppSendRequest.class), org.mockito.ArgumentMatchers.eq("abc-123"), any(), any()))
                .thenReturn(new WhatsAppDeliveryDto("abc-123", "IN_PROGRESS", null, null));
        when(whatsAppSendService.submit(any(WhatsAppSendRequest.class), org.mockito.ArgumentMatchers.eq("abc-123:copia"), any(), any()))
                .thenThrow(new IllegalStateException("cola llena"));

        mockMvc.perform(post("/api/v1/reports/send")
                .contentType(MediaType.APPLICATION_JSON)
                .header("Idempotency-Key", "abc-123")
                .requestAttr(SessionAuthFilter.ATTR_TOKEN, owner)
                .content(PAYLOAD))
            .andExpect(status().isAccepted())
            .andExpect(jsonPath("$.idempotencyKey").value("abc-123"));
    }

    @Test
    void sinCopiaConfigurada_soloLeLlegaAlHermano() throws Exception {
        when(destino.para(any())).thenReturn("56912345678");
        when(whatsAppSendService.submit(any(WhatsAppSendRequest.class), any(), any(), any()))
                .thenReturn(new WhatsAppDeliveryDto("abc-123", "IN_PROGRESS", null, null));

        mockMvc.perform(post("/api/v1/reports/send")
                .contentType(MediaType.APPLICATION_JSON)
                .header("Idempotency-Key", "abc-123")
                .requestAttr(SessionAuthFilter.ATTR_TOKEN, owner)
                .content(PAYLOAD))
            .andExpect(status().isAccepted());

        org.mockito.Mockito.verify(whatsAppSendService, org.mockito.Mockito.times(1)).submit(any(WhatsAppSendRequest.class), any(), any(), any());
    }

    @Test
    void elAdministradorReenviaUnReporte_alNumeroDeLaCopia() throws Exception {
        when(destino.reenvio()).thenReturn("56987654321");
        when(whatsAppSendService.submit(any(WhatsAppSendRequest.class), org.mockito.ArgumentMatchers.eq("r-1"), org.mockito.ArgumentMatchers.eq("56987654321"), org.mockito.ArgumentMatchers.eq("reenvio")))
                .thenReturn(new WhatsAppDeliveryDto("r-1", "IN_PROGRESS", null, null));
        mockMvc.perform(post("/api/v1/reports/admin/reenviar")
                .contentType(MediaType.APPLICATION_JSON)
                .header("Idempotency-Key", "r-1")
                .requestAttr(SessionAuthFilter.ATTR_TOKEN, new SessionToken("admin", SessionToken.ROLE_ADMIN, 1L, 2L))
                .content(PAYLOAD))
            .andExpect(status().isAccepted());

        when(whatsAppSendService.submit(any(WhatsAppSendRequest.class), org.mockito.ArgumentMatchers.eq("r-2"), any(), any()))
                .thenReturn(new WhatsAppDeliveryDto("r-2", "SUCCEEDED", "m", null));
        mockMvc.perform(post("/api/v1/reports/admin/reenviar")
                .contentType(MediaType.APPLICATION_JSON)
                .header("Idempotency-Key", "r-2")
                .requestAttr(SessionAuthFilter.ATTR_TOKEN, new SessionToken("admin", SessionToken.ROLE_ADMIN, 1L, 2L))
                .content(PAYLOAD))
            .andExpect(status().isOk());
    }

    @Test
    void unHermanoNoPuedeReenviarDesdeElPanel() throws Exception {
        mockMvc.perform(post("/api/v1/reports/admin/reenviar")
                .contentType(MediaType.APPLICATION_JSON)
                .header("Idempotency-Key", "r-1")
                .requestAttr(SessionAuthFilter.ATTR_TOKEN, owner)
                .content(PAYLOAD))
            .andExpect(status().isForbidden());
        org.mockito.Mockito.verifyNoInteractions(whatsAppSendService);
    }

    @Test
    void sendWhatsAppReport_withoutToken_shouldReturn403() throws Exception {
        mockMvc.perform(post("/api/v1/reports/send")
                .contentType(MediaType.APPLICATION_JSON)
                .content(PAYLOAD))
            .andExpect(status().isForbidden());
    }

    @Test
    void getSendStatus_returnsCurrentStatus() throws Exception {
        when(whatsAppSendService.getStatus("key-1"))
                .thenReturn(new WhatsAppDeliveryDto("key-1", "FAILED", null, "Meta rejected"));

        mockMvc.perform(get("/api/v1/reports/send/key-1")
                .requestAttr(SessionAuthFilter.ATTR_TOKEN, owner))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("FAILED"))
            .andExpect(jsonPath("$.error").value("Meta rejected"));
    }

    /**
     * C1 (cierre): el endpoint {@code POST /api/v1/reports/whatsapp/async} ya no
     * existe. Aceptaba un {@code destinationNumber}, un {@code templateName}, un
     * {@code languageCode} y unos {@code components} elegidos por el cliente y
     * los mandaba tal cual con las credenciales de Meta de la congregación, de
     * modo que cualquier usuario registrado podía enviar a cualquier número con
     * cualquier plantilla. La regresión vive en
     * {@code ReportSendServiceTest#sendReport_ignoraElDestinoDelClienteYUsaElConfigurado}:
     * el único camino de envío usa destino, plantilla e idioma de la configuración.
     *
     * <p>Lo que se afirma aquí es que la petición NO se procesa: no hay handler,
     * el servicio de envío no se toca y Spring no encuentra el recurso, por lo
     * que la respuesta es 404 Not Found gracias al advice global de
     * {@code shared}, que mapea la ruta sin handler a 404 con las dos caras del
     * "no encontrado": {@code NoHandlerFoundException} (lo que resuelve el
     * {@code TestDispatcherServlet} de {@code MockMvc} standalone en este test)
     * y {@code NoResourceFoundException} (lo que lanza el resource handler de
     * {@code /**} en Spring Boot en producción).</p>
     */
    @Test
    void asyncSendEndpointNoLongerExists() throws Exception {
        mockMvc.perform(post("/api/v1/reports/whatsapp/async")
                .contentType(MediaType.APPLICATION_JSON)
                .requestAttr(SessionAuthFilter.ATTR_TOKEN, owner)
                .header("Idempotency-Key", "async-key-1")
                .content("""
                    {
                      "templateName": "asignacion_territorio",
                      "destinationNumber": "+5491100000000"
                    }
                    """))
                .andExpect(status().isNotFound());

        verifyNoInteractions(whatsAppSendService);
    }

    /** El camino de envio vivo sigue en pie y sigue aceptando el body real. */
    @Test
    void syncSendEndpointStillWorks() throws Exception {
        when(whatsAppSendService.submit(any(WhatsAppSendRequest.class), isNull(), any(), any()))
                .thenReturn(new WhatsAppDeliveryDto("key-1", "IN_PROGRESS", null, null));

        mockMvc.perform(post("/api/v1/reports/send")
                .contentType(MediaType.APPLICATION_JSON)
                .requestAttr(SessionAuthFilter.ATTR_TOKEN, owner)
                .content(PAYLOAD))
            .andExpect(status().isAccepted());
    }
}