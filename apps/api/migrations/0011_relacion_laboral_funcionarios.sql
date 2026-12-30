-- ---------------------------------------------------------------------------
-- 0011: relación laboral del funcionario (Item, Eventual, Contrato)
--
-- Reglas:
--   - ITEM: requiere número de ítem entero positivo.
--   - EVENTUAL: requiere tiempo en meses entero entre 1 y 11 (no 12 o más).
--   - CONTRATO: requiere tipo de relación ESTATUTARIA o ADMINISTRATIVA_CIVIL.
--
-- Los campos son opcionales en base de datos para no inventar datos de
-- funcionarios existentes; la API exige la relación laboral al crear un
-- funcionario y valida la consistencia al actualizarla.
-- ---------------------------------------------------------------------------

ALTER TABLE employees
  ADD COLUMN labor_relation_type TEXT,
  ADD COLUMN item_number INTEGER,
  ADD COLUMN eventual_months INTEGER,
  ADD COLUMN contract_relation_type TEXT;

ALTER TABLE employees
  ADD CONSTRAINT employees_labor_relation_type_check
  CHECK (
    labor_relation_type IS NULL
    OR labor_relation_type IN ('ITEM', 'EVENTUAL', 'CONTRATO')
  ),
  ADD CONSTRAINT employees_contract_relation_type_check
  CHECK (
    contract_relation_type IS NULL
    OR contract_relation_type IN ('ESTATUTARIA', 'ADMINISTRATIVA_CIVIL')
  ),
  ADD CONSTRAINT employees_labor_relation_fields_check
  CHECK (
    (
      labor_relation_type IS NULL
      AND item_number IS NULL
      AND eventual_months IS NULL
      AND contract_relation_type IS NULL
    )
    OR (
      labor_relation_type = 'ITEM'
      AND item_number IS NOT NULL
      AND item_number > 0
      AND eventual_months IS NULL
      AND contract_relation_type IS NULL
    )
    OR (
      labor_relation_type = 'EVENTUAL'
      AND eventual_months IS NOT NULL
      AND eventual_months >= 1
      AND eventual_months < 12
      AND item_number IS NULL
      AND contract_relation_type IS NULL
    )
    OR (
      labor_relation_type = 'CONTRATO'
      AND contract_relation_type IS NOT NULL
      AND item_number IS NULL
      AND eventual_months IS NULL
    )
  );

ALTER TABLE employment_records
  ADD COLUMN labor_relation_type TEXT,
  ADD COLUMN item_number INTEGER,
  ADD COLUMN eventual_months INTEGER,
  ADD COLUMN contract_relation_type TEXT;

ALTER TABLE employment_records
  ADD CONSTRAINT employment_records_labor_relation_type_check
  CHECK (
    labor_relation_type IS NULL
    OR labor_relation_type IN ('ITEM', 'EVENTUAL', 'CONTRATO')
  ),
  ADD CONSTRAINT employment_records_contract_relation_type_check
  CHECK (
    contract_relation_type IS NULL
    OR contract_relation_type IN ('ESTATUTARIA', 'ADMINISTRATIVA_CIVIL')
  ),
  ADD CONSTRAINT employment_records_labor_relation_fields_check
  CHECK (
    (
      labor_relation_type IS NULL
      AND item_number IS NULL
      AND eventual_months IS NULL
      AND contract_relation_type IS NULL
    )
    OR (
      labor_relation_type = 'ITEM'
      AND item_number IS NOT NULL
      AND item_number > 0
      AND eventual_months IS NULL
      AND contract_relation_type IS NULL
    )
    OR (
      labor_relation_type = 'EVENTUAL'
      AND eventual_months IS NOT NULL
      AND eventual_months >= 1
      AND eventual_months < 12
      AND item_number IS NULL
      AND contract_relation_type IS NULL
    )
    OR (
      labor_relation_type = 'CONTRATO'
      AND contract_relation_type IS NOT NULL
      AND item_number IS NULL
      AND eventual_months IS NULL
    )
  );
