-- Hold Up platform — initial schema.
-- Conventions: uuid PKs, timestamptz everywhere, `data_mode` separates mock rows from production rows,
-- history is append-only (snapshots, events, rule versions) — never overwritten.

CREATE TABLE IF NOT EXISTS system_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL DEFAULT 'system'
);

CREATE TABLE IF NOT EXISTS audit_log (
  id           bigserial PRIMARY KEY,
  at           timestamptz NOT NULL DEFAULT now(),
  actor        text NOT NULL,
  action       text NOT NULL,
  entity_type  text,
  entity_id    text,
  detail       jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS audit_log_entity ON audit_log (entity_type, entity_id, at);

CREATE TABLE IF NOT EXISTS api_tokens (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  token_hash    text NOT NULL UNIQUE,
  scopes        text[] NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);

-- ───────────────────────── Platform accounts & credentials ─────────────────────────
CREATE TABLE IF NOT EXISTS platform_accounts (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform             text NOT NULL,              -- youtube | facebook | instagram | tiktok | snapchat | mock
  external_account_id  text NOT NULL,              -- channel id / page id
  display_name         text,
  handle               text,
  status               text NOT NULL DEFAULT 'connected', -- connected | needs_reauth | disconnected
  scopes               text[] NOT NULL DEFAULT '{}',
  data_mode            text NOT NULL DEFAULT 'production' CHECK (data_mode IN ('production','mock')),
  metadata             jsonb NOT NULL DEFAULT '{}',
  connected_at         timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, external_account_id)
);

-- Tokens are encrypted with AES-256-GCM (key from env, never stored in DB).
CREATE TABLE IF NOT EXISTS oauth_credentials (
  account_id     uuid PRIMARY KEY REFERENCES platform_accounts(id) ON DELETE CASCADE,
  ciphertext     text NOT NULL,
  key_version    int NOT NULL DEFAULT 1,
  expires_at     timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state        text PRIMARY KEY,
  platform     text NOT NULL,
  verifier     text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  consumed_at  timestamptz
);

-- ───────────────────────── Production rules / playbook ─────────────────────────
CREATE TABLE IF NOT EXISTS production_rules (
  id               text PRIMARY KEY,               -- e.g. R-BRAND-001
  category         text NOT NULL CHECK (category IN ('brand','safety_compliance','creative_preference','experimental','performance')),
  title            text NOT NULL,
  current_version  int NOT NULL DEFAULT 1,
  status           text NOT NULL CHECK (status IN ('proposed','experimental','validated','active','deprecated','rejected')),
  locked           boolean NOT NULL DEFAULT false,  -- brand + safety rules: never auto-modified
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production_rule_versions (
  rule_id              text NOT NULL REFERENCES production_rules(id),
  version              int NOT NULL,
  description          text NOT NULL,
  platforms            text[] NOT NULL DEFAULT '{all}',
  content_categories   text[] NOT NULL DEFAULT '{all}',
  production_stages    text[] NOT NULL DEFAULT '{all}',
  evidence             jsonb NOT NULL DEFAULT '[]',
  related_experiments  text[] NOT NULL DEFAULT '{}',
  confidence           text NOT NULL DEFAULT 'unrated' CHECK (confidence IN ('unrated','low','medium','high')),
  status               text NOT NULL,
  change_reason        text,
  proposed_by          text NOT NULL DEFAULT 'owner',
  approved_by          text,
  approved_at          timestamptz,
  validated_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, version)
);

-- A playbook version is an immutable snapshot of which rule versions were in force.
CREATE TABLE IF NOT EXISTS playbook_versions (
  version_no   int PRIMARY KEY,
  rule_refs    jsonb NOT NULL,     -- [{rule_id, version}]
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   text NOT NULL DEFAULT 'owner'
);

CREATE TABLE IF NOT EXISTS rule_change_proposals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id       text REFERENCES production_rules(id),
  proposed      jsonb NOT NULL,     -- new rule fields
  rationale     text NOT NULL,
  evidence      jsonb NOT NULL DEFAULT '[]',
  material      boolean NOT NULL DEFAULT true,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','withdrawn')),
  proposed_by   text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  decided_at    timestamptz,
  decided_by    text,
  decision_note text
);

