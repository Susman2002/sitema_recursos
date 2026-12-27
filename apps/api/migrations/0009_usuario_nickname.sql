-- Login mediante nombre de usuario (nickname) único, además del correo de contacto.
-- El nickname se genera con la inicial del primer nombre + el primer apellido,
-- sin tildes y en minúsculas; si hay colisión se agrega un sufijo numérico.

ALTER TABLE users ADD COLUMN username TEXT;

DO $$
DECLARE
  r RECORD;
  first_token TEXT;
  last_token TEXT;
  base TEXT;
  candidate TEXT;
  suffix INTEGER;
BEGIN
  FOR r IN SELECT id, first_name, last_name FROM users ORDER BY created_at, id LOOP
    first_token := regexp_replace(
      lower(translate(split_part(trim(r.first_name), ' ', 1),
        'áéíóúüñàèìòùâêîôûäëïöüãõåçýÿ',
        'aeiouunaeiouaeiouaeiouaooacyy')),
      '[^a-z0-9]', '', 'g');
    last_token := regexp_replace(
      lower(translate(split_part(trim(r.last_name), ' ', 1),
        'áéíóúüñàèìòùâêîôûäëïöüãõåçýÿ',
        'aeiouunaeiouaeiouaeiouaooacyy')),
      '[^a-z0-9]', '', 'g');

    IF first_token = '' OR last_token = '' THEN
      base := 'usuario';
    ELSE
      base := left(substr(first_token, 1, 1) || last_token, 45);
    END IF;

    candidate := base;
    suffix := 2;
    WHILE EXISTS (
      SELECT 1 FROM users WHERE username IS NOT NULL AND lower(username) = candidate
    ) LOOP
      candidate := base || suffix::text;
      suffix := suffix + 1;
    END LOOP;

    UPDATE users SET username = candidate WHERE id = r.id;
  END LOOP;
END $$;

ALTER TABLE users ALTER COLUMN username SET NOT NULL;

ALTER TABLE users
  ADD CONSTRAINT users_username_format_chk
  CHECK (username ~ '^[a-z0-9][a-z0-9._-]{1,49}$');

CREATE UNIQUE INDEX users_username_lower_uidx ON users (lower(username));
