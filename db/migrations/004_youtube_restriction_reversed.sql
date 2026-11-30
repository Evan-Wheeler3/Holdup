-- Verified 2026-11-30 from the official YouTube Data API revision history (Nov 2, 2026 entry) and the videos.insert
-- reference: uploads from unverified API projects are NO LONGER restricted to private viewing mode.
-- Manual-publish mode therefore stops being the default for YouTube (it remains available as an option).
UPDATE system_settings SET value='[]', updated_at=now(), updated_by='migration 004'
 WHERE key='manual_publish_platforms' AND value='["youtube"]'::jsonb;

INSERT INTO knowledge_findings (kind, topic, platforms, claim, evidence, source_title, source_url, source_tier, published_at, retrieved_at, confidence, limitations, review_by, verification) VALUES
 ('platform_requirement','publishing','{youtube}','Since 2 Nov 2026, videos uploaded via videos.insert from unverified API projects are no longer restricted to private viewing mode (reverses the 28 Jul 2020 policy).','Revision history entry dated November 2, 2026 and videos.insert reference, read in full.','YouTube Data API revision history','https://developers.google.com/youtube/v3/revision_history',1,'2026-11-02','2026-11-30','high','Some uploads may still default to private per the same entry; verify on first live upload.','2027-03-01','primary_page_read'),
 ('platform_requirement','publishing','{youtube}','Default quota: 100 videos.insert calls/day in a separate Video Uploads bucket (1 unit each), 100 search.list calls, and 10,000 units/day for all other endpoints.','Quota cost page and videos.insert reference read in full.','YouTube Data API — quota costs','https://developers.google.com/youtube/v3/determine_quota_cost',1,NULL,'2026-11-30','high',NULL,'2027-03-01','primary_page_read'),
 ('platform_requirement','publishing','{facebook}','Facebook Reels via API: Pages only; permissions pages_show_list, pages_read_engagement, pages_manage_posts; 30 API-published reels per rolling 24 h; 9:16, recommended 1080×1920, minimum 540×960; 3–90 s; scheduled_publish_time must be in the future and within 29 days.','Reels Publishing API guide (markdown version) read in full.','Reels Publishing API','https://developers.facebook.com/docs/video-api/guides/reels-publishing',1,NULL,'2026-11-30','high','A reel published as a Page story cannot exceed 60 s.','2027-03-01','primary_page_read')
ON CONFLICT DO NOTHING;
UPDATE knowledge_findings SET status='superseded' WHERE source_url='https://developers.facebook.com/docs/video-api/guides/reels-publishing' AND verification='search_excerpt_only';

-- blog.youtube 2027 YPP post read in full (2026-11-30): confirms 20M qualified Shorts views / 90 days or 8,000 watch
-- hours / 365 days for NEW applicants from 1 Feb 2027; existing members unaffected by entry changes; terms signed in Studio.
-- The post does not mention the subscriber requirement at all (neither changed nor removed).
UPDATE monetization_requirements SET verification='primary_page_read', notes='Post does not mention subscribers; assume 1,000 still applies until the help center says otherwise.'
 WHERE source_url LIKE 'https://blog.youtube/%' AND requirement_key='qualified_shorts_views';
UPDATE monetization_requirements SET verification='primary_page_read' WHERE source_url LIKE 'https://blog.youtube/%';
UPDATE knowledge_findings SET verification='primary_page_read', confidence='high', limitations='Post does not mention the subscriber requirement.' WHERE source_url LIKE 'https://blog.youtube/%';