-- ───────────────────────── Master content records ─────────────────────────
CREATE TABLE IF NOT EXISTS content (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                     text NOT NULL UNIQUE,     -- HU-0001
  story_id                 text UNIQUE,              -- folder name in claude-animated-shorts (videos/<story-id>)
  working_title            text NOT NULL,
  final_title              text,
  topic                    text,
  category                 text,
  intended_audience        text,
  hook_text                text,
  hook_type                text,
  narrative_structure      text,
  narration_style          text,
  animation_style          text,
  duration_seconds         numeric,
  production_date          date,
  playbook_version         int REFERENCES playbook_versions(version_no),
  production_time_minutes  numeric,
  estimated_cost_usd       numeric,
  status                   text NOT NULL DEFAULT 'in_production',
  origin                   text NOT NULL DEFAULT 'produced' CHECK (origin IN ('produced','imported_existing')),
  data_mode                text NOT NULL DEFAULT 'production' CHECK (data_mode IN ('production','mock')),
  source_repo              text,
  source_path              text,
  tags                     text[] NOT NULL DEFAULT '{}',
  attributes               jsonb NOT NULL DEFAULT '{}',  -- extracted production characteristics for pattern analysis
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);
CREATE SEQUENCE IF NOT EXISTS content_code_seq START 1;

CREATE TABLE IF NOT EXISTS content_versions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id       uuid NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  version_no       int NOT NULL,
  render_sha256    text,
  duration_seconds numeric,
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (content_id, version_no),
  UNIQUE (content_id, render_sha256)
);

CREATE TABLE IF NOT EXISTS script_revisions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id    uuid NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  revision_no   int NOT NULL,
  script_text   text NOT NULL,
  emphasis_text text,
  author        text NOT NULL DEFAULT 'claude',
  note          text,
  sha256        text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (content_id, revision_no),
  UNIQUE (content_id, sha256)
);

CREATE TABLE IF NOT EXISTS content_sources (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id   uuid NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  claim        text,
  url          text,
  title        text,
  status       text,            -- CONFIRMED | DISPUTED | UNVERIFIED: owner decision ...
  retrieved_at date,
  UNIQUE (content_id, claim, url)
);

