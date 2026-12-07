ALTER TABLE public.songs ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.songs ADD COLUMN IF NOT EXISTS style jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.songs ADD COLUMN IF NOT EXISTS sync_times double precision[];
NOTIFY pgrst, 'reload schema';
