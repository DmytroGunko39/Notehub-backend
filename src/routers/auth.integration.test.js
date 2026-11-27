import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../server.js';
import UsersCollection from '../db/models/user.js';
import SessionsCollection from '../db/models/session.js';
import { setupTestDb } from '../tests/setupTestDb.js';
import { REFRESH_TOKEN_LIFETIME } from '../constants/index.js';

// Registers a user, logs in, and returns the two auth cookies exactly as the
// server set them (still percent-encoded), so the tests go through the same
// encode/decode round trip a real browser does.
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

describe('POST /auth/register', () => {
  setupTestDb();

  // Test for successful user registration
  it('creates a user and never returns the password', async () => {
    const app = createApp();

    const response = await request(app)
      .post('/auth/register')
      .send({ email: 'dima@example.com', password: 'secret123' });

    expect(response.status).toBe(201);
    expect(response.body.data.email).toBe('dima@example.com');
    expect(response.body.data.password).toBeUndefined();

    const userInDb = await UsersCollection.findOne({
      email: 'dima@example.com',
    });

    expect(userInDb).not.toBeNull();
    expect(userInDb.password).not.toBe('secret123');
  });

  // Test for duplicate email registration
  it('rejects a duplicate email', async () => {
    const app = createApp();

    await request(app)
      .post('/auth/register')
      .send({ email: 'dima@example.com', password: 'secret123' });

    const response = await request(app)
      .post('/auth/register')
      .send({ email: 'dima@example.com', password: 'secret123' });

    expect(response.status).toBe(409);
    expect(response.body.message).toBe('Email already in use');
  });
});

describe('POST /auth/logout', () => {
  setupTestDb();

  // (a) Deleting a session must require the refresh token, not just the id.
  it('keeps the session alive when only someone else’s sessionId is sent', async () => {
    const app = createApp();
    const victim = await loginAndGetCookies(app, 'victim@example.com');

    const response = await request(app)
      .post('/auth/logout')
      .set('Cookie', [`sessionId=${victim.sessionId}`]);

    expect(response.status).toBe(204);
    expect(await SessionsCollection.findById(victim.sessionId)).not.toBeNull();
  });

  // (b) A valid refresh token only ever unlocks the session it belongs to.
  it('keeps both sessions alive when someone else’s sessionId is paired with the attacker’s own refreshToken', async () => {
    const app = createApp();
    const victim = await loginAndGetCookies(app, 'victim@example.com');
    const attacker = await loginAndGetCookies(app, 'attacker@example.com');

    const response = await request(app)
      .post('/auth/logout')
      .set('Cookie', [
        `sessionId=${victim.sessionId}`,
        `refreshToken=${attacker.refreshToken}`,
      ]);

    expect(response.status).toBe(204);
    expect(await SessionsCollection.findById(victim.sessionId)).not.toBeNull();
    expect(
      await SessionsCollection.findById(attacker.sessionId),
    ).not.toBeNull();
  });

  // (c) The refresh cookie lives 7 days, the access token 30 minutes, so logout
  // has to keep working long after the access token is dead.
  it('deletes the session when the access token has already expired', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    await SessionsCollection.findByIdAndUpdate(user.sessionId, {
      accessTokenValidUntil: new Date(Date.now() - 1000),
    });

    const response = await request(app)
      .post('/auth/logout')
      .set('Cookie', [
        `sessionId=${user.sessionId}`,
        `refreshToken=${user.refreshToken}`,
      ]);

    expect(response.status).toBe(204);
    expect(await SessionsCollection.findById(user.sessionId)).toBeNull();
  });

  // (d) A malformed id must not reach the database and turn a CastError into a 500.
  it('answers 204 rather than 500 when sessionId is not a valid ObjectId', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    const response = await request(app)
      .post('/auth/logout')
      .set('Cookie', [
        'sessionId=not-an-objectid',
        `refreshToken=${user.refreshToken}`,
      ]);

    expect(response.status).toBe(204);
    expect(await SessionsCollection.findById(user.sessionId)).not.toBeNull();
  });

  // (e) Logout is always a success, even with nothing to act on.
  it('answers 204 when no cookies are sent at all', async () => {
    const app = createApp();

    const response = await request(app).post('/auth/logout');

    expect(response.status).toBe(204);
  });

  // (f) The ordinary case still works.
  it('deletes the session for the owner of both cookies', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    expect(await SessionsCollection.countDocuments()).toBe(1);

    const response = await request(app)
      .post('/auth/logout')
      .set('Cookie', [
        `sessionId=${user.sessionId}`,
        `refreshToken=${user.refreshToken}`,
      ]);

    expect(response.status).toBe(204);
    expect(await SessionsCollection.findById(user.sessionId)).toBeNull();
  });

  // cookie-parser decodes a `j:`-prefixed cookie into an object, so without a
  // type check `refreshToken` could arrive as a query operator and match any session.
  it('ignores a refreshToken cookie that decodes to a query operator', async () => {
    const app = createApp();
    const victim = await loginAndGetCookies(app, 'victim@example.com');

    const response = await request(app)
      .post('/auth/logout')
      .set('Cookie', [
        `sessionId=${victim.sessionId}`,
        'refreshToken=j:{"$ne":null}',
      ]);

    expect(response.status).toBe(204);
    expect(await SessionsCollection.findById(victim.sessionId)).not.toBeNull();
  });

  // The cookies are cleared with the same attributes they were set with.
  it('clears both cookies with the attributes they were set with', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    const response = await request(app)
      .post('/auth/logout')
      .set('Cookie', [
        `sessionId=${user.sessionId}`,
        `refreshToken=${user.refreshToken}`,
      ]);

    const cleared = response.headers['set-cookie'] ?? [];
    expect(cleared).toHaveLength(2);

    for (const cookie of cleared) {
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/Secure/);
      expect(cookie).toMatch(/SameSite=None/);

      // A Max-Age on a cleared cookie would re-date it seven days into the future
      // with an empty value instead of deleting it, and it would fail silently.
      expect(cookie).not.toMatch(/Max-Age/i);

      const expires = cookie.match(/Expires=([^;]+)/);
      expect(expires).not.toBeNull();
      expect(new Date(expires[1]).getTime()).toBeLessThan(Date.now());
    }
  });

  // Every test above reads the session row back out of the database. These last two
  // check the consequence instead: that the credentials the client is already
  // holding stop being accepted. That is the promise logout makes, and it survives
  // a change in how sessions are stored.
  //
  // GET /notes is the protected route used here: it sits behind `authenticate` and
  // answers 200 with an empty list for a user who has no notes, so the status alone
  // separates "let in" from "rejected" without creating any fixtures.
  it('leaves the old access token unusable after logout', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    // Proving the token works first is what gives the 401 below its meaning:
    // without this the test would also pass if the token had never been accepted
    // at all — wrong header, wrong route, broken helper.
    const before = await request(app)
      .get('/notes')
      .set('Authorization', `Bearer ${user.accessToken}`);

    expect(before.status).toBe(200);
    expect(before.body.data).toEqual([]);

    const logout = await request(app)
      .post('/auth/logout')
      .set('Cookie', [
        `sessionId=${user.sessionId}`,
        `refreshToken=${user.refreshToken}`,
      ]);

    expect(logout.status).toBe(204);

    const after = await request(app)
      .get('/notes')
      .set('Authorization', `Bearer ${user.accessToken}`);

    expect(after.status).toBe(401);

    // Not 'Access token required': the token was sent and refused, rather than
    // the request arriving without one.
    expect(after.body.message).toBe('Invalid or expired access token');
  });

  // No before-check here, unlike the access token above: a successful refresh
  // rotates the token and deletes the session behind it, so spending the
  // refreshToken first would destroy the very thing under test. The 200 case is
  // already covered by 'auth cookie lifetime' below.
  it('leaves the old refreshToken unusable after logout', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    const logout = await request(app)
      .post('/auth/logout')
      .set('Cookie', [
        `sessionId=${user.sessionId}`,
        `refreshToken=${user.refreshToken}`,
      ]);

    expect(logout.status).toBe(204);

    const response = await request(app)
      .get('/auth/session')
      .set('Cookie', [`refreshToken=${user.refreshToken}`]);

    expect(response.status).toBe(401);

    // Not 'Refresh token not provided': the cookie arrived and no session
    // answered to it.
    expect(response.body.message).toBe('Session not found');
  });
});

