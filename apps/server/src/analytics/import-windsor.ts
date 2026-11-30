/**
 * Bootstrap importer for a Windsor.ai YouTube export (rows of date × video). Imported rows are labelled
 * source='windsor_import' and never mixed up with the platform's own API collection ('api').
 * Usage: tsx src/analytics/import-windsor.ts export.json --channel UCxxxx [--subscribers 30]
 */
import { readFileSync } from "node:fs";
import { db, maybeOne, one, tx } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { migrate } from "../db/migrate.js";

export interface WindsorRow {
  date: string; video: string; video_title?: string; published_at?: string; video_length?: string | number;
  views?: number; engaged_views?: number; estimated_minutes_watched?: number; average_view_duration?: number; average_view_percentage?: number;
  likes?: number; comments?: number; shares?: number; subscribers_gained?: number; subscribers_lost?: number;
}

const MAP: Record<string, keyof WindsorRow> = {
  views: "views", engaged_views: "engaged_views", watch_minutes: "estimated_minutes_watched", avg_view_duration_s: "average_view_duration",
  avg_pct_viewed: "average_view_percentage", likes: "likes", comments: "comments", shares: "shares", subs_gained: "subscribers_gained", subs_lost: "subscribers_lost",
};

function lengthSeconds(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return v;
  const s = String(v);
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const iso = /^P(?:T)?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(s);
  if (iso) return (+(iso[1] ?? 0)) * 3600 + (+(iso[2] ?? 0)) * 60 + (+(iso[3] ?? 0));
  const hms = s.split(":").map(Number);
  if (hms.every((x) => !Number.isNaN(x))) return hms.reduce((a, b) => a * 60 + b, 0);
  return null;
}

export async function importWindsor(rows: WindsorRow[], channelId: string, opts: { subscribers?: number; channelName?: string } = {}) {
  return tx(async (q) => {
    const acc = await one<{ id: string }>(q, `INSERT INTO platform_accounts (platform, external_account_id, display_name, status, data_mode, metadata)
      VALUES ('youtube',$1,$2,'needs_reauth','production','{"imported_via":"windsor"}')
      ON CONFLICT (platform, external_account_id) DO UPDATE SET display_name=COALESCE(platform_accounts.display_name, EXCLUDED.display_name) RETURNING id`, [channelId, opts.channelName ?? "Hold Up"]);
    const pubIds = new Map<string, string>();
    let videos = 0, daily = 0;
    for (const r of rows) {
      if (!r.video || !r.date) continue;
      let pubId = pubIds.get(r.video);
      if (!pubId) {
        const existing = await maybeOne<{ id: string }>(q, `SELECT id FROM publications WHERE platform='youtube' AND platform_video_id=$1`, [r.video]);
        if (existing) pubId = existing.id;
        else {
          const storyId = `import-youtube-${r.video}`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
          const c = await one<{ id: string }>(q, `INSERT INTO content (code, story_id, working_title, final_title, duration_seconds, origin, status, production_date)
            VALUES ('HU-' || lpad(nextval('content_code_seq')::text, 4, '0'), $1, $2, $2, $3, 'imported_existing', 'published', $4)
            ON CONFLICT (story_id) DO UPDATE SET final_title=EXCLUDED.final_title RETURNING id`, [storyId, r.video_title ?? r.video, lengthSeconds(r.video_length), r.published_at?.slice(0, 10) ?? null]);
          const p = await one<{ id: string }>(q, `INSERT INTO publications (content_id, platform, account_id, status, idempotency_key, platform_video_id, public_url, title, published_at, metadata)
            VALUES ($1,'youtube',$2,'imported',$3,$4,$5,$6,$7,'{"imported_via":"windsor"}') RETURNING id`,
            [c.id, acc.id, `import:youtube:${r.video}`, r.video, `https://www.youtube.com/shorts/${r.video}`, r.video_title ?? r.video, r.published_at ?? null]);
          pubId = p.id; videos++;
        }
        pubIds.set(r.video, pubId);
      }
      const metrics: Record<string, number> = {};
      for (const [k, src] of Object.entries(MAP)) { const v = r[src]; if (v !== null && v !== undefined && v !== "" as any) metrics[k] = Number(v); }
      await q.query(`INSERT INTO video_daily_metrics (publication_id, day, metrics, source) VALUES ($1,$2,$3,'windsor_import')
        ON CONFLICT (publication_id, day, source) DO UPDATE SET metrics=EXCLUDED.metrics, collected_at=now()`, [pubId, r.date, metrics]);
      daily++;
    }
    // Channel series = sum over videos per day (deleted videos are not in per-video rows — noted in the UI source label).
    await q.query(`DELETE FROM channel_daily_metrics WHERE account_id=$1 AND source='windsor_import'`, [acc.id]);
    await q.query(`INSERT INTO channel_daily_metrics (account_id, day, metrics, source)
      SELECT $1, d.day, jsonb_build_object(
        'views', sum((metrics->>'views')::numeric), 'engaged_views', sum((metrics->>'engaged_views')::numeric), 'watch_minutes', sum((metrics->>'watch_minutes')::numeric),
        'likes', sum((metrics->>'likes')::numeric), 'comments', sum((metrics->>'comments')::numeric), 'shares', sum((metrics->>'shares')::numeric),
        'subs_gained', sum((metrics->>'subs_gained')::numeric), 'subs_lost', sum((metrics->>'subs_lost')::numeric),
        'avg_view_duration_s', sum((metrics->>'avg_view_duration_s')::numeric * (metrics->>'views')::numeric) / NULLIF(sum((metrics->>'views')::numeric),0),
        'avg_pct_viewed', sum((metrics->>'avg_pct_viewed')::numeric * (metrics->>'views')::numeric) / NULLIF(sum((metrics->>'views')::numeric),0)),
        'windsor_import'
      FROM video_daily_metrics d JOIN publications p ON p.id=d.publication_id WHERE p.account_id=$1 AND d.source='windsor_import' GROUP BY d.day`, [acc.id]);
    if (opts.subscribers !== undefined) await q.query(`INSERT INTO channel_snapshots (account_id, metrics, freshness, source) VALUES ($1,$2,'realtime_counter','windsor_import')`, [acc.id, { subscribers: opts.subscribers }]);
    await audit("owner", "import.windsor", "platform_account", acc.id, { rows: rows.length, videos, daily });
    return { account_id: acc.id, rows: rows.length, new_videos: videos, daily_rows: daily };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, ...rest] = process.argv.slice(2);
  const flag = (n: string) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
  const channel = flag("--channel");
  if (!file || !channel) { console.error("usage: import-windsor <export.json> --channel <UC…> [--subscribers N]"); process.exit(1); }
  await migrate();
  const data = JSON.parse(readFileSync(file, "utf8"));
  const rows: WindsorRow[] = Array.isArray(data) ? data : data.data ?? data.result ?? [];
  const subs = flag("--subscribers");
  console.log(await importWindsor(rows, channel, { subscribers: subs ? Number(subs) : undefined }));
  await db().end();
}
