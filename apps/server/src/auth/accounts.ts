import { getAdapter } from "../adapters/registry.js";
import type { AdapterContext, Credentials, DiscoveredAccount, HttpClient } from "../adapters/types.js";
import { PlatformApiError } from "../adapters/types.js";
import { db, maybeOne, one, type Queryable } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { decryptJson, encryptJson } from "../lib/crypto.js";

export interface AccountRow {
  id: string; platform: string; external_account_id: string; display_name: string | null; handle: string | null;
  status: string; data_mode: "production" | "mock"; metadata: Record<string, unknown>;
}

export async function upsertAccount(platform: string, acc: DiscoveredAccount, dataMode: "production" | "mock", q: Queryable = db()): Promise<AccountRow> {
  const row = await one<AccountRow>(q,
    `INSERT INTO platform_accounts (platform, external_account_id, display_name, handle, status, scopes, data_mode, metadata)
     VALUES ($1,$2,$3,$4,'connected',$5,$6,$7)
     ON CONFLICT (platform, external_account_id) DO UPDATE SET display_name=EXCLUDED.display_name, handle=EXCLUDED.handle,
       status='connected', scopes=EXCLUDED.scopes, metadata=platform_accounts.metadata || EXCLUDED.metadata, updated_at=now()
     RETURNING *`,
    [platform, acc.externalAccountId, acc.displayName, acc.handle ?? null, (acc.credentials.scope ?? "").split(/[ ,]+/).filter(Boolean), dataMode, acc.metadata ?? {}]);
  await saveCredentials(row.id, acc.credentials, q);
  await audit("owner", "account.connected", "platform_account", row.id, { platform, external: acc.externalAccountId }, q);
  return row;
}

export async function saveCredentials(accountId: string, creds: Credentials, q: Queryable = db()): Promise<void> {
  await q.query(
    `INSERT INTO oauth_credentials (account_id, ciphertext, expires_at) VALUES ($1,$2,$3)
     ON CONFLICT (account_id) DO UPDATE SET ciphertext=EXCLUDED.ciphertext, expires_at=EXCLUDED.expires_at, updated_at=now()`,
    [accountId, encryptJson(creds), creds.expires_at ? new Date(creds.expires_at) : null]);
}

export async function loadCredentials(accountId: string): Promise<Credentials> {
  const row = await maybeOne<{ ciphertext: string }>(db(), `SELECT ciphertext FROM oauth_credentials WHERE account_id=$1`, [accountId]);
  if (!row) throw new PlatformApiError("No stored credentials; connect the account first", 401, false, "auth");
  return decryptJson<Credentials>(row.ciphertext);
}

/** Build an adapter context that transparently refreshes expiring tokens and marks accounts needing re-auth. */
export function contextFor(account: AccountRow, http: HttpClient = fetch): AdapterContext {
  const adapter = getAdapter(account.platform);
  let cached: Credentials | undefined;
  return {
    accountExternalId: account.external_account_id,
    http,
    async getCredentials() {
      if (cached && (!cached.expires_at || cached.expires_at > Date.now() + 120_000)) return cached;
      let creds = await loadCredentials(account.id);
      if (creds.expires_at && creds.expires_at < Date.now() + 120_000 && adapter.refreshCredentials) {
        try {
          creds = await adapter.refreshCredentials(creds, http);
          await saveCredentials(account.id, creds);
        } catch (e) {
          if (e instanceof PlatformApiError && e.kind === "auth" || (e as PlatformApiError).status === 400) {
            await db().query(`UPDATE platform_accounts SET status='needs_reauth', updated_at=now() WHERE id=$1`, [account.id]);
            await audit("system", "account.needs_reauth", "platform_account", account.id, { error: (e as Error).message });
          }
          throw e;
        }
      }
      cached = creds;
      return creds;
    },
  };
}

export async function getAccount(id: string): Promise<AccountRow> {
  return one<AccountRow>(db(), `SELECT * FROM platform_accounts WHERE id=$1`, [id]);
}
export async function accountsFor(platform: string): Promise<AccountRow[]> {
  return (await db().query(`SELECT * FROM platform_accounts WHERE platform=$1 AND status <> 'disconnected' ORDER BY connected_at`, [platform])).rows;
}
