-- ============================================================================
-- PILARK AI Office — Safe Approval-Gated Schema Manager (custom_* Tables)
-- ============================================================================
-- Lets AI staff create brand-new PostgreSQL tables (prefix custom_*) and add
-- new columns on demand AFTER explicit Director/Management approval in WA,
-- with automatic PostgREST schema reload so office_universal_cms_bridge can
-- read/insert/update/delete rows immediately!
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.ai_office_custom_tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name TEXT NOT NULL UNIQUE,
  description TEXT,
  columns_meta JSONB NOT NULL DEFAULT '[]'::JSONB,
  created_by_agent TEXT,
  approved_by_wa_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.ai_office_create_custom_table(
  p_table_name TEXT,
  p_columns JSONB,
  p_description TEXT DEFAULT NULL,
  p_agent_key TEXT DEFAULT 'coo',
  p_approved_by_wa_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table TEXT := lower(trim(coalesce(p_table_name, '')));
  v_col JSONB;
  v_col_name TEXT;
  v_col_type TEXT;
  v_sql_type TEXT;
  v_nullable BOOLEAN;
  v_col_defs TEXT[] := ARRAY[
    'id UUID PRIMARY KEY DEFAULT gen_random_uuid()',
    'created_at TIMESTAMPTZ NOT NULL DEFAULT now()',
    'updated_at TIMESTAMPTZ NOT NULL DEFAULT now()'
  ];
  v_ddl TEXT;
BEGIN
  IF v_table !~ '^custom_[a-z][a-z0-9_]{1,48}$' THEN
    RAISE EXCEPTION 'Nama tabel harus diawali custom_ dan hanya huruf kecil/angka/underscore (contoh: custom_garansi_proyek).';
  END IF;

  IF p_columns IS NULL OR jsonb_typeof(p_columns) <> 'array' OR jsonb_array_length(p_columns) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 kolom wajib didefinisikan dalam p_columns.';
  END IF;

  IF jsonb_array_length(p_columns) > 25 THEN
    RAISE EXCEPTION 'Maksimal 25 kolom per tabel custom.';
  END IF;

  FOR v_col IN SELECT * FROM jsonb_array_elements(p_columns)
  LOOP
    v_col_name := lower(trim(coalesce(v_col->>'name', '')));
    v_col_type := lower(trim(coalesce(v_col->>'type', 'text')));
    v_nullable := coalesce((v_col->>'nullable')::BOOLEAN, true);

    IF v_col_name !~ '^[a-z][a-z0-9_]{0,48}$' THEN
      RAISE EXCEPTION 'Nama kolom tidak valid: %', v_col_name;
    END IF;
    IF v_col_name IN ('id', 'created_at', 'updated_at') THEN
      CONTINUE;
    END IF;

    v_sql_type := CASE v_col_type
      WHEN 'text' THEN 'TEXT'
      WHEN 'string' THEN 'TEXT'
      WHEN 'number' THEN 'NUMERIC'
      WHEN 'numeric' THEN 'NUMERIC'
      WHEN 'decimal' THEN 'NUMERIC'
      WHEN 'integer' THEN 'INTEGER'
      WHEN 'int' THEN 'INTEGER'
      WHEN 'boolean' THEN 'BOOLEAN'
      WHEN 'bool' THEN 'BOOLEAN'
      WHEN 'date' THEN 'DATE'
      WHEN 'timestamp' THEN 'TIMESTAMPTZ'
      WHEN 'timestamptz' THEN 'TIMESTAMPTZ'
      WHEN 'json' THEN 'JSONB'
      WHEN 'jsonb' THEN 'JSONB'
      ELSE NULL
    END;

    IF v_sql_type IS NULL THEN
      RAISE EXCEPTION 'Tipe kolom tidak didukung: % (gunakan: text, numeric, integer, boolean, date, timestamptz, jsonb)', v_col_type;
    END IF;

    v_col_defs := array_append(
      v_col_defs,
      format('%I %s%s', v_col_name, v_sql_type, CASE WHEN v_nullable THEN '' ELSE ' NOT NULL' END)
    );
  END LOOP;

  v_ddl := format('CREATE TABLE IF NOT EXISTS public.%I (%s);', v_table, array_to_string(v_col_defs, ', '));
  EXECUTE v_ddl;

  -- Enable RLS & allow authenticated CMS users / service_role cleanly
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_table);
  EXECUTE format('DROP POLICY IF EXISTS ai_office_custom_auth_all ON public.%I;', v_table);
  EXECUTE format(
    'CREATE POLICY ai_office_custom_auth_all ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true);',
    v_table
  );

  INSERT INTO public.ai_office_custom_tables (table_name, description, columns_meta, created_by_agent, approved_by_wa_id, updated_at)
  VALUES (v_table, p_description, p_columns, p_agent_key, p_approved_by_wa_id, now())
  ON CONFLICT (table_name) DO UPDATE
  SET description = coalesce(EXCLUDED.description, public.ai_office_custom_tables.description),
      columns_meta = EXCLUDED.columns_meta,
      updated_at = now();

  -- Immediately reload PostgREST schema cache so Supabase REST client sees the table right away!
  PERFORM pg_notify('pgrst', 'reload schema');

  RETURN jsonb_build_object(
    'ok', true,
    'table_name', v_table,
    'ddl', v_ddl,
    'reloaded_schema', true
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.ai_office_add_custom_column(
  p_table_name TEXT,
  p_column_name TEXT,
  p_column_type TEXT DEFAULT 'text'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table TEXT := lower(trim(coalesce(p_table_name, '')));
  v_col TEXT := lower(trim(coalesce(p_column_name, '')));
  v_type TEXT := lower(trim(coalesce(p_column_type, 'text')));
  v_sql_type TEXT;
  v_ddl TEXT;
BEGIN
  IF v_table !~ '^custom_[a-z][a-z0-9_]{1,48}$' THEN
    RAISE EXCEPTION 'Penambahan kolom otomatis hanya diizinkan pada tabel custom_* demi melindungi tabel inti ERP.';
  END IF;
  IF v_col !~ '^[a-z][a-z0-9_]{0,48}$' OR v_col IN ('id', 'created_at', 'updated_at') THEN
    RAISE EXCEPTION 'Nama kolom tidak valid: %', v_col;
  END IF;

  v_sql_type := CASE v_type
    WHEN 'text' THEN 'TEXT'
    WHEN 'string' THEN 'TEXT'
    WHEN 'number' THEN 'NUMERIC'
    WHEN 'numeric' THEN 'NUMERIC'
    WHEN 'decimal' THEN 'NUMERIC'
    WHEN 'integer' THEN 'INTEGER'
    WHEN 'int' THEN 'INTEGER'
    WHEN 'boolean' THEN 'BOOLEAN'
    WHEN 'bool' THEN 'BOOLEAN'
    WHEN 'date' THEN 'DATE'
    WHEN 'timestamp' THEN 'TIMESTAMPTZ'
    WHEN 'timestamptz' THEN 'TIMESTAMPTZ'
    WHEN 'json' THEN 'JSONB'
    WHEN 'jsonb' THEN 'JSONB'
    ELSE NULL
  END;

  IF v_sql_type IS NULL THEN
    RAISE EXCEPTION 'Tipe kolom tidak didukung: %', v_type;
  END IF;

  v_ddl := format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS %I %s;', v_table, v_col, v_sql_type);
  EXECUTE v_ddl;

  UPDATE public.ai_office_custom_tables
  SET columns_meta = columns_meta || jsonb_build_array(jsonb_build_object('name', v_col, 'type', v_type)),
      updated_at = now()
  WHERE table_name = v_table;

  PERFORM pg_notify('pgrst', 'reload schema');

  RETURN jsonb_build_object(
    'ok', true,
    'table_name', v_table,
    'column_name', v_col,
    'sql_type', v_sql_type,
    'reloaded_schema', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ai_office_create_custom_table(TEXT, JSONB, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_office_create_custom_table(TEXT, JSONB, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.ai_office_add_custom_column(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_office_add_custom_column(TEXT, TEXT, TEXT) TO service_role;
