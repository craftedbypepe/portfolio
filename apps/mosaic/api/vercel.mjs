// Vercel entrypoint (services mode). Plain JS that exists in the repo, so Vercel can detect the service at import
// time; it loads the app compiled by the service buildCommand. Recorded mode only: live AI stays off.
import { createApp } from './dist/index.js';

export default createApp();
