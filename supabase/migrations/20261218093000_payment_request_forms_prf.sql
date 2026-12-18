-- ============================================================================
-- PILARK Composites — Payment Request Form (PRF) System
-- Uses the official shared Document Register sequence (pilark_global) so every
-- PRF number follows the exact same sequence as QL / PO / Company Letters:
--   PRF.022.1812.26  ('PRF.' || lpad(seq, 3, '0') || '.' || DDMM || '.' || YY)
-- Supports BOTH PO-linked PRFs (DP / Pelunasan / Termin) AND Non-PO Direct PRFs
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.payment_request_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prf_no text NOT NULL UNIQUE,
  prf_date date NOT NULL DEFAULT current_date,
  due_date date,
  request_category text NOT NULL DEFAULT 'vendor_payment'
    CHECK (request_category IN ('po_dp', 'po_pelunasan', 'vendor_bill', 'vendor_payment', 'operational', 'reimbursement_batch', 'other')),
  purchase_order_id uuid REFERENCES public.purchase_orders(id) ON DELETE SET NULL,
  po_number text,
  partner_id uuid REFERENCES public.accounting_partners(id) ON DELETE SET NULL,
  payee_name text NOT NULL,
  bank_name text,
  bank_account_no text,
  bank_account_holder text,
  payment_stage text DEFAULT 'FULL',
  percentage numeric(7,3),
  currency_code text NOT NULL DEFAULT 'IDR',
  subtotal numeric(18,2) NOT NULL DEFAULT 0,
  tax_amount numeric(18,2) NOT NULL DEFAULT 0,
  total_amount numeric(18,2) NOT NULL DEFAULT 0,
  purpose text NOT NULL,
  reference_no text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  requester_name text,
  department text DEFAULT 'Finance & Accounting',
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'submitted', 'approved', 'paid', 'rejected', 'cancelled')),
  prepared_by text,
  reviewed_by text,
  approved_by text,
  submitted_at timestamptz,
  approved_at timestamptz,
  paid_at timestamptz,
  rejected_at timestamptz,
  odoo_bill_id bigint,
  odoo_bill_name text,
  odoo_payment_id bigint,
  odoo_payment_name text,
  odoo_journal_name text,
  payment_reference text,
  attachment_url text,
  created_by_source text NOT NULL DEFAULT 'cms',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_prf_date ON public.payment_request_forms(prf_date DESC);
CREATE INDEX IF NOT EXISTS idx_prf_status ON public.payment_request_forms(status);
CREATE INDEX IF NOT EXISTS idx_prf_po ON public.payment_request_forms(purchase_order_id);
CREATE INDEX IF NOT EXISTS idx_prf_partner ON public.payment_request_forms(partner_id);

ALTER TABLE public.payment_request_forms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "authenticated read payment_request_forms" ON public.payment_request_forms;
CREATE POLICY "authenticated read payment_request_forms"
  ON public.payment_request_forms FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "authenticated insert payment_request_forms" ON public.payment_request_forms;
CREATE POLICY "authenticated insert payment_request_forms"
  ON public.payment_request_forms FOR INSERT TO authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "authenticated update payment_request_forms" ON public.payment_request_forms;
CREATE POLICY "authenticated update payment_request_forms"
  ON public.payment_request_forms FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

-- Preview next PRF number WITHOUT incrementing pilark_global counter
CREATE OR REPLACE FUNCTION public.preview_payment_request_form_no(p_date date DEFAULT current_date)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  seq integer;
  d date := coalesce(p_date, current_date);
BEGIN
  SELECT coalesce(last_sequence, 0) + 1
    INTO seq
    FROM public.shared_document_number_counter
   WHERE counter_key = 'pilark_global';

  IF seq IS NULL THEN
    seq := 1;
  END IF;

  RETURN 'PRF.' || lpad(seq::text, 3, '0') || '.' || to_char(d, 'DDMM') || '.' || to_char(d, 'YY');
END;
$$;

-- Atomically allocate next PRF number from pilark_global Document Register counter
CREATE OR REPLACE FUNCTION public.next_payment_request_form_no(p_date date DEFAULT current_date)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  seq integer;
  d date := coalesce(p_date, current_date);
  base text;
  candidate text;
  suffix_no integer := 0;
BEGIN
  INSERT INTO public.shared_document_number_counter(counter_key, last_sequence)
  VALUES ('pilark_global', 1)
  ON CONFLICT (counter_key) DO UPDATE
    SET last_sequence = public.shared_document_number_counter.last_sequence + 1,
        updated_at = now()
  RETURNING last_sequence INTO seq;

  base := 'PRF.' || lpad(seq::text, 3, '0') || '.' || to_char(d, 'DDMM') || '.' || to_char(d, 'YY');
  candidate := base;

  WHILE EXISTS (SELECT 1 FROM public.payment_request_forms WHERE prf_no = candidate) LOOP
    suffix_no := suffix_no + 1;
    candidate := base || '-' || lpad(suffix_no::text, 2, '0');
  END LOOP;

  RETURN candidate;
END;
$$;

GRANT EXECUTE ON FUNCTION public.preview_payment_request_form_no(date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.next_payment_request_form_no(date) TO authenticated, service_role;

-- Register Clara & Aria PRF AI Office tool policies
INSERT INTO public.ai_office_policies (tool_name, agent_key, label, description, cms_module, risk_level, execution_policy)
VALUES
  (
    'prf_list_and_search',
    'finance',
    'List & Search Payment Request Forms (PRF)',
    'Search and inspect Payment Request Forms (PRF) in PILARK CMS, preview the next Document Register PRF number, and view confirmed POs eligible for PRF.',
    'finance',
    'low',
    'auto'
  ),
  (
    'prf_create_or_update_draft',
    'finance',
    'Create / Edit Draft Payment Request Form (PRF)',
    'Create a new Payment Request Form (PRF) using the official shared Document Register sequence (PRF.XXX.DDMM.YY) for PO-linked or Non-PO vendor payments, or update an existing Draft PRF in CMS.',
    'finance',
    'medium',
    'auto'
  ),
  (
    'prf_send_official_pdf_wa',
    'finance',
    'Generate & Send Official PRF A4 PDF via WhatsApp',
    'Render a boardroom-grade PILARK Composites Payment Request Form (PRF) A4 PDF + HD PNG preview (with Terbilang, bank details, signature matrix, and optional Odoo Bill attachment) and deliver directly to authorized WhatsApp chat.',
    'finance',
    'low',
    'auto'
  ),
  (
    'prf_update_status',
    'finance',
    'Submit / Approve / Mark Paid PRF',
    'Update Payment Request Form status (submitted, approved, paid, rejected, cancelled) and record Odoo payment linkage after explicit Management / Finance Manager confirmation.',
    'finance',
    'high',
    'auto'
  )
ON CONFLICT (tool_name) DO UPDATE
SET
  label = EXCLUDED.label,
  description = EXCLUDED.description,
  risk_level = EXCLUDED.risk_level,
  execution_policy = EXCLUDED.execution_policy,
  updated_at = now();

UPDATE public.ai_office_agents
SET allowed_tools = (
  SELECT jsonb_agg(DISTINCT elem)
  FROM jsonb_array_elements_text(
    COALESCE(allowed_tools, '[]'::jsonb) ||
    '["prf_list_and_search","prf_create_or_update_draft","prf_send_official_pdf_wa","prf_update_status"]'::jsonb
  ) AS elem
)
WHERE agent_key IN ('finance', 'coo');
