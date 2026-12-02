import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../server.js';
import SessionsCollection from '../db/models/session.js';
import { setupTestDb } from '../tests/setupTestDb.js';
import { getEnvVar } from '../utils/getEnvVar.js';
import { getAllowedOrigin, normalizeOrigin } from './csrfOrigin.js';

// The origin a browser on our own frontend would send, derived from the same
// variable the running app reads. Hard-coding one here would let these tests
// pass against an origin the app itself refuses.
const OUR_ORIGIN = normalizeOrigin(getEnvVar('FRONTEND_URL'));

const FOREIGN_ORIGIN = 'https://evil.example.com';

// Registers a user, logs in, and returns the two auth cookies exactly as the
// server set them, still percent-encoded, so the requests below go through the
// same encode/decode round trip a real browser does. Neither call carries an
// Origin header, which is the non-browser case the guard lets through — so the
// fixture is unaffected by what is under test.
const loginAndGetCookies = async (app, email, password = 'secret123') => {
  await request(app).post('/auth/register').send({ email, password });

  const response = await request(app)
    .post('/auth/login')
    .send({ email, password });

  const setCookie = response.headers['set-cookie'] ?? [];
  const valueOf = (name) => {
    const cookie = setCookie.find((entry) => entry.startsWith(`${name}=`));
    return cookie ? cookie.split(';')[0].slice(name.length + 1) : null;
  };

  return {
    accessToken: response.body.data.accessToken,
    sessionId: valueOf('sessionId'),
    refreshToken: valueOf('refreshToken'),
  };
};

const authCookies = (user) => [
  `sessionId=${user.sessionId}`,
  `refreshToken=${user.refreshToken}`,
];

// Swaps FRONTEND_URL for the duration of one test and always puts it back, so a
// test that pins the behaviour of a badly configured variable cannot leak that
// value into the next one. Both the CORS config and the guard read the variable,
// so this is the one knob that reconfigures them together.
const withFrontendUrl = async (value, run) => {
  const original = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = value;

  try {
    return await run();
  } finally {
    // Assigning undefined would leave the string 'undefined' behind.
    if (original === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = original;
    }
  }
};

// The comparison is the whole guard: get it wrong in the lenient direction and
// an attacker's origin is accepted, get it wrong in the strict direction and our
// own frontend is locked out. The expectations here are written out literally
// rather than computed, so they pin the behaviour instead of restating it.
describe('normalizeOrigin', () => {
  it('ignores a trailing slash, which a configured URL has and an Origin never does', () => {
    expect(normalizeOrigin('https://app.example.com/')).toBe(
      'https://app.example.com',
    );
    expect(normalizeOrigin('https://app.example.com')).toBe(
      'https://app.example.com',
    );
  });

  it('ignores a path left on the configured URL', () => {
    expect(normalizeOrigin('https://app.example.com/reset-password')).toBe(
      'https://app.example.com',
    );
  });

  it('ignores host casing and a redundant default port', () => {
    expect(normalizeOrigin('https://APP.Example.COM')).toBe(
      'https://app.example.com',
    );
    expect(normalizeOrigin('https://app.example.com:443')).toBe(
      'https://app.example.com',
    );
  });

  it('keeps the port, scheme and host apart from one another', () => {
    expect(normalizeOrigin('http://localhost:3000')).toBe(
      'http://localhost:3000',
    );

    // Each of these differs from the one above in exactly one component, and
    // none of them is the same origin.
    expect(normalizeOrigin('http://localhost:3001')).not.toBe(
      'http://localhost:3000',
    );
    expect(normalizeOrigin('https://localhost:3000')).not.toBe(
      'http://localhost:3000',
    );
    expect(normalizeOrigin('http://localhost.evil.com:3000')).not.toBe(
      'http://localhost:3000',
    );
  });

  // null, not a string, so that two unparseable values can never be found equal
  // to each other and let a request through.
  it('returns null for anything that is not a real origin', () => {
    expect(normalizeOrigin('null')).toBeNull();
    expect(normalizeOrigin('')).toBeNull();
    expect(normalizeOrigin('not a url')).toBeNull();
    expect(normalizeOrigin(undefined)).toBeNull();

    // Two Origin headers arrive joined; a sandboxed iframe or a file:// page
    // sends an opaque origin. Both are refused rather than normalised.
    expect(normalizeOrigin('https://a.com, https://b.com')).toBeNull();
    expect(normalizeOrigin('file:///tmp/attack.html')).toBeNull();
  });
});

