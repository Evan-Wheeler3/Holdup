import type { Capabilities, CapabilityKey } from "./types.js";
import { CAPABILITY_KEYS } from "./types.js";

/** Platforms on the roadmap. They appear in the dashboard as "not integrated" — no simulated data. */
export interface PlannedPlatform { platform: string; displayName: string; phase: number; capabilities: Capabilities; prerequisites: string }

function none(note: string): Capabilities {
  return Object.fromEntries(CAPABILITY_KEYS.map((k: CapabilityKey) => [k, { supported: false, verification: "unverified", notes: note }])) as Capabilities;
}

export const PLANNED: PlannedPlatform[] = [
  { platform: "instagram", displayName: "Instagram Reels", phase: 6, capabilities: none("Planned: Instagram Graph API content publishing (professional account linked to a Facebook Page)."), prerequisites: "Instagram professional account connected to the Hold Up Facebook Page; same Meta app with instagram_content_publish + instagram_manage_insights." },
  { platform: "tiktok", displayName: "TikTok", phase: 6, capabilities: none("Planned: TikTok Content Posting API (requires app audit for public posting)."), prerequisites: "TikTok developer app + Content Posting API audit." },
  { platform: "snapchat", displayName: "Snapchat Spotlight", phase: 6, capabilities: none("Planned: availability of a public Spotlight publishing API is unverified."), prerequisites: "Verify API availability first." },
];
