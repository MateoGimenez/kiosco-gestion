-- Etapa 8 (ADR 006, sección 11): segunda barrera en la base para la caja y la cuenta corriente de proveedores.
-- El backend ya controla todo esto; si un trigger salta es un error del backend (responde 500 y queda en el registro),
-- pero un dato imposible no puede entrar a la base aunque el servicio falle o alguien escriba SQL a mano.
-- Todos los errores usan el código P0001 (raise_exception) y un mensaje fijo que empieza con un código en MAYÚSCULAS.
-- Sin cambios de tablas ni de datos: solo funciones y triggers.

-- ---- 1. Caja cerrada: no se puede insertar una venta ni un movimiento ------------------------------------------
-- Lee la caja con FOR SHARE, el mismo bloqueo que ya toma el backend (docs/api/caja.md 6): si un cierre simultáneo
-- tiene la caja bloqueada (FOR UPDATE), esta inserción espera a que termine y recién ahí ve el estado real.
CREATE FUNCTION "trg_assert_cash_session_open"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_status "cash_session_status";
BEGIN
  SELECT "status" INTO v_status FROM "cash_sessions" WHERE "id" = NEW."cash_session_id" FOR SHARE;
  -- Si la caja no existe, no se inventa otro error: la clave foránea (cash_session_id) lo informa.
  IF FOUND AND v_status <> 'OPEN' THEN
    RAISE EXCEPTION 'CASH_SESSION_NOT_OPEN'
      USING ERRCODE = 'P0001',
            DETAIL = format('La caja %s está %s: no admite %s nuevas.', NEW."cash_session_id", v_status, TG_TABLE_NAME);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "sales_cash_session_open"
  BEFORE INSERT ON "sales"
  FOR EACH ROW EXECUTE FUNCTION "trg_assert_cash_session_open"();

CREATE TRIGGER "cash_movements_cash_session_open"
  BEFORE INSERT ON "cash_movements"
  FOR EACH ROW EXECUTE FUNCTION "trg_assert_cash_session_open"();

-- ---- 2. Movimiento de caja <-> cuenta corriente del proveedor (al insertar el movimiento) ----------------------
-- Un SUPPLIER_PAYMENT apunta a un PAYMENT y un SUPPLIER_REFUND a un REFUND, los dos con efectivo de la caja
-- (payment_source = CASH_REGISTER) y el mismo importe. Los signos son los de docs/api/proveedores.md 15.7:
-- el pago es negativo en la cuenta (baja la deuda) y la devolución positiva; el movimiento de caja siempre es positivo.
-- Lo que ya controlan los CHECK de cash_movements NO se repite acá: que ambos motivos lleven supplier_account_entry_id,
-- el sentido (OUT para el pago, IN para la devolución) y que cualquier otro motivo no tenga vínculo.
CREATE FUNCTION "trg_assert_cash_movement_matches_entry"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_type    "supplier_entry_type";
  v_source  "supplier_payment_source";
  v_amount  numeric;
  v_expected_type "supplier_entry_type";
  v_expected_amount numeric;
BEGIN
  IF NEW."reason" NOT IN ('SUPPLIER_PAYMENT', 'SUPPLIER_REFUND') OR NEW."supplier_account_entry_id" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT "type", "payment_source", "amount" INTO v_type, v_source, v_amount
  FROM "supplier_account_entries" WHERE "id" = NEW."supplier_account_entry_id";
  -- Si el asiento no existe, lo informa la clave foránea.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF NEW."reason" = 'SUPPLIER_PAYMENT' THEN
    v_expected_type := 'PAYMENT';
    v_expected_amount := -NEW."amount";
  ELSE
    v_expected_type := 'REFUND';
    v_expected_amount := NEW."amount";
  END IF;

  IF v_type IS DISTINCT FROM v_expected_type
     OR v_source IS DISTINCT FROM 'CASH_REGISTER'
     OR v_amount IS DISTINCT FROM v_expected_amount THEN
    RAISE EXCEPTION 'CASH_MOVEMENT_ENTRY_MISMATCH'
      USING ERRCODE = 'P0001',
            DETAIL = format(
              'Un movimiento %s de %s tiene que apuntar a un asiento %s con origen CASH_REGISTER e importe %s; el asiento %s es %s, origen %s, importe %s.',
              NEW."reason", NEW."amount", v_expected_type, v_expected_amount,
              NEW."supplier_account_entry_id", v_type, v_source, v_amount);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "cash_movements_matches_entry"
  BEFORE INSERT ON "cash_movements"
  FOR EACH ROW EXECUTE FUNCTION "trg_assert_cash_movement_matches_entry"();

-- ---- 3. Cuenta corriente <-> caja (al confirmar la transacción) -----------------------------------------------
-- Un pago o una devolución con efectivo de la caja TIENE que tener su movimiento de caja. El asiento se inserta antes
-- que el movimiento (el movimiento apunta al asiento), así que la comprobación es DIFERIDA: corre al confirmar
-- (COMMIT), cuando los dos ya están en la misma transacción.
CREATE FUNCTION "trg_assert_entry_has_cash_movement"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "cash_movements" WHERE "supplier_account_entry_id" = NEW."id") THEN
    RAISE EXCEPTION 'SUPPLIER_ENTRY_WITHOUT_CASH_MOVEMENT'
      USING ERRCODE = 'P0001',
            DETAIL = format('El asiento %s (%s, origen CASH_REGISTER) no tiene su movimiento de caja.', NEW."id", NEW."type");
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "supplier_entries_cash_movement_required"
  AFTER INSERT ON "supplier_account_entries"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW."type" IN ('PAYMENT', 'REFUND') AND NEW."payment_source" = 'CASH_REGISTER')
  EXECUTE FUNCTION "trg_assert_entry_has_cash_movement"();
