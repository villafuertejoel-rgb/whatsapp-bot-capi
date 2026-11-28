-- Ejecutar después de esquema_referencia.sql, en base aislada.
BEGIN;

DO $test$
DECLARE
    customer_id bigint;
    book_id bigint;
    map_id bigint;
    orders_paid integer;
    buyers integer;
    revenue bigint;
BEGIN
    INSERT INTO aula_prime_ref.agent_config (id) VALUES (true);

    INSERT INTO aula_prime_ref.contacts (phone_hmac, phone_ciphertext, last_four)
    VALUES (decode('A1','hex'), decode('B2','hex'), '0000')
    RETURNING id INTO customer_id;

    INSERT INTO aula_prime_ref.threads (contact_id, connector, remote_account, remote_thread)
    VALUES (customer_id, 'simulacion', 'linea-qa', 'hilo-qa');

    INSERT INTO aula_prime_ref.orders (contact_id, order_ref, sku, catalog_version, amount_centimos)
    VALUES (customer_id, 'libro-qa', 'CAPI_LIBRO', 'qa', 1000) RETURNING id INTO book_id;
    INSERT INTO aula_prime_ref.orders (contact_id, order_ref, sku, catalog_version, amount_centimos)
    VALUES (customer_id, 'mapas-qa', 'CAPI_MAPAS', 'qa', 600) RETURNING id INTO map_id;

    BEGIN
        UPDATE aula_prime_ref.orders SET status = 'paid', paid_at = now(), validated_by = 'operador-qa'
        WHERE id = book_id;
        RAISE EXCEPTION 'Fallo: confirmó el abono sin conciliación';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    INSERT INTO aula_prime_ref.payment_checks (order_id, rail, receiver_ref, operation_hmac, settled_at, authorized_checker)
    VALUES (book_id, 'yape', 'receptor-qa', decode('ABC1','hex'), '2026-11-28 00:49:00+00', 'operador-qa');

    BEGIN
        INSERT INTO aula_prime_ref.payment_checks (order_id, rail, receiver_ref, operation_hmac, settled_at, authorized_checker)
        VALUES (map_id, 'yape', 'receptor-qa', decode('ABC1','hex'), '2026-11-28 01:33:00+00', 'operador-qa');
        RAISE EXCEPTION 'Fallo: operación aplicada a dos pedidos';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;

    INSERT INTO aula_prime_ref.payment_checks (order_id, rail, receiver_ref, operation_hmac, settled_at, authorized_checker)
    VALUES (map_id, 'yape', 'receptor-qa', decode('ABC2','hex'), '2026-11-28 01:33:00+00', 'operador-qa');

    UPDATE aula_prime_ref.orders
    SET status = 'paid', paid_at = '2026-11-28 00:49:00+00', validated_by = 'operador-qa',
        delivery_accepted_at = '2026-11-28 00:49:05+00', delivered_at = '2026-11-28 00:49:10+00'
    WHERE id = book_id;

    UPDATE aula_prime_ref.orders SET status = 'paid', paid_at = '2026-11-28 01:33:00+00',
        validated_by = 'operador-qa', delivery_accepted_at = '2026-11-28 01:33:02+00',
        delivered_at = '2026-11-28 01:33:04+00'
    WHERE id = map_id;

    BEGIN
        UPDATE aula_prime_ref.orders SET status = 'in_review', paid_at = NULL,
            validated_by = NULL, delivery_accepted_at = NULL, delivered_at = NULL
        WHERE id = map_id;
        RAISE EXCEPTION 'Fallo: una actualización tardía reabrió una orden pagada';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    INSERT INTO aula_prime_ref.map_offers (book_order_id, schedule_at, first_send_accepted_at, expires_at)
    VALUES (book_id, '2026-11-28 00:56:10+00', '2026-11-28 00:56:20+00', '2026-11-28 05:56:20+00');

    BEGIN
        UPDATE aula_prime_ref.map_offers SET expires_at = expires_at + interval '1 hour'
        WHERE book_order_id = book_id;
        RAISE EXCEPTION 'Fallo: la ventana de la oferta superó las cinco horas';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    SELECT count(*), count(DISTINCT contact_id), sum(centimos)
    INTO orders_paid, buyers, revenue
    FROM aula_prime_ref.financial_events
    WHERE event_kind = 'payment'
      AND (event_at AT TIME ZONE 'America/Lima')::date = DATE '2026-11-27';

    IF (orders_paid, buyers, revenue) IS DISTINCT FROM (2, 1, 1600::bigint) THEN
        RAISE EXCEPTION 'Fallo en totales: %, %, %', orders_paid, buyers, revenue;
    END IF;
    RAISE NOTICE 'OK: validación, duplicados, estado pagado, cinco horas y S/16 para dos pedidos';
END;
$test$;

ROLLBACK;
