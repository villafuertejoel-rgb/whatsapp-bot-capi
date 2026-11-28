# Caso de venta anonimizado · Libro y mapas

Hora de Perú, 27 de noviembre de 2026. Se cruzaron dos formatos de la misma exportación con las capturas mostradas por Aula Prime. La exportación registra principalmente salidas. Los mensajes del cliente indicados a continuación se basan en las capturas.

| Hora | Señal o resultado | Comportamiento esperado |
| --- | --- | --- |
| 19:26–19:28 | Consultó por los Apuntes y dijo que empieza desde cero. | Presentar el beneficio en una frase, mostrar las cinco páginas de inmediato y orientar al primer ejemplo. |
| 19:36–19:43 | Pidió el número de Yape y quién figura como titular. | Dar importe y datos autorizados ligados a la orden. |
| 19:49–19:50 | El bot confirmó S/10 y envió el acceso. La compradora necesitó ayuda para abrirlo. | Abrir soporte y suspender mensajes de promoción. Dar nombres de carpetas y un paso cada vez. |
| 19:53–20:11 | Se envió la promoción privada. La compradora preguntó si respondían dos personas y si mapas venía incluido. El bot reiteró la promoción. | Una voz, una oferta por orden elegible y explicación corta. Libro y 200 tarjetas incluidos, mapas opcionales. |
| 20:22–20:33 | Se mostró el QR de mapas y el bot confirmó S/6 con acceso separado. | Registrar el segundo pedido, confirmar y entregar el producto adecuado. |
| 20:35 | El bot volvió a mencionar el estado de revisión después de confirmar. | Cancelar trabajo pendiente y proteger el estado pagado contra eventos tardíos. |

Ventas y Pagos mostró dos pedidos pagados, S/16 y cero entregas pendientes. En otras vistas salían S/0 y una oportunidad cotizada. Para reproducir la discrepancia, consulta ambos productos usando el mismo corte y una orden por producto, sin contar a la compradora dos veces. El caso no demuestra causalidad comercial.

## Señales ambiguas observadas

| Señal | Uso |
| --- | --- |
| «Costo» | Responder S/10 con lo que incluye. Registrar evaluación, con independencia de una etiqueta de bot anterior. |
| «Msñana» | Interpretar como aplazamiento si el contexto lo confirma. Agradecer y esperar. |
| «[Video enviado]» | Evento saliente. Por sí mismo no indica interés ni compra. |
| «Recibí tu comprobante» después del abono confirmado | Registrar la carrera detectada. Identificar el origen real en logs de prueba. |
