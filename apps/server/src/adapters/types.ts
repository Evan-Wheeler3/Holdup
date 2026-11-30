/**
 * Common platform adapter contract. Core business logic only talks to this interface.
 * Capabilities are declared explicitly; anything unsupported throws UnsupportedCapabilityError — never simulated.
 */
export type Verification = "docs_read" | "search_excerpt" | "unverified" | "not_applicable";

export interface Capability {
  supported: boolean | "partial";
  notes: string;
  verification: Verification;
  /** For analytics: the finest time granularity the platform really provides. */
  granularity?: "realtime_counter" | "daily" | "lifetime" | "none";
}

export const CAPABILITY_KEYS = [
  "authentication", "accountDiscovery", "contentDiscovery", "videoPublishing", "scheduledPublishing",
  "publishingStatus", "accountAnalytics", "videoAnalytics", "audienceAnalytics", "retentionAnalytics",
  "revenueAnalytics", "comments", "rateLimits", "dataFreshness",
] as const;
export type CapabilityKey = (typeof CAPABILITY_KEYS)[number];
export type Capabilities = Record<CapabilityKey, Capability>;

export class UnsupportedCapabilityError extends Error {
  constructor(platform: string, cap: CapabilityKey) {
    super(`${platform} adapter does not support ${cap}`);
  }
}
export class PlatformApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly retryable: boolean,
    public readonly kind: "auth" | "quota" | "rate_limit" | "validation" | "server" | "network" | "unknown" = "unknown",
    public readonly body?: unknown,
  ) { super(message); }
}

export interface Credentials {
  access_token: string;
  refresh_token?: string;
  expires_at?: number; // epoch ms
  scope?: string;
  token_type?: string;
}

export interface DiscoveredAccount {
  externalAccountId: string;
  displayName: string;
  handle?: string;
  credentials: Credentials; // account-scoped credentials (e.g. Facebook Page token)
  metadata?: Record<string, unknown>;
}

export interface DiscoveredVideo {
  platformVideoId: string;
  title: string;
  description?: string;
  publishedAt: string; // ISO
  durationSeconds?: number;
  url?: string;
  privacy?: string;
  isShort?: boolean | null;
}

export interface PublishRequest {
  filePath: string;
  fileSize: number;
  mimeType: string;
  title: string;
  description: string;
  hashtags: string[];
  aiDisclosure: boolean | null;
  /** If set and in the future, schedule natively on the platform. */
  publishAt?: Date;
  privacy?: "public" | "unlisted" | "private";
  /** Resumable session saved from a previous interrupted attempt. */
  resume?: Record<string, unknown> | null;
  idempotencyKey: string;
}

export interface PublishProgress {
  phase: "starting" | "uploading" | "finishing" | "processing";
  bytesSent?: number;
  totalBytes?: number;
  session?: Record<string, unknown>; // persisted so a retry can resume, never contains tokens
}

export interface PublishResult {
  platformVideoId: string;
  url?: string;
  state: "processing" | "published" | "scheduled";
  raw?: unknown;
}

export interface PublishStatus {
  state: "processing" | "published" | "scheduled" | "failed" | "rejected" | "unknown";
  url?: string;
  error?: string;
  raw?: unknown;
}

export interface MetricSnapshot {
  /** normalized metric_key -> value (see metric_definitions) */
  metrics: Record<string, number>;
  missing: string[];
  freshness: "realtime_counter" | "daily_aggregate" | "lifetime" | "unknown";
  periodStart?: string;
  periodEnd?: string;
  apiStatus: "ok" | "partial";
  note?: string;
}

export interface DailyMetricRow { day: string; metrics: Record<string, number> }

export interface RetentionPoint { t_ratio: number; audience_watch_ratio: number; relative_retention?: number }
export interface RetentionCurve { points: RetentionPoint[]; granularity: string; periodStart?: string; periodEnd?: string }

export interface HttpClient {
  (url: string, init?: RequestInit): Promise<Response>;
}

export interface AdapterContext {
  accountExternalId: string;
  getCredentials(): Promise<Credentials>;
  http: HttpClient;
}

export interface PlatformAdapter {
  readonly platform: string;
  readonly displayName: string;
  readonly capabilities: Capabilities;
  readonly dataMode: "production" | "mock";

  isConfigured(): boolean;
  buildAuthUrl(state: string, redirectUri: string): string;
  exchangeCode(code: string, redirectUri: string, http: HttpClient): Promise<DiscoveredAccount[]>;
  refreshCredentials?(creds: Credentials, http: HttpClient): Promise<Credentials>;

  listContent(ctx: AdapterContext): Promise<DiscoveredVideo[]>;
  publish(ctx: AdapterContext, req: PublishRequest, onProgress: (p: PublishProgress) => Promise<void>): Promise<PublishResult>;
  getPublishStatus(ctx: AdapterContext, platformVideoId: string): Promise<PublishStatus>;
  getVideoSnapshot(ctx: AdapterContext, platformVideoId: string): Promise<MetricSnapshot>;
  getVideoDaily?(ctx: AdapterContext, platformVideoId: string, startDay: string, endDay: string): Promise<DailyMetricRow[]>;
  getRetention?(ctx: AdapterContext, platformVideoId: string, startDay: string, endDay: string): Promise<RetentionCurve | null>;
  getAccountSnapshot(ctx: AdapterContext): Promise<MetricSnapshot>;
  getAccountDaily?(ctx: AdapterContext, startDay: string, endDay: string): Promise<DailyMetricRow[]>;
}

export function requireCapability(a: PlatformAdapter, cap: CapabilityKey): void {
  if (!a.capabilities[cap].supported) throw new UnsupportedCapabilityError(a.platform, cap);
}
