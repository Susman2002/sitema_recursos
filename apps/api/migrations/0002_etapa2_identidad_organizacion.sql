-- Etapa 2: identidad, control de acceso y estructura institucional.
-- No incluye saldos ni boletas (Etapas 3 y 4).
-- Días calendario usan DATE; instantes usan TIMESTAMPTZ.

CREATE TABLE roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE CHECK (code IN ('ADMIN', 'RRHH', 'APROBADOR', 'FUNCIONARIO')),
  name TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE role_permissions (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  token_version INTEGER NOT NULL DEFAULT 0 CHECK (token_version >= 0),
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX users_email_lower_uidx ON users (lower(email));

CREATE TABLE user_roles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by_id UUID REFERENCES refresh_tokens(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id, expires_at);

CREATE TABLE departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  parent_id UUID REFERENCES departments(id) ON DELETE RESTRICT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX departments_parent_idx ON departments (parent_id);

CREATE TABLE employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  institutional_id TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  position TEXT NOT NULL,
  hire_date DATE NOT NULL,
  recognized_seniority_date DATE NOT NULL,
  employment_status TEXT NOT NULL DEFAULT 'ACTIVO'
    CHECK (employment_status IN ('ACTIVO', 'INACTIVO')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX employees_department_idx ON employees (department_id);
CREATE INDEX employees_name_idx ON employees (last_name, first_name);

CREATE TABLE employee_supervisors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  supervisor_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  valid_from DATE NOT NULL,
  valid_to DATE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT employee_supervisors_not_self CHECK (employee_id <> supervisor_id),
  CONSTRAINT employee_supervisors_valid_range CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CONSTRAINT employee_supervisors_unique_start UNIQUE (employee_id, valid_from)
);

CREATE INDEX employee_supervisors_supervisor_idx ON employee_supervisors (supervisor_id, valid_from, valid_to);
CREATE INDEX employee_supervisors_employee_idx ON employee_supervisors (employee_id, valid_from, valid_to);

CREATE TABLE employment_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  effective_date DATE NOT NULL,
  employment_status TEXT NOT NULL CHECK (employment_status IN ('ACTIVO', 'INACTIVO')),
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  position TEXT NOT NULL,
  recognized_seniority_date DATE NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX employment_records_employee_idx ON employment_records (employee_id, effective_date DESC, created_at DESC);

CREATE TABLE audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILURE', 'DENIED')),
  detail JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);
CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_user_id, created_at DESC);

-- Catálogo base de roles y permisos (datos del sistema, no eliminables desde la API).
INSERT INTO roles (code, name, description) VALUES
  ('ADMIN', 'Administrador', 'Jefe de RR. HH. y administración global autorizada'),
  ('RRHH', 'Recursos Humanos', 'Personal autorizado de Recursos Humanos'),
  ('APROBADOR', 'Aprobador', 'Inmediato superior asignado'),
  ('FUNCIONARIO', 'Funcionario', 'Solicitante y usuario final');

INSERT INTO permissions (code, description) VALUES
  ('users.manage', 'Gestionar usuarios y asignaciones de roles'),
  ('audit.read', 'Consultar el registro de auditoría'),
  ('departments.read', 'Consultar unidades organizacionales'),
  ('departments.write', 'Crear y modificar unidades organizacionales'),
  ('employees.read', 'Consultar todos los funcionarios'),
  ('employees.write', 'Crear y modificar funcionarios'),
  ('employees.read.scope', 'Consultar subordinados vigentes asignados'),
  ('hierarchy.write', 'Gestionar asignaciones de superior inmediato');

-- ADMIN recibe todos los permisos; RRHH no administra usuarios ni lee auditoría.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.code = 'ADMIN'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('departments.read', 'departments.write', 'employees.read', 'employees.write', 'hierarchy.write')
WHERE r.code = 'RRHH'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('departments.read', 'employees.read.scope')
WHERE r.code = 'APROBADOR'
ON CONFLICT DO NOTHING;
