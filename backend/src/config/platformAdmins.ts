import fs from 'fs';
import path from 'path';

/**
 * Platform admin emails = people who can open /admin and manage free partner access.
 * This is NOT the same as Organization role "admin" (customer-side).
 *
 * Sources (merged, case-insensitive):
 *  1. config/platform-admins.json (shipped with deploy)
 *  2. PLATFORM_ADMINS_FILE path override
 *  3. PLATFORM_ADMIN_EMAILS env (comma-separated) for Railway secrets without rebuild
 */

let cached: Set<string> | null = null;

function configDir(): string {
  // Compiled: dist/config → ../../config ; tsx dev: src/config → ../../config
  return path.resolve(__dirname, '../../config');
}

function loadEmailsFromFile(filePath: string): string[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const data = JSON.parse(raw) as { emails?: unknown };
    if (!Array.isArray(data.emails)) return [];
    return data.emails
      .filter((e): e is string => typeof e === 'string')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
  } catch (err) {
    console.warn(
      `[platformAdmins] Failed to read ${filePath}:`,
      err instanceof Error ? err.message : err
    );
    return [];
  }
}

function loadFromEnv(): string[] {
  return (process.env.PLATFORM_ADMIN_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function getPlatformAdminEmails(): string[] {
  return [...getPlatformAdminSet()];
}

function getPlatformAdminSet(): Set<string> {
  if (cached) return cached;

  const emails = new Set<string>();

  const defaultFile = path.join(configDir(), 'platform-admins.json');
  for (const e of loadEmailsFromFile(defaultFile)) emails.add(e);

  // Optional extra file (e.g. mounted secret in production)
  const overridePath =
    process.env.PLATFORM_ADMINS_FILE ||
    path.join(configDir(), 'platform-admins.local.json');
  if (overridePath !== defaultFile) {
    for (const e of loadEmailsFromFile(overridePath)) emails.add(e);
  }

  for (const e of loadFromEnv()) emails.add(e);

  cached = emails;
  if (emails.size === 0) {
    console.warn(
      '[platformAdmins] No platform admin emails configured — /admin will be unreachable. Set config/platform-admins.json or PLATFORM_ADMIN_EMAILS.'
    );
  } else {
    console.log(
      `[platformAdmins] ${emails.size} platform admin email(s) loaded`
    );
  }
  return emails;
}

/** Call after tests or hot-reload of config if needed */
export function reloadPlatformAdmins(): void {
  cached = null;
}

export function isPlatformAdminEmail(email: string): boolean {
  if (!email) return false;
  return getPlatformAdminSet().has(email.trim().toLowerCase());
}
