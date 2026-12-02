// Node ESM import smoke test (SIE-143). Runs under plain Node, not Bun or Vite, so extensionless specifiers,
// missing exports or browser-only top-level code in a package's dist/ fail here first.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const checks = {
  '@portfolio/ui': (m) => {
    const html = renderToStaticMarkup(createElement(m.Button, null, 'Compare works'));
    if (!html.includes('Compare works')) throw new Error('Button did not render on the server');
    return `${Object.keys(m).length} exports, Button renders`;
  },
  '@portfolio/ai-core': async (m) => {
    const key = await m.demoKey({ model: 'm', promptVersion: 'v', payload: { a: 1 } });
    if (!/^[0-9a-f]{16}$/.test(key)) throw new Error(`bad demoKey ${key}`);
    return `${Object.keys(m).length} exports, demoKey ok`;
  },
};

let failed = 0;
for (const [name, check] of Object.entries(checks)) {
  try {
    console.log(`ok   ${name}: ${await check(await import(name))}`);
  } catch (error) {
    failed++;
    console.error(`FAIL ${name}: ${error?.code ?? ''} ${error?.message ?? error}`);
  }
}
process.exit(failed ? 1 : 0);
