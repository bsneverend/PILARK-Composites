-- Isolate private Odoo action confirmations strictly per WhatsApp requester
-- so Finance Manager's pending draft actions never leak into Director's chat (or vice versa).
ALTER TABLE public.finance_odoo_private_confirmations
  ADD COLUMN IF NOT EXISTS requested_by_wa_id text;

CREATE INDEX IF NOT EXISTS finance_odoo_private_confirmations_wa_status_idx
  ON public.finance_odoo_private_confirmations (requested_by_wa_id, status, expires_at DESC);

-- Backfill existing pending confirmations created via Finance Manager's private WA channel
UPDATE public.finance_odoo_private_confirmations
SET requested_by_wa_id = (
  SELECT wa_id
  FROM public.finance_whatsapp_private_messages
  WHERE direction = 'inbound' AND wa_id IS NOT NULL
  ORDER BY created_at DESC
  LIMIT 1
)
WHERE requested_by_wa_id IS NULL
  AND status = 'pending';
