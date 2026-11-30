import { z } from "zod";

const bool = z
  .string()
  .optional()
  .transform((v) => v === "1" || v === "true");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(8787),
  PUBLIC_BASE_URL: z.string().url().default("http://localhost:8787"),
  DATABASE_URL: z.string().default("postgres://postgres@localhost:5432/holdup"),
  STORAGE_DIR: z.string().default("./storage"),
  // 32-byte key, base64. Encrypts OAuth tokens at rest. Generate: openssl rand -base64 32
  CREDENTIALS_KEY: z.string().optional(),
  // Signs approval links and session cookies. Generate: openssl rand -base64 32
  APP_SECRET: z.string().optional(),
  // Dashboard login. scrypt hash created with `pnpm --filter @holdup/server tsx src/auth/hash-cli.ts`
  OWNER_PASSWORD_HASH: z.string().optional(),
  OWNER_EMAIL: z.string().email().optional(),

  // Google / YouTube OAuth (owner creates a Google Cloud project — see OPERATIONS.md)
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  // Meta / Facebook OAuth (owner creates a Meta app — see OPERATIONS.md)
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_GRAPH_VERSION: z.string().default("v27.0"),

  // Outbound mail (SMTP; e.g. a Gmail app password on a dedicated mailbox)
  SMTP_URL: z.string().optional(), // smtps://user:pass@smtp.gmail.com:465
  MAIL_FROM: z.string().optional(),
  // Inbound replies (IMAP polling of the same dedicated mailbox)
  IMAP_HOST: z.string().optional(),
  IMAP_PORT: z.coerce.number().default(993),
  IMAP_USER: z.string().optional(),
  IMAP_PASSWORD: z.string().optional(),
  // Domain(s) whose Authentication-Results we trust (the receiving mail provider, e.g. mx.google.com)
  IMAP_TRUSTED_AUTHSERV: z.string().default("mx.google.com"),

  EMAIL_ATTACH_LIMIT_BYTES: z.coerce.number().default(18 * 1024 * 1024),
  WORKER_ENABLED: bool,
  ENABLE_MOCK_ADAPTERS: bool,
});

export type Config = z.infer<typeof schema>;

let cached: Config | undefined;
export function config(): Config {
  if (!cached) cached = schema.parse(process.env);
  return cached;
}
export function setConfigForTests(overrides: Partial<Config>): void {
  cached = { ...schema.parse(process.env), ...overrides };
}

export function requireSecret(name: "CREDENTIALS_KEY" | "APP_SECRET"): string {
  const v = config()[name];
  if (!v) throw new Error(`${name} is not set. See .env.example and SECURITY.md.`);
  return v;
}
