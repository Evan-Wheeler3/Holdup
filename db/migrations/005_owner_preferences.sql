-- Owner decisions, 2026-11-30 (DECISIONS D-022…D-025).
INSERT INTO system_settings (key, value, updated_by) VALUES
  ('timezone', '"America/Chicago"', 'owner'),
  ('default_platforms', '["youtube"]', 'owner'),
  ('default_ai_disclosure', 'false', 'owner')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by;

-- R-CREA-004 v2: captions ON (replaces "no captions"). Owner-approved creative preference.
INSERT INTO production_rule_versions (rule_id, version, description, platforms, production_stages, evidence, confidence, status, change_reason, proposed_by, approved_by, approved_at)
SELECT 'R-CREA-004', 2,
  'On-screen captions for all narration, with the current word highlighted as it is spoken. Timing comes from voice/words.json. Keep captions large and readable on a phone and clear of the platform''s on-screen buttons and title area.',
  '{all}', '{edit,animation,qa}', '[{"type":"owner_decision","date":"2026-11-30"}]', 'unrated', 'active',
  'Owner preference (2026-11-30): captions with highlighted words. Videos before this playbook version had no captions, so before/after comparisons are observational, not a controlled test.', 'owner', 'owner', now()
WHERE NOT EXISTS (SELECT 1 FROM production_rule_versions WHERE rule_id='R-CREA-004' AND version=2);
UPDATE production_rules SET current_version=2, title='Captions with the spoken word highlighted' WHERE id='R-CREA-004' AND current_version=1;

-- R-SAFE-003 v2: owner decision on AI-content labels (locked rule; changed by the owner).
INSERT INTO production_rule_versions (rule_id, version, description, platforms, production_stages, evidence, confidence, status, change_reason, proposed_by, approved_by, approved_at)
SELECT 'R-SAFE-003', 2,
  'Do not set the AI/synthetic-content label: Hold Up videos are stylized cartoons, not realistic footage (YouTube''s containsSyntheticMedia covers realistic altered or synthetic content). Flag it in the approval request if a video ever shows realistic-looking people, places or events that did not happen, and let the owner decide.',
  '{all}', '{publish}', '[{"type":"owner_decision","date":"2026-11-30"},{"type":"platform_doc","ref":"https://developers.google.com/youtube/v3/docs/videos#status.containsSyntheticMedia"}]', 'unrated', 'active',
  'Owner decision (2026-11-30): no AI label by default.', 'owner', 'owner', now()
WHERE NOT EXISTS (SELECT 1 FROM production_rule_versions WHERE rule_id='R-SAFE-003' AND version=2);
UPDATE production_rules SET current_version=2, title='No AI label by default (stylized cartoons); flag realistic synthetic content' WHERE id='R-SAFE-003' AND current_version=1;

INSERT INTO playbook_versions (version_no, rule_refs, notes, created_by)
SELECT (SELECT COALESCE(max(version_no),0)+1 FROM playbook_versions),
       jsonb_agg(jsonb_build_object('rule_id', id, 'version', current_version) ORDER BY id),
       'Owner decisions: captions with highlighted words (R-CREA-004 v2); no AI label by default (R-SAFE-003 v2).', 'owner'
FROM production_rules WHERE status IN ('active','validated','experimental')
HAVING NOT EXISTS (SELECT 1 FROM playbook_versions WHERE notes LIKE 'Owner decisions: captions%');
