import { config } from "../config.js";
import { FacebookAdapter } from "./facebook/facebook.js";
import { MockAdapter } from "./mock/mock.js";
import type { PlatformAdapter } from "./types.js";
import { YouTubeAdapter } from "./youtube/youtube.js";

const adapters = new Map<string, PlatformAdapter>();

export function registerAdapter(a: PlatformAdapter): void { adapters.set(a.platform, a); }

export function initAdapters(): void {
  if (adapters.size) return;
  registerAdapter(new YouTubeAdapter());
  registerAdapter(new FacebookAdapter());
  if (config().ENABLE_MOCK_ADAPTERS || config().NODE_ENV === "test") registerAdapter(new MockAdapter());
}

export function getAdapter(platform: string): PlatformAdapter {
  initAdapters();
  const a = adapters.get(platform);
  if (!a) throw new Error(`No adapter registered for platform '${platform}'`);
  return a;
}
export function allAdapters(): PlatformAdapter[] { initAdapters(); return [...adapters.values()]; }
export function resetAdaptersForTests(): void { adapters.clear(); }