// The one resolver both the CORS config and the guard are built from. It throws
// rather than returning null, because every alternative leaves a server running
// that no browser can talk to.
describe('getAllowedOrigin', () => {
  it('returns the normalised origin of FRONTEND_URL', async () => {
    await withFrontendUrl('https://notehub.example.com', () => {
      expect(getAllowedOrigin()).toBe('https://notehub.example.com');
    });
  });

  it('returns the same origin whether or not FRONTEND_URL has a trailing slash', async () => {
    await withFrontendUrl('https://notehub.example.com/', () => {
      expect(getAllowedOrigin()).toBe('https://notehub.example.com');
    });
  });

  it('throws, naming the variable and the value, when FRONTEND_URL is not a URL', async () => {
    // The realistic mistake: the scheme left off in a hosting dashboard.
    await withFrontendUrl('notehub.example.com', () => {
      expect(() => getAllowedOrigin()).toThrow(
        /FRONTEND_URL must be an absolute URL/,
      );

      // The message has to carry the offending value, or whoever reads the
      // deploy log still has to go looking for it.
      expect(() => getAllowedOrigin()).toThrow(/got: "notehub.example.com"/);
    });
  });
});

// A FRONTEND_URL that is not a URL has to stop the process while the deploy log
// is still being read. The alternative is a server that passes its health check
// and is broken only inside the browser, which is the silent failure this whole
// change exists to avoid.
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

// Logout deletes a session on the strength of the cookies alone, so a page on
// another site could log our users out by firing a request at it.
describe('POST /auth/logout', () => {
  setupTestDb();

  it('answers 403 and leaves the session alive for a foreign Origin', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    const response = await request(app)
      .post('/auth/logout')
      .set('Origin', FOREIGN_ORIGIN)
      .set('Cookie', authCookies(user));

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Request origin is not allowed');

    // The point of the guard: the cookies were valid and the session survived.
    expect(await SessionsCollection.findById(user.sessionId)).not.toBeNull();
  });

  it('still deletes the session for our own Origin', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    const response = await request(app)
      .post('/auth/logout')
      .set('Origin', OUR_ORIGIN)
      .set('Cookie', authCookies(user));

    expect(response.status).toBe(204);
    expect(await SessionsCollection.findById(user.sessionId)).toBeNull();
  });

  // Pins the lenient half of the policy: no Origin means no browser, and CSRF
  // without a browser is not possible. curl and mobile clients keep working.
  it('still deletes the session when no Origin is sent at all', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    const response = await request(app)
      .post('/auth/logout')
      .set('Cookie', authCookies(user));

    expect(response.status).toBe(204);
    expect(await SessionsCollection.findById(user.sessionId)).toBeNull();
  });
});

// A refresh rotates the session: the old row is deleted and a new one is
// created. That makes this GET state-changing, so a cross-site request to it
// would destroy the refresh token the real frontend is holding.
describe('GET /auth/session', () => {
  setupTestDb();

  it('answers 403 and leaves the session unrotated for a foreign Origin', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    const response = await request(app)
      .get('/auth/session')
      .set('Origin', FOREIGN_ORIGIN)
      .set('Cookie', authCookies(user));

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Request origin is not allowed');

    // Rotation deletes this row and inserts another, so the original id still
    // being there — and there being only one row — shows nothing moved.
    expect(await SessionsCollection.findById(user.sessionId)).not.toBeNull();
    expect(await SessionsCollection.countDocuments()).toBe(1);

    // And the token the client holds still works, which is what the frontend
    // actually depends on.
    const retry = await request(app)
      .get('/auth/session')
      .set('Origin', OUR_ORIGIN)
      .set('Cookie', authCookies(user));

    expect(retry.status).toBe(200);
  });

  it('still rotates the session for our own Origin', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    const response = await request(app)
      .get('/auth/session')
      .set('Origin', OUR_ORIGIN)
      .set('Cookie', authCookies(user));

    expect(response.status).toBe(200);
    expect(response.body.data.accessToken).toBeTruthy();

    // Rotated: the row behind the old refresh token is gone, one new row stands
    // in its place.
    expect(await SessionsCollection.findById(user.sessionId)).toBeNull();
    expect(await SessionsCollection.countDocuments()).toBe(1);
  });

  it('still rotates the session when no Origin is sent at all', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    const response = await request(app)
      .get('/auth/session')
      .set('Cookie', authCookies(user));

    expect(response.status).toBe(200);
    expect(await SessionsCollection.findById(user.sessionId)).toBeNull();
    expect(await SessionsCollection.countDocuments()).toBe(1);
  });
});