// setupCookies is the only place either auth cookie is set, and it is reached from
// two routes. Both are covered here: a cookie set without maxAge would become a
// session cookie and log the user out when the browser closes, after seven days.
describe('auth cookie lifetime', () => {
  setupTestDb();

  // Express renders maxAge, given in milliseconds, as Max-Age in whole seconds.
  const expectedMaxAge = `Max-Age=${REFRESH_TOKEN_LIFETIME / 1000}`;

  it('sets both cookies with Max-Age equal to REFRESH_TOKEN_LIFETIME on login', async () => {
    const app = createApp();
    await request(app)
      .post('/auth/register')
      .send({ email: 'dima@example.com', password: 'secret123' });

    const response = await request(app)
      .post('/auth/login')
      .send({ email: 'dima@example.com', password: 'secret123' });

    expect(response.status).toBe(200);

    const setCookie = response.headers['set-cookie'] ?? [];
    expect(setCookie).toHaveLength(2);

    for (const cookie of setCookie) {
      expect(cookie).toContain(expectedMaxAge);
    }
  });

  it('sets both cookies with Max-Age equal to REFRESH_TOKEN_LIFETIME on session refresh', async () => {
    const app = createApp();
    const user = await loginAndGetCookies(app, 'dima@example.com');

    const response = await request(app)
      .get('/auth/session')
      .set('Cookie', [`refreshToken=${user.refreshToken}`]);

    expect(response.status).toBe(200);

    const setCookie = response.headers['set-cookie'] ?? [];
    expect(setCookie).toHaveLength(2);

    for (const cookie of setCookie) {
      expect(cookie).toContain(expectedMaxAge);
    }
  });
});
