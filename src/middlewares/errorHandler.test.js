import { describe, it, expect, vi, beforeEach } from 'vitest';
import createHttpError from 'http-errors';
import { errorHandler } from './errorHandler.js';

// A response double that just records what the handler answered.
const createRes = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(payload) {
    this.body = payload;
    return this;
  },
});

describe('errorHandler', () => {
  // restoreMocks: true in vitest.config.js restores every spy after each test,
  // so the handle has to be taken fresh in beforeEach. A spy created once in
  // the describe body would be detached from the second test on, and every
  // assertion after the first would pass without checking anything.
  let errorSpy;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('does not log a 401 — the client already has the answer in the body', () => {
    const res = createRes();

    errorHandler(
      createHttpError(401, 'Access token required'),
      {},
      res,
      vi.fn(),
    );

    expect(errorSpy).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ status: 401, message: 'Access token required' });
  });

  it('does not log a 404, the loudest source of noise in the test output', () => {
    const res = createRes();

    errorHandler(createHttpError(404, 'Route not found'), {}, res, vi.fn());

    expect(errorSpy).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(404);
  });

  it('logs an error that carries no status at all, and answers 500', () => {
    const err = new Error('Mongo connection dropped');
    const res = createRes();

    errorHandler(err, {}, res, vi.fn());

    expect(errorSpy).toHaveBeenCalledTimes(1);
    // The error object itself is passed, so the stack reaches the log.
    expect(errorSpy).toHaveBeenCalledWith(err);
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ status: 500, message: 'Something went wrong' });
  });

  it('logs a 500 that was built with http-errors', () => {
    const err = createHttpError(503, 'Service unavailable');
    const res = createRes();

    errorHandler(err, {}, res, vi.fn());

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith(err);
    expect(res.statusCode).toBe(503);
  });

  it('logs a 5xx in production too, where the old handler stayed silent', () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    try {
      errorHandler(new Error('boom'), {}, createRes(), vi.fn());
    } finally {
      process.env.NODE_ENV = previous;
    }

    expect(errorSpy).toHaveBeenCalledTimes(1);
  });
});
