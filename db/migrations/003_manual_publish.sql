-- Until the YouTube API compliance audit passes, API uploads are forced private (BLOCKERS B-03).
-- Platforms listed here are published by the owner by hand from an emailed "upload pack"; discovery links them.
INSERT INTO system_settings (key, value) VALUES ('manual_publish_platforms', '["youtube"]') ON CONFLICT (key) DO NOTHING;
