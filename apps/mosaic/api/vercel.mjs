// Vercel entrypoint (services mode). Vercel loads compiled .js files as CommonJS (its function package has no
// "type": "module"), so the API ships as one self-contained ES module bundle (`bun run build:vercel`), and .mjs is
// ESM everywhere. Recorded mode only: live AI stays off.
import { createApp } from './dist/vercel.bundle.mjs';

export default createApp();
