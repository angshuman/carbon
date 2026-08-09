/**
 * Fully automated local Stripe bootstrap (no Dashboard):
 *  1) Uses STRIPE_SECRET_KEY if set, else runs `stripe sandbox create --from-git --non-interactive`
 *  2) Creates products/prices via setupStripe
 *  3) Optionally starts guidance for webhook listen
 *
 * Requires Stripe CLI on PATH (or STRIPE_CLI=/path/to/stripe).
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

const root = path.resolve(__dirname, '../..');
const envPath = path.join(root, '.env');
dotenv.config({ path: envPath });

function run(
  cmd: string,
  args: string[],
  opts?: { env?: NodeJS.ProcessEnv; input?: string }
) {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8',
    env: { ...process.env, ...opts?.env },
    input: opts?.input,
  });
  return r;
}

function findStripeCli(): string {
  if (process.env.STRIPE_CLI) return process.env.STRIPE_CLI;
  const which = run('which', ['stripe']);
  if (which.status === 0 && which.stdout.trim()) return which.stdout.trim();
  if (fs.existsSync('/tmp/stripe')) return '/tmp/stripe';
  throw new Error(
    'Stripe CLI not found. Download: https://github.com/stripe/stripe-cli/releases or set STRIPE_CLI='
  );
}

function upsertEnv(file: string, vars: Record<string, string>) {
  let content = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  for (const [k, v] of Object.entries(vars)) {
    const line = `${k}=${v}`;
    const re = new RegExp(`^${k}=.*$`, 'm');
    if (re.test(content)) content = content.replace(re, line);
    else {
      if (content && !content.endsWith('\n')) content += '\n';
      content += `${line}\n`;
    }
  }
  fs.writeFileSync(file, content, 'utf8');
}

async function main() {
  let secret = process.env.STRIPE_SECRET_KEY || '';

  if (
    !secret ||
    !(
      secret.startsWith('sk_') ||
      secret.startsWith('rk_') ||
      secret.startsWith('rkcs_')
    )
  ) {
    console.log('No STRIPE_SECRET_KEY — creating temporary Stripe sandbox via CLI…\n');
    const stripeBin = findStripeCli();
    const r = run(stripeBin, [
      'sandbox',
      'create',
      '--from-git',
      '--non-interactive',
    ]);
    if (r.status !== 0) {
      console.error(r.stderr || r.stdout);
      process.exit(1);
    }
    const out = (r.stdout || '') + (r.stderr || '');
    // JSON may be last object in output
    const jsonMatch = out.match(/\{[\s\S]*"secret_key"[\s\S]*\}/);
    if (!jsonMatch) {
      console.error('Could not parse sandbox output:\n', out);
      process.exit(1);
    }
    const parsed = JSON.parse(jsonMatch[0]) as {
      secret_key: string;
      publishable_key?: string;
      claim_url?: string;
      expires_at?: string;
      account_id?: string;
    };
    secret = parsed.secret_key;
    upsertEnv(envPath, {
      STRIPE_SECRET_KEY: secret,
      ...(parsed.publishable_key
        ? { STRIPE_PUBLISHABLE_KEY: parsed.publishable_key }
        : {}),
    });
    console.log('Sandbox created.');
    if (parsed.expires_at) console.log(`  expires: ${parsed.expires_at}`);
    if (parsed.claim_url)
      console.log(
        `  claim (optional, keeps sandbox): ${parsed.claim_url}`
      );
    console.log('');
  } else {
    console.log('Using existing STRIPE_SECRET_KEY from environment / .env\n');
  }

  // Run catalog setup as child so it reloads env
  const setup = run(
    'npx',
    ['tsx', path.join(root, 'src/scripts/setupStripe.ts')],
    { env: { ...process.env, STRIPE_SECRET_KEY: secret } }
  );
  process.stdout.write(setup.stdout || '');
  process.stderr.write(setup.stderr || '');
  if (setup.status !== 0) process.exit(setup.status || 1);

  console.log(`
Webhook secret (run in another terminal while developing):
  ${findStripeCli()} listen --forward-to localhost:8000/api/billing/webhook

Copy the whsec_… line into backend/.env as STRIPE_WEBHOOK_SECRET, then restart the API.
`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
