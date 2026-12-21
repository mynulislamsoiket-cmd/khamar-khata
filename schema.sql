CREATE TABLE IF NOT EXISTS farm (
    id int PRIMARY KEY DEFAULT 1 CHECK(id = 1),
    name text NOT NULL,
    threshold numeric(12,2) NOT NULL DEFAULT 100 CHECK(threshold >= 0)
);
CREATE TABLE IF NOT EXISTS staff (
    id serial PRIMARY KEY,
    username text UNIQUE NOT NULL,
    name text NOT NULL,
    password_hash text NOT NULL,
    role text NOT NULL CHECK(role IN ('admin','employee')),
    active boolean NOT NULL DEFAULT true,
    failures integer NOT NULL DEFAULT 0,
    locked_until timestamptz
);
CREATE TABLE IF NOT EXISTS sessions (
    digest text PRIMARY KEY,
    staff_id int REFERENCES staff NOT NULL,
    expires timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS items (
    item text PRIMARY KEY CHECK(item IN ('chicken','duck','egg','feed'))
);
INSERT INTO items VALUES ('chicken'),('duck'),('egg'),('feed') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS movements (
    id bigserial PRIMARY KEY,
    request_id uuid NOT NULL UNIQUE,
    day date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    item text NOT NULL REFERENCES items,
    kind text NOT NULL CHECK(kind IN ('add','remove','use','waste')),
    quantity numeric(12,2) NOT NULL CHECK(quantity > 0 AND quantity < 10000000000),
    delta numeric(12,2) GENERATED ALWAYS AS
        (CASE WHEN kind='add' THEN quantity ELSE -quantity END) STORED,
    note text NOT NULL DEFAULT '',
    author int NOT NULL REFERENCES staff,
    void_by int REFERENCES staff,
    void_at timestamptz,
    void_reason text,
    CHECK(item='feed' OR (quantity=trunc(quantity) AND kind <> 'use'))
);
CREATE INDEX IF NOT EXISTS item_history ON movements(item,day,id) WHERE void_by IS NULL;
CREATE INDEX IF NOT EXISTS daily_log ON movements(day DESC,id DESC);
