package com.predicador.reporting.controller;

import com.predicador.reporting.service.WhatsAppEntrante;
import com.predicador.shared.security.AuthorizationService;
import com.predicador.shared.security.SecurityConstants;
import com.predicador.shared.security.SessionToken;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;
import java.util.List;

import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class WhatsAppEntranteControllerTest {

    private static final String PUBLICA = "/api/v1/reports/public/whatsapp/entrante";

    private WhatsAppEntrante entrante;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        entrante = mock(WhatsAppEntrante.class);
        when(entrante.claveValida("clave-buena")).thenReturn(true);
        mvc = MockMvcBuilders.standaloneSetup(new WhatsAppEntranteController(entrante, new AuthorizationService()))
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
    void metaConfirmaLaDireccionConLaClave() throws Exception {
        mvc.perform(get(PUBLICA).param("k", "clave-buena").param("hub.mode", "subscribe")
                        .param("hub.verify_token", "clave-buena").param("hub.challenge", "1158201444"))
                .andExpect(status().isOk())
                .andExpect(content().string("1158201444"));
    }

    @Test
    void sinLaClaveNoHaySaludo() throws Exception {
        mvc.perform(get(PUBLICA).param("hub.mode", "subscribe")
                        .param("hub.verify_token", "otra").param("hub.challenge", "1158201444"))
                .andExpect(status().isForbidden());
    }

    @Test
    void unAvisoConLaClaveSeGuarda() throws Exception {
        mvc.perform(post(PUBLICA).param("k", "clave-buena").contentType(MediaType.APPLICATION_JSON).content("{\"entry\":[]}"))
                .andExpect(status().isOk());
        verify(entrante).recibir("{\"entry\":[]}");
    }

    @Test
    void unAvisoSinLaClaveSeRechaza() throws Exception {
        mvc.perform(post(PUBLICA).param("k", "falsa").contentType(MediaType.APPLICATION_JSON).content("{\"entry\":[]}"))
                .andExpect(status().isForbidden());
        mvc.perform(post(PUBLICA).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden());
        verify(entrante, never()).recibir(anyString());
    }

    @Test
    void elAdministradorVeLosMensajes() throws Exception {
        when(entrante.recientes()).thenReturn(List.of(new WhatsAppEntrante.Mensaje(
                Instant.parse("2026-12-25T15:00:00Z"), "15550001234", "Facebook", "text", "482913 es tu código", "482913", "{}")));
        mvc.perform(get("/api/v1/reports/admin/whatsapp/entrantes").with(como("admin", SessionToken.ROLE_ADMIN)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].codigo").value("482913"))
                .andExpect(jsonPath("$[0].nombre").value("Facebook"));
    }

    @Test
    void elAdministradorActivaYDesactiva() throws Exception {
        when(entrante.activar("https://terryapp.vercel.app")).thenReturn(new WhatsAppEntrante.Resultado(true, "Meta respondió: ok"));
        when(entrante.desactivar()).thenReturn(new WhatsAppEntrante.Resultado(true, "listo"));
        mvc.perform(post("/api/v1/reports/admin/whatsapp/entrantes/activar").with(como("admin", SessionToken.ROLE_ADMIN))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"origen\":\"https://terryapp.vercel.app\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true));
        mvc.perform(post("/api/v1/reports/admin/whatsapp/entrantes/desactivar").with(como("admin", SessionToken.ROLE_ADMIN)))
                .andExpect(status().isOk());
        verify(entrante).desactivar();
    }

    @Test
    void unEncargadoNoVeNiActiva() throws Exception {
        mvc.perform(get("/api/v1/reports/admin/whatsapp/entrantes").with(como("7", SessionToken.ROLE_ENCARGADO)))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/reports/admin/whatsapp/entrantes/activar").with(como("7", SessionToken.ROLE_ENCARGADO))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"origen\":\"https://x.app\"}"))
                .andExpect(status().isForbidden());
        verify(entrante, never()).recientes();
        verify(entrante, never()).activar(anyString());
    }
}
