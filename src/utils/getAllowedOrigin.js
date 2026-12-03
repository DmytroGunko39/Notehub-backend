import { getEnvVar } from './getEnvVar.js';

// Reduces a URL to a bare scheme://host[:port] string, or null if it is not a
// URL with a real origin.
//
// FRONTEND_URL is typed by a human into a hosting dashboard, so it can arrive
// as 'https://app.example.com/' — with a trailing slash, a stray path, or odd
// casing. new URL().origin drops the slash and any path, lowercases the host,
// and strips a default port (:443 for https, :80 for http).
const normalizeOrigin = (value) => {
  try {
    const { origin } = new URL(value);

    // The URL parser yields the string 'null' for an opaque origin such as
    // file:// or a data: URL. That is not an origin a browser can be served
    // from, so it is reported as unparseable.
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
};

// The origin of our frontend, read from FRONTEND_URL.
//
// It throws instead of returning null, because there is no useful way to serve
// a browser without a valid frontend origin: cors would copy the unusable value
// into Access-Control-Allow-Origin, every browser would reject it, and the
// frontend would break everywhere at once. createApp calls this, so that
// failure stops the process at startup with this message in the deploy log,
// rather than booting a healthy looking server whose breakage is visible only
// in somebody's browser console.
export const getAllowedOrigin = () => {
  const configured = getEnvVar('FRONTEND_URL');
  const origin = normalizeOrigin(configured);

  if (origin === null) {
    throw new Error(
      `FRONTEND_URL must be an absolute URL with a scheme and a host, ` +
        `for example https://app.example.com — got: "${configured}"`,
    );
  }

  return origin;
};
