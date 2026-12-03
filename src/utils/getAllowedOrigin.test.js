import { describe, it, expect } from 'vitest';
import { getAllowedOrigin } from './getAllowedOrigin.js';
import { withFrontendUrl } from '../tests/helpers.js';

// Expectations are written out literally rather than computed, so they pin the
// behaviour instead of restating it.
describe('getAllowedOrigin', () => {
  it('returns the origin of FRONTEND_URL', async () => {
    await withFrontendUrl('https://notehub.example.com', () => {
      expect(getAllowedOrigin()).toBe('https://notehub.example.com');
    });
  });

  // An Origin header never has a trailing slash, and cors compares strings, so
  // a slash left in here would lock our own frontend out.
  it('drops a trailing slash', async () => {
    await withFrontendUrl('https://notehub.example.com/', () => {
      expect(getAllowedOrigin()).toBe('https://notehub.example.com');
    });
  });

  it('drops a path left on the URL', async () => {
    await withFrontendUrl('https://notehub.example.com/reset-password', () => {
      expect(getAllowedOrigin()).toBe('https://notehub.example.com');
    });
  });

  it('lowercases the host and drops a default port', async () => {
    await withFrontendUrl('https://NoteHub.Example.COM:443', () => {
      expect(getAllowedOrigin()).toBe('https://notehub.example.com');
    });
  });

  // Normalising must not go so far that two different origins become one.
  it('keeps a non-default port and the scheme', async () => {
    await withFrontendUrl('http://localhost:3000', () => {
      expect(getAllowedOrigin()).toBe('http://localhost:3000');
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

  // new URL() parses this without complaint, but its origin is the string
  // 'null', which would go out as Access-Control-Allow-Origin: null.
  it('throws for a URL with an opaque origin', async () => {
    await withFrontendUrl('file:///srv/notehub', () => {
      expect(() => getAllowedOrigin()).toThrow(
        /FRONTEND_URL must be an absolute URL/,
      );
    });
  });

  it('throws when FRONTEND_URL is empty', async () => {
    await withFrontendUrl('', () => {
      expect(() => getAllowedOrigin()).toThrow(
        /Missing: process.env\['FRONTEND_URL'\]/,
      );
    });
  });
});
