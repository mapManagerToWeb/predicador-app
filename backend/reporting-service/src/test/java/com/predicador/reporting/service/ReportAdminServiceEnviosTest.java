package com.predicador.reporting.service;

import com.predicador.reporting.model.WhatsAppDelivery;
import com.predicador.reporting.repository.ReportRepository;
import com.predicador.reporting.repository.WhatsAppDeliveryRepository;
import com.predicador.reporting.dto.WhatsAppSendRequest;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ReportAdminServiceEnviosTest {

    @Test
    void enviosRecientes_traeDeQuienEsYLosIdsDeSusReportes() {
        var envios = mock(WhatsAppDeliveryRepository.class);
        var conDatos = new WhatsAppDelivery("k-1");
        conDatos.describir("hermano", "Juan Pérez", "12 (completo)", "martes · mañana", "56912345678", "700, 701,x");
        conDatos.markFailed("bad template", 400);
        var antiguo = new WhatsAppDelivery("k-0");
        antiguo.markSucceeded("wamid.1");
        when(envios.findTop200ByOrderByCreatedAtDesc()).thenReturn(List.of(conDatos, antiguo));

        var lista = new ReportAdminService(mock(ReportRepository.class), envios).enviosRecientes();

        assertThat(lista.get(0).tipo()).isEqualTo("hermano");
        assertThat(lista.get(0).encargado()).isEqualTo("Juan Pérez");
        assertThat(lista.get(0).destino()).isEqualTo("5678");
        assertThat(lista.get(0).reportes()).containsExactly(700L, 701L);
        assertThat(lista.get(0).estado()).isEqualTo("FAILED");
        // Los envíos de antes de este cambio no tienen datos: llegan vacíos, sin error.
        assertThat(lista.get(1).tipo()).isNull();
        assertThat(lista.get(1).reportes()).isEmpty();
    }

    @Test
    void laPeticionSinIdsDeReportesSigueValiendo() {
        var r = new WhatsAppSendRequest("Ana", "Soto", "x", null, List.of(), null, null);
        assertThat(r.reporteIds()).isNull();
    }
}
