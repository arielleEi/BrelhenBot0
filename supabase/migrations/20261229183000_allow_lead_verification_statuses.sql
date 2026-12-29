-- Allow the manual verification statuses used by the UI.
ALTER TABLE public.leads
  DROP CONSTRAINT IF EXISTS leads_status_check;

ALTER TABLE public.leads
  ADD CONSTRAINT leads_status_check
  CHECK (status = ANY (ARRAY['nouveau'::text, 'contacte'::text, 'gagne'::text, 'perdu'::text, 'nowa'::text, 'a_verifier'::text, 'ferme'::text]));