CREATE TABLE IF NOT EXISTS timeline_events (
  id           bigserial PRIMARY KEY,
  content_id   uuid NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  version_id   uuid REFERENCES content_versions(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('word','line','shot','scene','camera','character','animation','transition','sfx','music','caption','narrative')),
  start_s      numeric NOT NULL,
  end_s        numeric,
  label        text,
  ref          text,            -- shot id / line id
  data         jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS timeline_events_lookup ON timeline_events (content_id, kind, start_s);

CREATE TABLE IF NOT EXISTS assets (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id           uuid NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  version_id           uuid REFERENCES content_versions(id) ON DELETE CASCADE,
  kind                 text NOT NULL CHECK (kind IN ('render','frame','motion_frames','motion_clip','contact_sheet','thumbnail','manifest','audio','other')),
  storage_key          text NOT NULL,
  sha256               text NOT NULL,
  bytes                bigint NOT NULL,
  mime                 text,
  width                int,
  height               int,
  timestamp_s          numeric,          -- source-video time of a frame / clip start
  sampling_interval_s  numeric,          -- for sequential frame samples
  shot_ref             text,
  meta                 jsonb NOT NULL DEFAULT '{}',
  created_at           timestamptz NOT NULL DEFAULT now(),
  -- Same pixels at different times are distinct samples (e.g. a static shot) — keep both records.
  -- The stored file itself is content-addressed and written once.
  UNIQUE NULLS NOT DISTINCT (content_id, kind, sha256, timestamp_s)
);
CREATE INDEX IF NOT EXISTS assets_by_time ON assets (content_id, kind, timestamp_s);

-- ───────────────────────── Experiments ─────────────────────────
CREATE TABLE IF NOT EXISTS observations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL,            -- outperformer | underperformer | retention_drop | pattern | other
  description  text NOT NULL,
  content_ids  uuid[] NOT NULL DEFAULT '{}',
  evidence     jsonb NOT NULL DEFAULT '{}',
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS hypotheses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code               text NOT NULL UNIQUE,  -- H-001
  statement          text NOT NULL,
  rationale          text,
  observation_ids    uuid[] NOT NULL DEFAULT '{}',
  finding_ids        uuid[] NOT NULL DEFAULT '{}',
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open','testing','supported','rejected','inconclusive','retired')),
  confidence         text NOT NULL DEFAULT 'unrated',
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE SEQUENCE IF NOT EXISTS hypothesis_code_seq START 1;

CREATE TABLE IF NOT EXISTS experiments (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                   text NOT NULL UNIQUE,  -- EXP-001
  research_question      text NOT NULL,
  hypothesis_id          uuid REFERENCES hypotheses(id),
  supporting_observations text,
  design                 text NOT NULL CHECK (design IN ('randomized','quasi_experimental','observational')),
  control_condition      text NOT NULL,
  experimental_condition text NOT NULL,
  primary_variable       text NOT NULL,
  controlled_variables   text[] NOT NULL DEFAULT '{}',
  target_platforms       text[] NOT NULL DEFAULT '{youtube}',
  primary_metric         text NOT NULL,
  secondary_metrics      text[] NOT NULL DEFAULT '{}',
  min_videos_per_arm     int NOT NULL DEFAULT 5,
  comparison_age_hours   int NOT NULL DEFAULT 168,  -- compare at equal publication age
  planned_duration_days  int NOT NULL DEFAULT 21,
  status                 text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','completed_supported','completed_not_supported','inconclusive','abandoned')),
  results                jsonb,
  confidence             text,
  conclusion             text,
  recommended_action     text,
  looks_taken            int NOT NULL DEFAULT 0,   -- how many times results were evaluated (peeking guard)
  created_by             text NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  started_at             timestamptz,
  ended_at               timestamptz
);
CREATE SEQUENCE IF NOT EXISTS experiment_code_seq START 1;

CREATE TABLE IF NOT EXISTS experiment_assignments (
  experiment_id  uuid NOT NULL REFERENCES experiments(id),
  content_id     uuid NOT NULL REFERENCES content(id),
  arm            text NOT NULL CHECK (arm IN ('control','treatment')),
  assigned_by    text NOT NULL CHECK (assigned_by IN ('random','manual')),
  assigned_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (experiment_id, content_id)
);

-- ───────────────────────── Research knowledge base ─────────────────────────
CREATE TABLE IF NOT EXISTS knowledge_findings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind             text NOT NULL CHECK (kind IN ('platform_requirement','platform_policy','recommendation','research','creator_report','anecdote')),
  topic            text NOT NULL,          -- hooks | pacing | monetization | retention | ...
  platforms        text[] NOT NULL DEFAULT '{all}',
  claim            text NOT NULL,
  evidence         text,
  source_title     text NOT NULL,
  source_url       text NOT NULL,
  source_tier      int NOT NULL CHECK (source_tier BETWEEN 1 AND 5), -- 1 official … 5 anecdotal
  published_at     date,
  retrieved_at     date NOT NULL,
  confidence       text NOT NULL CHECK (confidence IN ('low','medium','high')),
  limitations      text,
  review_by        date,
  status           text NOT NULL DEFAULT 'current' CHECK (status IN ('current','needs_review','superseded','retracted')),
  verification     text NOT NULL DEFAULT 'primary_page_read' CHECK (verification IN ('primary_page_read','search_excerpt_only','owner_supplied')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_url, claim)
);

-- ───────────────────────── Approvals ─────────────────────────
CREATE TABLE IF NOT EXISTS approval_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code            text NOT NULL UNIQUE,     -- e.g. HU7-K3Q9 (unguessable; acts as part of the reply secret)
  content_id      uuid NOT NULL REFERENCES content(id),
  version_id      uuid NOT NULL REFERENCES content_versions(id),
  render_sha256   text NOT NULL,
  proposal        jsonb NOT NULL,           -- platforms, per-platform metadata, schedule, experiment info
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revision_requested','held','expired','superseded')),
  link_token_hash text NOT NULL,
  expires_at      timestamptz NOT NULL,
  notified_at     timestamptz,
  decided_at      timestamptz,
  decision        jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);
-- Only one live approval per content at a time.
CREATE UNIQUE INDEX IF NOT EXISTS approval_one_pending ON approval_requests (content_id) WHERE status IN ('pending','held');

