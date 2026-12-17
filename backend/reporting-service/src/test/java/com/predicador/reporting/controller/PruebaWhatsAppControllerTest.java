package com.predicador.reporting.controller;

import com.predicador.reporting.dto.ResultadoPruebaWhatsApp;
import com.predicador.reporting.service.PruebaWhatsApp;
import com.predicador.shared.security.AuthorizationService;
import com.predicador.shared.security.SecurityConstants;
import com.predicador.shared.security.SessionToken;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class PruebaWhatsAppControllerTest {

    private static final String URL = "/api/v1/reports/admin/whatsapp/prueba";

    private PruebaWhatsApp prueba;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        prueba = mock(PruebaWhatsApp.class);
        mvc = MockMvcBuilders.standaloneSetup(new PruebaWhatsAppController(prueba, new AuthorizationService()))
                .setControllerAdvice(new com.predicador.shared.exception.GlobalExceptionHandler())
                .build();
    }

    private static RequestPostProcessor como(String sujeto, String rol) {
        return request -> {
            request.setAttribute(SecurityConstants.ATTR_TOKEN, new SessionToken(sujeto, rol, 1L, 2L));
            return request;
        };
    }

    @Test
    void elAdministradorMandaUnaPrueba() throws Exception {
        when(prueba.enviar("912345678", "Zm90bw==")).thenReturn(
                new ResultadoPruebaWhatsApp(true, "accepted", 1300, 950, 2300, "5678", "21:38:15", true, null));

        mvc.perform(post(URL).with(como("admin", SessionToken.ROLE_ADMIN))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"telefono\":\"912345678\",\"foto\":\"Zm90bw==\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enviado").value(true))
                .andExpect(jsonPath("$.estadoMeta").value("accepted"))
                .andExpect(jsonPath("$.msMensaje").value(950))
                .andExpect(jsonPath("$.hora").value("21:38:15"));
    }

    @Test
    void unNumeroInvalido_esUnError() throws Exception {
        when(prueba.enviar("123", null)).thenThrow(new IllegalArgumentException("El número debe tener 9 dígitos"));

        mvc.perform(post(URL).with(como("admin", SessionToken.ROLE_ADMIN))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"telefono\":\"123\"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void unEncargadoNoPuedeMandarPruebas() throws Exception {
        mvc.perform(post(URL).with(como("7", SessionToken.ROLE_ENCARGADO))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"telefono\":\"912345678\"}"))
                .andExpect(status().isForbidden());
        verifyNoInteractions(prueba);
    }
}
