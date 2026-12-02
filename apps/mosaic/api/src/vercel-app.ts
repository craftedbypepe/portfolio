// Vercel function entry: the Express app as a default export. `bun run build:vercel` bundles this file with all
// dependencies into dist-vercel/app.mjs (ESM via .mjs). Recorded mode only: live AI stays off.
import { createApp } from './app.js';

export default createApp();
