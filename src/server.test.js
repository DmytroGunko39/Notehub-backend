import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from './server.js';
import { withFrontendUrl } from './tests/helpers.js';

// A FRONTEND_URL that is not a URL has to stop the process while the deploy log
// is still being read. The alternative is a server that passes its health check
// and is broken only inside the browser.
describe('startup', () => {
  it('refuses to create the app when FRONTEND_URL is not a URL', async () => {
    await withFrontendUrl('notehub.example.com', () => {
      expect(() => createApp()).toThrow(/FRONTEND_URL must be an absolute URL/);
    });
  });

  it('refuses to create the app when FRONTEND_URL is empty', async () => {
    await withFrontendUrl('', () => {
      expect(() => createApp()).toThrow(
        /Missing: process.env\['FRONTEND_URL'\]/,
      );
    });
  });

  it('creates the app normally for a usable FRONTEND_URL', async () => {
    // Guards the two above: without this they would also pass if createApp
    // threw for some unrelated reason.
    await withFrontendUrl('https://notehub.example.com/', () => {
      expect(() => createApp()).not.toThrow();
    });
  });
});

// FRONTEND_URL saved with a slash on the end, as a human typing it into a
// dashboard may well do. Both sides are written out literally, so these hold
// even if getAllowedOrigin is rewritten.
describe('CORS', () => {
  const CONFIGURED = 'https://notehub.example.com/';

  // What a browser on that frontend sends. An Origin header never has a
  // trailing slash.
  const SENT = 'https://notehub.example.com';

  const FOREIGN = 'https://evil.example.com';

  // Given a fixed string, cors echoes it verbatim and never looks at the
  // request's Origin, so the raw variable would put the slash into the header,
  // and a browser rejects an Access-Control-Allow-Origin that is not character
  // for character its own origin.
  it('answers our frontend with its origin, without the configured slash', async () => {
    await withFrontendUrl(CONFIGURED, async () => {
      const response = await request(createApp()).get('/').set('Origin', SENT);

      expect(response.status).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBe(SENT);

      // Without this the browser discards a credentialed response even with
      // the header above.
      expect(response.headers['access-control-allow-credentials']).toBe('true');
    });
  });

  // Reflecting the caller's Origin here would hand every site access.
  it('never echoes a foreign Origin back', async () => {
    await withFrontendUrl(CONFIGURED, async () => {
      const response = await request(createApp())
        .get('/')
        .set('Origin', FOREIGN);

      expect(response.headers['access-control-allow-origin']).toBe(SENT);
    });
  });
});

// The /auth routes used to refuse a foreign Origin with 403. That check is gone
// on purpose: the browser never calls this API directly (the Vercel frontend
// calls it server to server, with no Origin), and the auth cookies are
// host-only on the frontend's domain, so a cross-site page has no cookie to
// send here. CSRF protection belongs on the frontend's /api routes instead.
//
// The body is empty, so validation answers 400 before any database is touched.
// A 403 here would mean an Origin check is back on /auth.
describe('/auth does not check Origin', () => {
  it('lets a request with a foreign Origin reach validation', async () => {
    await withFrontendUrl('https://notehub.example.com', async () => {
      const response = await request(createApp())
        .post('/auth/login')
        .set('Origin', 'https://evil.example.com')
        .send({});

      expect(response.status).toBe(400);
    });
  });
});
