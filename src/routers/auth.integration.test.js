import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../server.js';
import UsersCollection from '../db/models/user.js';
import SessionsCollection from '../db/models/session.js';
import { setupTestDb } from '../tests/setupTestDb.js';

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

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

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

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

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
    expect(await SessionsCollection.findById(attacker.sessionId)).not.toBeNull();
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
    }
  });
});
