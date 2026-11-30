import { describe, it, expect, beforeAll } from 'vitest';
import { setupTestDb } from '../../tests/setupTestDb.js';
import SessionsCollection from './session.js';

describe('sessions indexes', () => {
  setupTestDb();

  let indexes;

  beforeAll(async () => {
    // syncIndexes() resolves only once the indexes exist in the collection,
    // so the assertions below cannot race the index build.
    await SessionsCollection.syncIndexes();
    indexes = await SessionsCollection.collection.indexes();
  });

  it('has a TTL index on refreshTokenValidUntil that expires at that moment', () => {
    const ttlIndex = indexes.find(
      (index) =>
        index.key.refreshTokenValidUntil === 1 &&
        Object.keys(index.key).length === 1,
    );

    expect(ttlIndex).toBeDefined();
    expect(ttlIndex.expireAfterSeconds).toBe(0);
    expect(ttlIndex.unique).toBeUndefined();
  });

  it('does not index accessTokenValidUntil at all', () => {
    const accessIndexes = indexes.filter(
      (index) => index.key.accessTokenValidUntil !== undefined,
    );

    expect(accessIndexes).toEqual([]);
  });
});
