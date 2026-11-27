import { isHttpError } from 'http-errors';

export const errorHandler = (err, req, res, next) => {
  // One source of truth: the status that goes into the response is the same
  // value that decides whether the error is worth logging.
  const isKnown = isHttpError(err);
  const status = isKnown ? err.statusCode : 500;

  // A 4xx is a normal answer to a bad request, not a failure — the client
  // already has it in the response body, and pino logs the request anyway.
  // A 5xx is our own breakage, so it is logged with its full stack in every
  // environment, production included: otherwise a real 500 on the server
  // leaves no trace at all.
  if (status >= 500) {
    console.error(err);
  }

  res.status(status).json({
    status,
    message: isKnown ? err.message : 'Something went wrong',
  });
};
