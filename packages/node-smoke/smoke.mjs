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
  '@portfolio/genui': (m) => {
    const rt = m.createRuntime();
    const spec = {
      schemaVersion: '1.0',
      surfaceId: 'main',
      revision: 1,
      intent: { label: 'smoke', confidence: 'high' },
      root: 't',
      nodes: [{ id: 't', type: 'Text', props: { text: 'Hello', tone: 'body' } }],
      sources: [],
      actions: [],
    };
    if (!rt.validate(spec).ok) throw new Error('valid spec rejected');
    return `${Object.keys(m).length} exports, validate ok`;
  },
  '@portfolio/genui/react': (m) => {
    if (typeof m.Surface !== 'function') throw new Error('Surface missing');
    return `${Object.keys(m).length} exports`;
  },
  '@portfolio/demo': (m) => {
    if (m.FIXTURE_FORMAT !== 'p27-recorded/1') throw new Error('unexpected fixture format');
    return `${Object.keys(m).length} exports`;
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
