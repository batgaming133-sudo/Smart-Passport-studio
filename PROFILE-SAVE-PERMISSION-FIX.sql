-- Optional database permission hardening / repair for user_profiles.
-- Run in Supabase SQL Editor as project owner if you also want direct authenticated
-- reads and owner-only writes from Supabase clients. The updated app saves through
-- a server-verified service-role route, so this SQL is not required for that route.

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT ON TABLE public.user_profiles TO authenticated;
GRANT INSERT (
  user_id, full_name, mobile_number, gender, date_of_birth,
  preferred_language, country, state, city, profile_photo_url,
  website_language, username, updated_at
) ON TABLE public.user_profiles TO authenticated;
GRANT UPDATE (
  full_name, mobile_number, gender, date_of_birth,
  preferred_language, country, state, city, profile_photo_url,
  website_language, username, updated_at
) ON TABLE public.user_profiles TO authenticated;

DROP POLICY IF EXISTS "Users can view own profile" ON public.user_profiles;
CREATE POLICY "Users can view own profile"
ON public.user_profiles FOR SELECT TO authenticated
USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.user_profiles;
CREATE POLICY "Users can insert own profile"
ON public.user_profiles FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id AND account_type = 'customer');

DROP POLICY IF EXISTS "Users can update own profile" ON public.user_profiles;
CREATE POLICY "Users can update own profile"
ON public.user_profiles FOR UPDATE TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);
