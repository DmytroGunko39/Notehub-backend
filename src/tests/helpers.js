import request from 'supertest';

export const registerAndLogin = async (app, email, password = 'secret123') => {
  await request(app).post('/auth/register').send({ email, password });

  const response = await request(app)
    .post('/auth/login')
    .send({ email, password });

  return response.body.data.accessToken;
};

// Swaps FRONTEND_URL for the duration of one test and always puts it back, so a
// test that pins the behaviour of a badly configured variable cannot leak that
// value into the next one.
export const withFrontendUrl = async (value, run) => {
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
