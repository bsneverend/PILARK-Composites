-- Employee WhatsApp Reimbursement Directory & Isolated Audit History
-- Lives strictly under Finance -> Expense Center (accounting.manage permission), completely separated from customer WhatsApp Center.

CREATE TABLE IF NOT EXISTS public.employee_whatsapp_directory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_name text NOT NULL,
  wa_phone text NOT NULL UNIQUE,
  department text,
  role_type text NOT NULL DEFAULT 'employee' CHECK (role_type IN ('employee', 'finance', 'manager', 'director')),
  odoo_employee_id bigint,
  odoo_employee_name text,
  odoo_partner_id bigint,
  odoo_partner_name text,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_emp_wa_dir_phone ON public.employee_whatsapp_directory (wa_phone);
CREATE INDEX IF NOT EXISTS idx_emp_wa_dir_active ON public.employee_whatsapp_directory (is_active, employee_name);

ALTER TABLE public.employee_whatsapp_directory ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS employee_wa_dir_read ON public.employee_whatsapp_directory;
CREATE POLICY employee_wa_dir_read ON public.employee_whatsapp_directory
  FOR SELECT TO authenticated
  USING ((SELECT private.cms_has_permission('accounting.manage'::text)));

DROP POLICY IF EXISTS employee_wa_dir_insert ON public.employee_whatsapp_directory;
CREATE POLICY employee_wa_dir_insert ON public.employee_whatsapp_directory
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.cms_has_permission('accounting.manage'::text)));

DROP POLICY IF EXISTS employee_wa_dir_update ON public.employee_whatsapp_directory;
CREATE POLICY employee_wa_dir_update ON public.employee_whatsapp_directory
  FOR UPDATE TO authenticated
  USING ((SELECT private.cms_has_permission('accounting.manage'::text)))
  WITH CHECK ((SELECT private.cms_has_permission('accounting.manage'::text)));

DROP POLICY IF EXISTS employee_wa_dir_delete ON public.employee_whatsapp_directory;
CREATE POLICY employee_wa_dir_delete ON public.employee_whatsapp_directory
  FOR DELETE TO authenticated
  USING ((SELECT private.cms_has_permission('accounting.manage'::text)));

CREATE TABLE IF NOT EXISTS public.employee_reimbursement_wa_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid REFERENCES public.employee_whatsapp_directory(id) ON DELETE SET NULL,
  employee_name text NOT NULL,
  wa_phone text NOT NULL,
  wa_message_id text UNIQUE,
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  message_type text NOT NULL DEFAULT 'text',
  caption_or_text text,
  media_id text,
  receipt_path text,
  receipt_name text,
  mime_type text,
  transaction_input_id uuid REFERENCES public.odoo_transaction_inputs(id) ON DELETE SET NULL,
  extracted_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  processing_status text NOT NULL DEFAULT 'received',
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_emp_reimb_wa_logs_created
  ON public.employee_reimbursement_wa_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_emp_reimb_wa_logs_emp
  ON public.employee_reimbursement_wa_logs (employee_id, created_at DESC);

ALTER TABLE public.employee_reimbursement_wa_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS employee_reimb_wa_logs_read ON public.employee_reimbursement_wa_logs;
CREATE POLICY employee_reimb_wa_logs_read ON public.employee_reimbursement_wa_logs
  FOR SELECT TO authenticated
  USING ((SELECT private.cms_has_permission('accounting.manage'::text)));

DROP POLICY IF EXISTS employee_reimb_wa_logs_update ON public.employee_reimbursement_wa_logs;
CREATE POLICY employee_reimb_wa_logs_update ON public.employee_reimbursement_wa_logs
  FOR UPDATE TO authenticated
  USING ((SELECT private.cms_has_permission('accounting.manage'::text)))
  WITH CHECK ((SELECT private.cms_has_permission('accounting.manage'::text)));

DROP POLICY IF EXISTS employee_reimb_wa_logs_delete ON public.employee_reimbursement_wa_logs;
CREATE POLICY employee_reimb_wa_logs_delete ON public.employee_reimbursement_wa_logs
  FOR DELETE TO authenticated
  USING ((SELECT private.cms_has_permission('accounting.manage'::text)));
