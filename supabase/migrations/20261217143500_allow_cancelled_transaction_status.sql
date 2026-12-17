-- Allow 'cancelled' status in public.odoo_transaction_inputs so deleted WA reimbursement drafts
-- can be marked cancelled cleanly without violating odoo_transaction_inputs_status_check.
ALTER TABLE public.odoo_transaction_inputs
  DROP CONSTRAINT IF EXISTS odoo_transaction_inputs_status_check;

ALTER TABLE public.odoo_transaction_inputs
  ADD CONSTRAINT odoo_transaction_inputs_status_check
  CHECK (
    status = ANY (
      ARRAY[
        'draft'::text,
        'scanned'::text,
        'reviewed'::text,
        'submitted'::text,
        'approved'::text,
        'posted'::text,
        'paid'::text,
        'rejected'::text,
        'cancelled'::text,
        'error'::text
      ]
    )
  );
