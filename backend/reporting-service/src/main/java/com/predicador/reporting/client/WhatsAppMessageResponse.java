package com.predicador.reporting.client;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;

public record WhatsAppMessageResponse(List<Message> messages,
                                      @JsonProperty("message_id") String messageId) {

    /**
     * @param messageStatus lo que Meta dice del mensaje al recibirlo: {@code accepted}, o
     *                      {@code held_for_quality_assessment} cuando retiene los mensajes de la
     *                      plantilla mientras revisa su calidad (template pacing).
     */
    public record Message(String id, @JsonProperty("message_status") String messageStatus) {}

    public String stableMessageId() {
        if (messages != null && !messages.isEmpty()) return messages.getFirst().id();
        return messageId;
    }

    /** Lo que Meta dijo del mensaje ({@code accepted}, {@code held_for_quality_assessment}…); null si no lo dijo. */
    public String estadoMeta() {
        if (messages != null && !messages.isEmpty()) return messages.getFirst().messageStatus();
        return null;
    }
}
