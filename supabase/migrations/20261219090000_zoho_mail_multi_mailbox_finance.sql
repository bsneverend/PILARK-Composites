-- Allow multiple isolated Zoho Mail mailboxes (id=1: sales@pilarkomposit.com, id=2: finance@pilarkomposit.com)
ALTER TABLE public.zoho_mail_oauth_tokens
  DROP CONSTRAINT IF EXISTS zoho_mail_oauth_tokens_id_check;

ALTER TABLE public.zoho_mail_oauth_tokens
  ADD CONSTRAINT zoho_mail_oauth_tokens_id_check CHECK (id >= 1 AND id <= 10);

CREATE UNIQUE INDEX IF NOT EXISTS zoho_mail_oauth_tokens_mailbox_email_uidx
  ON public.zoho_mail_oauth_tokens (lower(mailbox_email));
