// Vercel Services detects the api service by this file. At runtime Vercel serves the service output directory
// (dist-vercel/), whose only file is the self-contained ESM bundle app.mjs from `bun run build:vercel`.
// Vercel's default output (dist/) is not used: there tsc emits .js files that the function loads as CommonJS.
export { default } from './dist-vercel/app.mjs';
