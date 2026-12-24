// Side-effect entry of lib/env-loader.ts: loads `.env` exactly as `import 'dotenv/config'` (values already set win).
// Keep it the first import of an entry file so it runs before any module that reads env at import time (`@/db`).
import 'dotenv/config';
