-- ---------------------------------------------------------------------------
-- 0012: CI (cédula de identidad) del funcionario
--
-- Reglas:
--   - Entre 6 y 10 caracteres.
--   - Solo números, con letras opcionales únicamente al final.
--   - Nunca puede iniciar con letra.
--
-- La columna es opcional en base de datos para no inventar el CI de
-- funcionarios existentes; la API exige el CI al crear un funcionario y lo
-- valida cuando se actualiza.
-- ---------------------------------------------------------------------------

ALTER TABLE employees
  ADD COLUMN ci TEXT;

ALTER TABLE employees
  ADD CONSTRAINT employees_ci_format_check
  CHECK (
    ci IS NULL
    OR (
      char_length(ci) BETWEEN 6 AND 10
      AND ci ~ '^[0-9]+[A-Z]*$'
    )
  );
