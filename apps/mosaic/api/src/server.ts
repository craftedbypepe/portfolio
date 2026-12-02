import { createApp } from './app.js';

const port = Number(process.env['PORT'] ?? 8787);
createApp().listen(port, () =>
  console.log(`Mosaic harness API on http://localhost:${port} (recorded mode, no keys)`),
);
