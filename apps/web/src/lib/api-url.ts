/** Where the Next.js server reaches the API. Browsers use /api/* instead. */
export const API_INTERNAL_URL = (
  process.env.API_INTERNAL_URL || `http://127.0.0.1:${process.env.API_PORT || '4100'}`
).replace(/\/+$/, '');
