-- Datos de cada envío de WhatsApp para el panel («Envíos de WhatsApp» y el
-- aviso de los que no salieron): antes solo se guardaba si salió o no, sin
-- saber de quién era ni qué territorios llevaba. Solo se agregan columnas
-- (vacías en los envíos antiguos); no se cambia ni se borra nada.
ALTER TABLE whatsapp_delivery_idempotency ADD COLUMN IF NOT EXISTS tipo VARCHAR(20);
ALTER TABLE whatsapp_delivery_idempotency ADD COLUMN IF NOT EXISTS encargado VARCHAR(200);
ALTER TABLE whatsapp_delivery_idempotency ADD COLUMN IF NOT EXISTS territorios VARCHAR(500);
ALTER TABLE whatsapp_delivery_idempotency ADD COLUMN IF NOT EXISTS dia VARCHAR(100);
ALTER TABLE whatsapp_delivery_idempotency ADD COLUMN IF NOT EXISTS destino VARCHAR(4);
ALTER TABLE whatsapp_delivery_idempotency ADD COLUMN IF NOT EXISTS reportes VARCHAR(500);
