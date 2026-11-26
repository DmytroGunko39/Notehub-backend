import mongoose from 'mongoose';
import createHttpError from 'http-errors';
import {
  registerUser,
  loginUser,
  logoutUser,
  refreshSession,
  requestPasswordReset,
  resetPassword,
} from '../services/auth.js';
import { REFRESH_TOKEN_LIFETIME } from '../constants/index.js';

// Single source of truth for the security attributes of both auth cookies, so the
// ones used to set them and the ones used to clear them cannot drift apart.
// maxAge is deliberately absent: a cleared cookie must not carry one, or it would
// be re-dated into the future instead of deleted.
const AUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none',
};

// The only place either auth cookie is set — used by both login and session refresh.
// maxAge has to be here, or the cookies become session cookies and the user is
// logged out when the browser closes instead of after seven days.
const setupCookies = (res, session) => {
  const options = { ...AUTH_COOKIE_OPTIONS, maxAge: REFRESH_TOKEN_LIFETIME };

  res.cookie('refreshToken', session.refreshToken, options);
  res.cookie('sessionId', session._id.toString(), options);
};

const clearAuthCookies = (res) => {
  res.clearCookie('refreshToken', AUTH_COOKIE_OPTIONS);
  res.clearCookie('sessionId', AUTH_COOKIE_OPTIONS);
};

export const registerController = async (req, res) => {
  const { email, password } = req.body;
  const user = await registerUser({ email, password });

  res.status(201).json({
    status: 201,
    message: 'User registered successfully',
    data: user,
  });
};

export const loginController = async (req, res) => {
  const { email, password } = req.body;
  const { user, session } = await loginUser({ email, password });

  setupCookies(res, session);

  res.status(200).json({
    status: 200,
    message: 'Login successful',
    data: {
      accessToken: session.accessToken,
      user,
    },
  });
};

export const logoutController = async (req, res) => {
  const { sessionId, refreshToken } = req.cookies;

  // Both values are attacker-controlled, and cookie-parser turns a `j:`-prefixed
  // cookie into a plain object, so each one has to be proven to be a string before
  // it reaches the query: a refreshToken of { $ne: null } would otherwise match the
  // session of whoever owns sessionId. isValidObjectId only keeps a malformed id
  // from reaching the database and causing a CastError — it never changes the response.
  const canDeleteSession =
    typeof sessionId === 'string' &&
    typeof refreshToken === 'string' &&
    mongoose.isValidObjectId(sessionId);

  if (canDeleteSession) {
    await logoutUser(sessionId, refreshToken);
  }

  clearAuthCookies(res);

  res.status(204).send();
};

export const refreshSessionController = async (req, res) => {
  const { refreshToken } = req.cookies;
  if (!refreshToken) {
    throw createHttpError(401, 'Refresh token not provided');
  }

  const { user, session } = await refreshSession(refreshToken);

  setupCookies(res, session);

  res.status(200).json({
    status: 200,
    message: 'Session refreshed successfully',
    data: {
      accessToken: session.accessToken,
      user,
    },
  });
};

export const forgotPasswordController = async (req, res) => {
  const { email } = req.body;
  await requestPasswordReset(email);

  res.status(200).json({
    status: 200,
    message: 'If the email exists, a password reset link has been sent',
    data: {},
  });
};

export const resetPasswordController = async (req, res) => {
  const { token, password } = req.body;
  await resetPassword(token, password);

  res.status(200).json({
    status: 200,
    message: 'Password reset successful',
    data: {},
  });
};