// The guard existing as a function proves nothing; these go through the real app
// and fail if it is ever unmounted. Each case also sends a body that the route's
// own validation would reject, so a 403 shows the guard ran before anything
// else — and without it these would answer 400, 204 or 401 instead, never 403.
describe('csrfOrigin is mounted on the /auth routes', () => {
  setupTestDb();

  const routes = [
    ['post', '/auth/register'],
    ['post', '/auth/login'],
    ['post', '/auth/logout'],
    ['get', '/auth/session'],
    ['post', '/auth/forgot-password'],
    ['post', '/auth/reset-password'],
  ];

  for (const [method, path] of routes) {
    it(`refuses a foreign Origin on ${method.toUpperCase()} ${path}`, async () => {
      const agent = request(createApp());

      const response = await agent[method](path)
        .set('Origin', FOREIGN_ORIGIN)
        .send({});

      expect(response.status).toBe(403);
      expect(response.body.message).toBe('Request origin is not allowed');
    });
  }

  // The boundary. /notes and /users authenticate with a Bearer access token
  // that a cross-site page has no way to read or attach, so they are not open
  // to CSRF and deliberately keep working from any origin.
  it('leaves the token-authenticated routes open to any Origin', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    const response = await request(app)
      .get('/notes')
      .set('Origin', FOREIGN_ORIGIN)
      .set('Authorization', `Bearer ${user.accessToken}`);

    expect(response.status).toBe(200);
  });
});

// The one way this change could break production rather than protect it: a
// FRONTEND_URL saved with a slash on the end, compared against an Origin header
// that never has one, would 403 our own frontend on every request. Both sides
// are written out literally here, so this holds even if normalizeOrigin is
// rewritten.
describe('FRONTEND_URL stored with a trailing slash', () => {
  setupTestDb();

  const CONFIGURED = 'https://notehub.example.com/';

  // What a browser on that frontend actually sends. An Origin header never has
  // a trailing slash, so this is the value both layers have to match against.
  const SENT = 'https://notehub.example.com';

  it('still lets the guard accept our own frontend', async () => {
    await withFrontendUrl(CONFIGURED, async () => {
      const app = createApp();
      const user = await loginAndGetCookies(app, 'dima@example.com');

      const response = await request(app)
        .post('/auth/logout')
        .set('Origin', SENT)
        .set('Cookie', authCookies(user));

      expect(response.status).toBe(204);
      expect(await SessionsCollection.findById(user.sessionId)).toBeNull();
    });
  });

  it('still lets the guard refuse a foreign Origin', async () => {
    await withFrontendUrl(CONFIGURED, async () => {
      const app = createApp();
      const user = await loginAndGetCookies(app, 'dima@example.com');

      const response = await request(app)
        .post('/auth/logout')
        .set('Origin', FOREIGN_ORIGIN)
        .set('Cookie', authCookies(user));

      expect(response.status).toBe(403);
      expect(await SessionsCollection.findById(user.sessionId)).not.toBeNull();
    });
  });

  // The guard passing is only half of it. The cors package compares the
  // configured origin against the Origin header as plain strings, so given the
  // raw variable it would answer with no Access-Control-Allow-Origin at all and
  // the browser would throw every request away before reading the status. This
  // is the half that is invisible from the server side.
  it('lets CORS answer our own frontend', async () => {
    await withFrontendUrl(CONFIGURED, async () => {
      const response = await request(createApp()).get('/').set('Origin', SENT);

      expect(response.status).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBe(SENT);

      // Without this the browser discards the response even with the header
      // above, and the auth cookies would never be sent in the first place.
      expect(response.headers['access-control-allow-credentials']).toBe('true');
    });
  });

  // The most direct statement of the bug this fixes. Given a fixed string, cors
  // echoes it verbatim and never looks at the request Origin at all, so the raw
  // variable would have put the trailing slash straight into the header — and a
  // browser rejects an Access-Control-Allow-Origin that is not character for
  // character its own origin.
  it('sends an Access-Control-Allow-Origin without the configured trailing slash', async () => {
    await withFrontendUrl(CONFIGURED, async () => {
      const response = await request(createApp()).get('/').set('Origin', SENT);

      expect(response.headers['access-control-allow-origin']).not.toBe(
        CONFIGURED,
      );
      expect(response.headers['access-control-allow-origin']).toBe(SENT);
    });
  });

  // And it is still our origin that goes out, never the caller's, so a foreign
  // page gets a header that does not match itself and the browser discards the
  // response. Reflecting requestOrigin here would hand every site access.
  it('never echoes a foreign Origin back', async () => {
    await withFrontendUrl(CONFIGURED, async () => {
      const response = await request(createApp())
        .get('/')
        .set('Origin', FOREIGN_ORIGIN);

      expect(response.headers['access-control-allow-origin']).toBe(SENT);
      expect(response.headers['access-control-allow-origin']).not.toBe(
        FOREIGN_ORIGIN,
      );
    });
  });
});
