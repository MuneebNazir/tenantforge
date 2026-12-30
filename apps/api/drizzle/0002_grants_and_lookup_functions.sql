-- Hand-written: what the Drizzle schema cannot express. Runs as tf_migrator.

-- Table privileges for the API role. The init script also sets default privileges, which cover
-- tables created later; this makes the current tables correct even if those were missing.
-- Drizzle's own migrations table is in the "drizzle" schema and stays out of tf_app's reach.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tf_app;
--> statement-breakpoint

-- Lookups that must work before a tenant is known. SECURITY DEFINER makes them run as
-- tf_migrator, the table owner, which RLS does not apply to (FORCE ROW LEVEL SECURITY is off).
-- Each one returns at most the single row whose secret hash the caller already has.
--
-- search_path is pinned to pg_catalog, with pg_temp last so temporary objects cannot shadow
-- anything. citext lives in "public", so it is schema-qualified like every table and enum here.

CREATE FUNCTION public.auth_find_api_key(hash text)
RETURNS TABLE (
  id uuid,
  tenant_id uuid,
  scopes text[],
  expires_at timestamptz,
  revoked_at timestamptz,
  plan public.plan
)
LANGUAGE sql
STABLE
STRICT
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT k.id, k.tenant_id, k.scopes, k.expires_at, k.revoked_at, t.plan
  FROM public.api_keys k
  JOIN public.tenants t ON t.id = k.tenant_id
  WHERE k.key_hash = hash
$$;
--> statement-breakpoint

CREATE FUNCTION public.auth_find_invitation(hash text)
RETURNS TABLE (
  id uuid,
  tenant_id uuid,
  tenant_name text,
  email public.citext,
  role public.role,
  expires_at timestamptz,
  accepted_at timestamptz,
  revoked_at timestamptz
)
LANGUAGE sql
STABLE
STRICT
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT i.id, i.tenant_id, t.name, i.email, i.role, i.expires_at, i.accepted_at, i.revoked_at
  FROM public.invitations i
  JOIN public.tenants t ON t.id = i.tenant_id
  WHERE i.token_hash = hash
$$;
--> statement-breakpoint

-- Functions are executable by PUBLIC unless revoked.
REVOKE ALL ON FUNCTION public.auth_find_api_key(text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.auth_find_invitation(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.auth_find_api_key(text) TO tf_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.auth_find_invitation(text) TO tf_app;
