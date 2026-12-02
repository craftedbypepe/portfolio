// Repo-wide check of recorded demo fixtures (*.recorded.json): schema, key integrity and expiry (S6).
// Fails on any integrity problem or expired fixture; warns about fixtures expiring within 30 days.
// Each app also validates its fixtures against its own registry in its tests.
//   bun scripts/check-fixtures.ts [--now 2026-12-01]
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { checkFixture, fixtureStatus } from '@portfolio/demo';

const root = join(import.meta.dirname, '..');
const nowArg = process.argv.indexOf('--now');
const now = nowArg > 0 ? new Date(`${process.argv[nowArg + 1]}T00:00:00Z`) : new Date();

const found: string[] = [];
const walk = (dir: string) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', '.turbo', 'storybook-static'].includes(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.recorded.json')) found.push(p);
  }
};
// `apps/` may not exist at all (git keeps no empty folders), so skip missing roots.
for (const top of ['apps', 'packages']) if (existsSync(join(root, top))) walk(join(root, top));

let failed = 0;
for (const file of found.sort()) {
  const raw = JSON.parse(readFileSync(file, 'utf8')) as { expiresAt?: string };
  const check = await checkFixture(raw, null);
  const status =
    check.ok && raw.expiresAt ? fixtureStatus({ expiresAt: raw.expiresAt }, now) : 'invalid';
  const name = relative(root, file);
  if (!check.ok) console.error(`FAIL ${name}: ${check.problems.join('; ')}`);
  else if (status === 'expired') console.error(`FAIL ${name}: expired on ${raw.expiresAt}`);
  else if (status === 'expiring') console.warn(`WARN ${name}: expires on ${raw.expiresAt}`);
  if (!check.ok || status === 'expired') failed++;
}
console.log(`recorded fixtures: ${found.length} checked, ${failed} failing`);
process.exit(failed ? 1 : 0);
