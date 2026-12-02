// Browser smoke for the Mosaic harness (SF-15 items 3, 4, 7): runs the signature journey on the BUILT app (not
// HMR) in real Chrome at the four standard viewports. Per step: axe-core (all rules, after animations settle),
// no horizontal overflow, focus on the surface heading after a composition change. Also FE-02 (local sort, no
// agent call) and Back restoring the exact composition. Uses installed Chrome (CHROME_PATH to override).
//   bun run build && bun scripts/smoke.ts
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { SCREENSHOT_VIEWPORTS } from '../../../../packages/ui/src/breakpoints';

const dist = join(import.meta.dirname, '..', 'dist');
if (!existsSync(join(dist, 'index.html'))) throw new Error('Build first: bun run build');
const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const chrome =
  process.env['CHROME_PATH'] ??
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ].find(existsSync);
if (!chrome) throw new Error('No Chrome found; set CHROME_PATH');

const server = Bun.serve({
  port: 0,
  fetch(req) {
    const path = new URL(req.url).pathname;
    const file = Bun.file(join(dist, path));
    return path !== '/' && existsSync(join(dist, path))
      ? new Response(file)
      : new Response(Bun.file(join(dist, 'index.html')));
  },
});
const url = `http://localhost:${server.port}/`;

const STEPS: [string, string][] = [
  ['Show me Bauhaus', 'discover'],
  ['Tell me about Marcel Breuer', 'understand'],
  ['Compare with Japanese furniture', 'compare'],
  ['What principles do they share?', 'connect'],
  ['Make an exhibition about that', 'curate'],
  ['Move it towards contemporary works', 'refine exhibition'],
];

const failures: string[] = [];
const check = (ok: boolean, msg: string) => {
  if (!ok) failures.push(msg);
};

async function step(page: Page, prompt: string) {
  await page.getByRole('button', { name: prompt, exact: true }).first().click();
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), undefined, {
    timeout: 10_000,
  });
  await page.waitForTimeout(350); // let entry animations settle before axe (SA-SHR-09)
}

async function audit(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  check(overflow <= 0, `${label}: horizontal overflow ${overflow}px`);
  const violations = (await page.evaluate(async () => {
    const r = await (
      window as unknown as {
        axe: { run: (c: Document) => Promise<{ violations: { id: string; nodes: unknown[] }[] }> };
      }
    ).axe.run(document);
    return r.violations.map((v) => `${v.id} (${v.nodes.length})`);
  })) as string[];
  check(violations.length === 0, `${label}: axe ${violations.join(', ')}`);
  return { overflow, violations: violations.length };
}

const browser = await chromium.launch({ executablePath: chrome, headless: true });
const report: Record<string, unknown>[] = [];
for (const vp of SCREENSHOT_VIEWPORTS) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
  await page.goto(url);
  await page.addScriptTag({ path: axePath });
  const start = await audit(page, `${vp.name} start`);
  let html5 = '';
  const steps: unknown[] = [];
  for (const [prompt, intent] of STEPS) {
    await step(page, prompt);
    const heading = await page.locator('main h2').first().textContent();
    check(heading === intent, `${vp.name} "${prompt}": heading "${heading}", expected "${intent}"`);
    const focused = await page.evaluate(() => document.activeElement?.tagName === 'H2');
    if (prompt !== STEPS[0]?.[0])
      check(focused, `${vp.name} "${prompt}": focus not on the new heading`);
    if (intent === 'curate') html5 = await page.locator('main [data-node-id="root"]').innerHTML();
    steps.push({ prompt, ...(await audit(page, `${vp.name} "${prompt}"`)), focused });
  }
  // Back restores the exact previous composition (F-08).
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.waitForTimeout(100);
  check(
    (await page.locator('main [data-node-id="root"]').innerHTML()) === html5,
    `${vp.name}: Back did not restore the exact composition`,
  );
  // FE-02: local sort, no agent call.
  await page.getByRole('button', { name: 'Show me Bauhaus', exact: true }).first().click();
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  await page.getByRole('button', { name: 'Sort by date', exact: true }).click();
  const routing = await page.getByTestId('routing').textContent();
  check(
    !!routing?.includes('agent call: no (local)'),
    `${vp.name}: sort was not local (${routing})`,
  );
  report.push({ viewport: `${vp.width}x${vp.height}`, start, steps: steps.length });
  await page.close();
}
await browser.close();
server.stop();
console.log(JSON.stringify(report));
console.log(
  failures.length
    ? `FAILURES (${failures.length}):\n${failures.join('\n')}`
    : 'browser smoke: all checks passed at 4 viewports',
);
process.exit(failures.length ? 1 : 0);
