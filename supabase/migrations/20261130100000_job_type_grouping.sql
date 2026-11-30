ALTER TABLE public.job_categories ADD COLUMN IF NOT EXISTS group_name text, ADD COLUMN IF NOT EXISTS group_position integer;
