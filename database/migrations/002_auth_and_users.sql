-- ============================================================================
-- Migration: 002_auth_and_users.sql
-- Module   : Module 1 – Authentication & User Management
-- Tables   : roles, permissions, role_permissions, users,
--            user_sessions, user_activity_logs
-- ============================================================================

-- Generic updated_at trigger function
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Roles (extensible for future roles: BRANCH_MANAGER, ACCOUNTANT, KITCHEN_STAFF, etc.)
CREATE TABLE IF NOT EXISTS roles (
    id              SERIAL PRIMARY KEY,
    role_name       VARCHAR(50)  NOT NULL UNIQUE,
    display_name    VARCHAR(100) NOT NULL,
    description     TEXT,
    is_system       BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Fine-grained permissions for RBAC
CREATE TABLE IF NOT EXISTS permissions (
    id              SERIAL PRIMARY KEY,
    permission_name VARCHAR(80)  NOT NULL UNIQUE,
    module_name     VARCHAR(50)  NOT NULL,
    description     TEXT,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Role <-> Permission mapping
CREATE TABLE IF NOT EXISTS role_permissions (
    id              SERIAL PRIMARY KEY,
    role_id         INTEGER      NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission_id   INTEGER      NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (role_id, permission_id)
);

-- Users
CREATE TABLE IF NOT EXISTS users (
    id                      SERIAL PRIMARY KEY,
    full_name               VARCHAR(150) NOT NULL,
    username                VARCHAR(60)  NOT NULL,
    email                   VARCHAR(180) NULL,
    phone                   VARCHAR(20)  NULL,
    password_hash           TEXT         NULL,
    pin_hash                TEXT         NULL,
    role_id                 INTEGER      NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
    branch_id               INTEGER      NULL REFERENCES branches(id) ON DELETE RESTRICT,
    pos_counter_id          INTEGER      NULL REFERENCES pos_counters(id) ON DELETE RESTRICT,
    is_active               BOOLEAN      NOT NULL DEFAULT TRUE,
    failed_login_attempts   INTEGER      NOT NULL DEFAULT 0,
    locked_until            TIMESTAMPTZ  NULL,
    last_login_at           TIMESTAMPTZ  NULL,
    password_updated_at     TIMESTAMPTZ  NULL,
    pin_updated_at          TIMESTAMPTZ  NULL,
    created_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Case-insensitive uniqueness on username and email (when email is provided)
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_lower
    ON users (LOWER(username));

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower
    ON users (LOWER(email))
    WHERE email IS NOT NULL AND email <> '';

CREATE INDEX IF NOT EXISTS idx_users_role_id        ON users(role_id);
CREATE INDEX IF NOT EXISTS idx_users_branch_id      ON users(branch_id);
CREATE INDEX IF NOT EXISTS idx_users_pos_counter_id ON users(pos_counter_id);
CREATE INDEX IF NOT EXISTS idx_users_is_active      ON users(is_active);

-- Server-side revocable sessions (stores only SHA-256 hash of JWT jti, never raw tokens)
CREATE TABLE IF NOT EXISTS user_sessions (
    id              SERIAL PRIMARY KEY,
    user_id         INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_id_hash   CHAR(64)     NOT NULL UNIQUE,
    ip_address      VARCHAR(64)  NULL,
    user_agent      TEXT         NULL,
    expires_at      TIMESTAMPTZ  NOT NULL,
    revoked_at      TIMESTAMPTZ  NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id    ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions(expires_at);

-- Audit & activity trail (never store passwords, PINs, or tokens in description)
CREATE TABLE IF NOT EXISTS user_activity_logs (
    id              BIGSERIAL PRIMARY KEY,
    user_id         INTEGER      NULL REFERENCES users(id) ON DELETE SET NULL,
    actor_user_id   INTEGER      NULL REFERENCES users(id) ON DELETE SET NULL,
    activity_type   VARCHAR(60)  NOT NULL,
    description     TEXT         NOT NULL,
    ip_address      VARCHAR(64)  NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_activity_user_id    ON user_activity_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_user_activity_actor_id   ON user_activity_logs(actor_user_id);
CREATE INDEX IF NOT EXISTS idx_user_activity_type       ON user_activity_logs(activity_type);
CREATE INDEX IF NOT EXISTS idx_user_activity_created_at ON user_activity_logs(created_at DESC);

-- Triggers for updated_at
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_branches_updated_at') THEN
        CREATE TRIGGER trg_branches_updated_at
            BEFORE UPDATE ON branches FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_brands_updated_at') THEN
        CREATE TRIGGER trg_brands_updated_at
            BEFORE UPDATE ON brands FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_pos_counters_updated_at') THEN
        CREATE TRIGGER trg_pos_counters_updated_at
            BEFORE UPDATE ON pos_counters FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_roles_updated_at') THEN
        CREATE TRIGGER trg_roles_updated_at
            BEFORE UPDATE ON roles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_users_updated_at') THEN
        CREATE TRIGGER trg_users_updated_at
            BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    END IF;
END;
$$;
