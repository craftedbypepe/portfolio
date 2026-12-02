// Vercel entrypoint (services mode): the Express app as a default export, built to dist/vercel.js.
// Recorded mode only: with no cost caps or Redis configured, the live gate stays closed.
import { createApp } from './app.js';

export default createApp();
