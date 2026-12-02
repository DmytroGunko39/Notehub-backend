import express from 'express';
import pino from 'pino-http';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import notesRouter from './routers/notes.js';
import authRouter from './routers/auth.js';
import usersRouter from './routers/users.js';
import { getEnvVar } from './utils/getEnvVar.js';
import { errorHandler } from './middlewares/errorHandler.js';
import { notFoundHandler } from './middlewares/notFoundHandler.js';
import { authRateLimiter } from './middlewares/rateLimit.js';
import { getAllowedOrigin } from './middlewares/csrfOrigin.js';

const PORT = Number(getEnvVar('PORT', '3000'));

export const createApp = () => {
  const app = express();
  app.set('trust proxy', 1);

  app.use(express.json());

  // Normalised, not the raw variable. Given a fixed string, cors copies it
  // straight into Access-Control-Allow-Origin and never looks at the request's
  // Origin, so a FRONTEND_URL saved with a trailing slash would put that slash
  // into the header — and a browser rejects a header that is not character for
  // character its own origin, which breaks the frontend everywhere at once.
  // Resolving it through the same function the CSRF guard uses also keeps the
  // two from being pointed at different origins, and throws here — before the
  // port is bound — if the variable is not a URL at all.
  app.use(
    cors({
      origin: getAllowedOrigin(),
      credentials: true,
    }),
  );
  app.use(cookieParser());

  //Request logging - keeps track of how the system behaves, especially when it runs into problems.
  app.use(
    pino({
      enabled: process.env.NODE_ENV !== 'test',
      transport:
        process.env.NODE_ENV !== 'production'
          ? { target: 'pino-pretty' }
          : undefined,
    }),
  );

  app.use('/auth', authRateLimiter, authRouter);
  app.use('/notes', notesRouter);
  app.use('/users', usersRouter);

  // Root endpoint — confirms the API is reachable
  app.get('/', (req, res) => {
    res.json({
      status: 200,
      message: 'NoteHub API is running',
      data: {
        docs: 'https://github.com/DmytroGunko39/Notehub-backend',
      },
    });
  });

  app.use(notFoundHandler);

  app.use(errorHandler);

  return app;
};

export const startServer = () => {
  const app = createApp();

  app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
};
