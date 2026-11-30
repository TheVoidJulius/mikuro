-- Signed-in users only need row-level read/write. TRUNCATE ignores row level security,
-- so remove it (and other unneeded privileges inherited from the project's defaults).
revoke truncate, references, trigger on public.mikuro_user_data from authenticated;
