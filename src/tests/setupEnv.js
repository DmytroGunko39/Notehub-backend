// Integration tests build the app with createApp(), which requires FRONTEND_URL.
// Default it so `npm test` works on a fresh clone and in CI, with no .env file.
process.env.FRONTEND_URL ??= 'http://localhost:3000';
