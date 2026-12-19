-- Keep lead records inaccessible to public and ordinary authenticated API roles.
-- The application server uses the Supabase service_role key after its own access gate.
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS leads_anon_all ON public.leads;
DROP POLICY IF EXISTS leads_authenticated_all ON public.leads;