CREATE TABLE IF NOT EXISTS approval_events (
  id             bigserial PRIMARY KEY,
  approval_id    uuid REFERENCES approval_requests(id),
  at             timestamptz NOT NULL DEFAULT now(),
  channel        text NOT NULL CHECK (channel IN ('email','link','dashboard','system','sms')),
  actor          text NOT NULL,
  message_id     text,                      -- inbound email Message-ID (replay protection)
  raw_excerpt    text,
  parsed         jsonb,
  outcome        text NOT NULL,             -- applied | rejected_auth | rejected_replay | rejected_expired | needs_clarification | ignored
  detail         jsonb NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS approval_events_msgid ON approval_events (message_id) WHERE message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS revision_tasks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id     uuid NOT NULL REFERENCES content(id),
  approval_id    uuid NOT NULL REFERENCES approval_requests(id),
  instructions   text NOT NULL,
  status         text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','dispatched','in_progress','completed','failed','cannot_run')),
  worker_note    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────── Publishing ─────────────────────────
CREATE TABLE IF NOT EXISTS publications (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id         uuid NOT NULL REFERENCES content(id),
  version_id         uuid REFERENCES content_versions(id),
  approval_id        uuid REFERENCES approval_requests(id),
  platform           text NOT NULL,
  account_id         uuid REFERENCES platform_accounts(id),
  status             text NOT NULL CHECK (status IN ('scheduled','queued','uploading','processing','published','failed','rejected','cancelled','imported')),
  idempotency_key    text NOT NULL UNIQUE,
  platform_video_id  text,
  public_url         text,
  title              text,
  description        text,
  hashtags           text[] NOT NULL DEFAULT '{}',
  ai_disclosure      boolean,
  privacy            text,
  scheduled_for      timestamptz,
  published_at       timestamptz,
  attempts           int NOT NULL DEFAULT 0,
  last_error         text,
  upload_session     jsonb,                 -- resumable upload URL / offsets (never tokens)
  metadata           jsonb NOT NULL DEFAULT '{}',
  data_mode          text NOT NULL DEFAULT 'production' CHECK (data_mode IN ('production','mock')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
-- A master video is published at most once per platform account (unless cancelled/failed-final).
CREATE UNIQUE INDEX IF NOT EXISTS publications_one_live ON publications (content_id, platform, account_id)
  WHERE status NOT IN ('cancelled','rejected');
CREATE UNIQUE INDEX IF NOT EXISTS publications_platform_vid ON publications (platform, platform_video_id) WHERE platform_video_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS publication_events (
  id              bigserial PRIMARY KEY,
  publication_id  uuid NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
  at              timestamptz NOT NULL DEFAULT now(),
  event           text NOT NULL,
  detail          jsonb NOT NULL DEFAULT '{}'
);

-- ───────────────────────── Analytics ─────────────────────────
CREATE TABLE IF NOT EXISTS metric_definitions (
  platform          text NOT NULL,
  metric_key        text NOT NULL,          -- normalized key used in snapshots.metrics
  platform_metric   text NOT NULL,          -- the platform's own name
  label             text NOT NULL,
  definition        text NOT NULL,
  comparable_group  text,                   -- metrics in the same group may be compared across platforms (with caveats)
  unit              text NOT NULL,
  granularity       text NOT NULL,          -- realtime_counter | daily | lifetime
  source_url        text,
  PRIMARY KEY (platform, metric_key)
);

CREATE TABLE IF NOT EXISTS analytics_snapshots (
  id                       bigserial PRIMARY KEY,
  publication_id           uuid NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
  platform                 text NOT NULL,
  schedule_label           text,              -- '1h', '24h', 'backfill', 'daily' ...
  requested_at             timestamptz NOT NULL,
  collected_at             timestamptz NOT NULL DEFAULT now(),
  age_hours_at_collection  numeric,
  reporting_period_start   timestamptz,
  reporting_period_end     timestamptz,
  freshness                text NOT NULL,     -- realtime_counter | daily_aggregate | lifetime | unknown
  api_status               text NOT NULL,     -- ok | partial | error | quota_exhausted | unsupported
  metrics                  jsonb NOT NULL DEFAULT '{}',
  missing_metrics          text[] NOT NULL DEFAULT '{}',
  unchanged                boolean NOT NULL DEFAULT false,
  delayed                  boolean NOT NULL DEFAULT false,
  source                   text NOT NULL CHECK (source IN ('api','windsor_import','manual','mock')),
  note                     text
);
CREATE INDEX IF NOT EXISTS analytics_snapshots_pub ON analytics_snapshots (publication_id, collected_at);

-- Daily series per video (from YouTube Analytics `day` dimension etc.) — one row per day per source.
CREATE TABLE IF NOT EXISTS video_daily_metrics (
  publication_id  uuid NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
  day             date NOT NULL,
  metrics         jsonb NOT NULL,
  source          text NOT NULL,
  collected_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (publication_id, day, source)
);

CREATE TABLE IF NOT EXISTS retention_curves (
  id              bigserial PRIMARY KEY,
  publication_id  uuid NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
  collected_at    timestamptz NOT NULL DEFAULT now(),
  period_start    date,
  period_end      date,
  points          jsonb NOT NULL,           -- [{t_ratio, audience_watch_ratio, relative_retention}]
  granularity     text NOT NULL,            -- 'percent_1' (YouTube 100 buckets) | 'coarse' | ...
  source          text NOT NULL
);

CREATE TABLE IF NOT EXISTS channel_snapshots (
  id             bigserial PRIMARY KEY,
  account_id     uuid NOT NULL REFERENCES platform_accounts(id) ON DELETE CASCADE,
  collected_at   timestamptz NOT NULL DEFAULT now(),
  metrics        jsonb NOT NULL,
  freshness      text NOT NULL,
  source         text NOT NULL
);

CREATE TABLE IF NOT EXISTS channel_daily_metrics (
  account_id    uuid NOT NULL REFERENCES platform_accounts(id) ON DELETE CASCADE,
  day           date NOT NULL,
  metrics       jsonb NOT NULL,
  source        text NOT NULL,
  collected_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, day, source)
);

-- ───────────────────────── Monetization & business ─────────────────────────
CREATE TABLE IF NOT EXISTS monetization_requirements (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform        text NOT NULL,
  program         text NOT NULL,
  path            text NOT NULL,             -- e.g. 'shorts_path' / 'longform_path'
  requirement_key text NOT NULL,             -- subscribers | qualified_shorts_views | watch_hours
  label           text NOT NULL,
  threshold       numeric NOT NULL,
  window_days     int,
  applies_to      text NOT NULL DEFAULT 'new_applicants',
  effective_from  date,
  effective_to    date,
  source_url      text NOT NULL,
  verification    text NOT NULL,
  verified_at     date NOT NULL,
  notes           text,
  UNIQUE (platform, program, path, requirement_key, effective_from)
);

CREATE TABLE IF NOT EXISTS revenue_entries (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform      text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('actual','estimated')),
  period_start  date NOT NULL,
  period_end    date NOT NULL,
  amount_usd    numeric NOT NULL,
  content_id    uuid REFERENCES content(id),
  source        text NOT NULL,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS expenses (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day          date NOT NULL,
  category     text NOT NULL,       -- ai_compute | software | hosting | assets | other
  amount_usd   numeric NOT NULL,
  content_id   uuid REFERENCES content(id),
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sponsorships (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sponsor       text NOT NULL,
  status        text NOT NULL CHECK (status IN ('lead','negotiating','contracted','delivered','paid','lost')),
  amount_usd    numeric,
  deliverables  text,
  due_date      date,
  content_ids   uuid[] NOT NULL DEFAULT '{}',
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────── Durable jobs ─────────────────────────
CREATE TABLE IF NOT EXISTS jobs (
  id               bigserial PRIMARY KEY,
  type             text NOT NULL,
  payload          jsonb NOT NULL DEFAULT '{}',
  run_at           timestamptz NOT NULL DEFAULT now(),
  status           text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','dead','cancelled')),
  attempts         int NOT NULL DEFAULT 0,
  max_attempts     int NOT NULL DEFAULT 5,
  idempotency_key  text UNIQUE,
  locked_by        text,
  locked_until     timestamptz,
  last_error       text,
  result           jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  completed_at     timestamptz
);
CREATE INDEX IF NOT EXISTS jobs_due ON jobs (run_at) WHERE status = 'queued';

CREATE TABLE IF NOT EXISTS production_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL,      -- production | revision | research | analysis
  status        text NOT NULL CHECK (status IN ('running','succeeded','failed','timed_out','cancelled')),
  content_id    uuid REFERENCES content(id),
  started_at    timestamptz NOT NULL DEFAULT now(),
  ended_at      timestamptz,
  cost_usd      numeric NOT NULL DEFAULT 0,
  note          text
);
CREATE UNIQUE INDEX IF NOT EXISTS production_runs_one_running ON production_runs (kind) WHERE status = 'running';
