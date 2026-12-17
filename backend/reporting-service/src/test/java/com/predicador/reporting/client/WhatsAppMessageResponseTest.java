package com.predicador.reporting.client;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class WhatsAppMessageResponseTest {

    @Test
    void leeLoQueMetaDijoDelMensaje() {
        String json = """
                {"messaging_product":"whatsapp",
                 "contacts":[{"input":"56912345678","wa_id":"56912345678"}],
                 "messages":[{"id":"wamid.ABC","message_status":"held_for_quality_assessment"}]}
                """;
        WhatsAppMessageResponse r = JsonMapper.builder()
                .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .build()
                .readValue(json, WhatsAppMessageResponse.class);

        assertEquals("wamid.ABC", r.stableMessageId());
        assertEquals("held_for_quality_assessment", r.estadoMeta());
    }

    @Test
    void sinMensajes_noHayEstado() {
        WhatsAppMessageResponse r = new WhatsAppMessageResponse(null, "msg_1");
        assertEquals("msg_1", r.stableMessageId());
        assertNull(r.estadoMeta());
    }
}
