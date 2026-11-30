/**
 * Hold Up integration contract — the shapes the animation pipeline (claude-animated-shorts), the MCP server
 * and the platform API agree on. Versioned: bump CONTRACT_VERSION on breaking changes (see INTEGRATION-CONTRACT.md).
 */
import { z } from "zod";

export const CONTRACT_VERSION = "1.0.0";

export const Platform = z.enum(["youtube", "facebook", "instagram", "tiktok", "snapchat", "mock"]);
export type Platform = z.infer<typeof Platform>;

export const SourceClaim = z.object({
  claim: z.string(),
  url: z.string().url().optional(),
  title: z.string().optional(),
  status: z.string().optional(), // CONFIRMED | DISPUTED | UNVERIFIED: owner decision
  retrieved_at: z.string().optional(),
});

/** voice/words.json rows */
export const Word = z.object({ word: z.string(), line: z.string().optional(), start: z.number(), end: z.number() });
/** voice/lines.json rows */
export const Line = z.object({ line: z.string(), text: z.string(), start: z.number(), end: z.number(), emph: z.array(z.number()).optional() });
/** shots.json rows (frames at `fps`) */
export const Shot = z.object({
  id: z.union([z.number(), z.string()]),
  a: z.number(),
  b: z.number(),
  label: z.string().optional(),
  camera: z.string().optional(),
  scene: z.string().optional(),
}).passthrough();

export const TimelineEventKind = z.enum(["scene", "camera", "character", "animation", "transition", "sfx", "music", "caption", "narrative"]);
export const TimelineEvent = z.object({
  kind: TimelineEventKind,
  start_s: z.number(),
  end_s: z.number().optional(),
  label: z.string().optional(),
  ref: z.string().optional(),
  data: z.record(z.unknown()).optional(),
});

export const Timeline = z.object({
  fps: z.number().default(30),
  words: z.array(Word).default([]),
  lines: z.array(Line).default([]),
  shots: z.array(Shot).default([]),
  events: z.array(TimelineEvent).default([]),
});
export type Timeline = z.infer<typeof Timeline>;

export const ContentRegistration = z.object({
  story_id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,80}$/),
  working_title: z.string().min(1),
  final_title: z.string().optional(),
  topic: z.string().optional(),
  category: z.string().optional(),
  intended_audience: z.string().optional(),
  hook_text: z.string().optional(),
  hook_type: z.string().optional(),
  narrative_structure: z.string().optional(),
  narration_style: z.string().optional(),
  animation_style: z.string().optional(),
  duration_seconds: z.number().optional(),
  production_date: z.string().optional(),
  playbook_version: z.number().int().optional(),
  production_time_minutes: z.number().optional(),
  estimated_cost_usd: z.number().optional(),
  source_repo: z.string().optional(),
  source_path: z.string().optional(),
  tags: z.array(z.string()).optional(),
  attributes: z.record(z.unknown()).optional(),
  sources: z.array(SourceClaim).optional(),
});
export type ContentRegistration = z.infer<typeof ContentRegistration>;

export const ScriptRevision = z.object({
  script_text: z.string().min(1),
  emphasis_text: z.string().optional(),
  author: z.string().default("claude"),
  note: z.string().optional(),
});

export const PlatformMetadata = z.object({
  title: z.string().max(100),
  description: z.string().max(5000).default(""),
  hashtags: z.array(z.string()).max(30).default([]),
  ai_disclosure: z.boolean().nullable().default(null),
  thumbnail_asset_id: z.string().uuid().optional(),
});
export type PlatformMetadata = z.infer<typeof PlatformMetadata>;

export const ApprovalProposal = z.object({
  platforms: z.record(Platform, PlatformMetadata),
  publish_at: z.string().datetime().optional(), // omitted = publish as soon as approved
  notes: z.string().optional(),
});
export type ApprovalProposal = z.infer<typeof ApprovalProposal>;

export const ProductionStage = z.enum(["research", "script", "voice", "shotlist", "look", "animation", "edit", "audio", "qa", "publish", "all"]);

export const RuleQuery = z.object({
  platform: z.string().optional(),
  category: z.string().optional(),
  stage: ProductionStage.optional(),
});

export const HypothesisInput = z.object({
  statement: z.string().min(10),
  rationale: z.string().optional(),
  observation_ids: z.array(z.string().uuid()).optional(),
  finding_ids: z.array(z.string().uuid()).optional(),
});

export const RuleChangeProposalInput = z.object({
  rule_id: z.string().optional(), // omit for a brand-new rule
  title: z.string().optional(),
  category: z.enum(["creative_preference", "experimental", "performance"]).optional(),
  description: z.string().min(10),
  platforms: z.array(z.string()).optional(),
  content_categories: z.array(z.string()).optional(),
  production_stages: z.array(z.string()).optional(),
  rationale: z.string().min(10),
  evidence: z.array(z.record(z.unknown())).default([]),
  related_experiments: z.array(z.string()).optional(),
});

export const ExperimentResultInput = z.object({
  experiment_code: z.string(),
  conclusion: z.string().min(10),
  recommended_action: z.string().optional(),
  status: z.enum(["completed_supported", "completed_not_supported", "inconclusive", "abandoned"]),
});
