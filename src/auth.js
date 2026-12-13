// Google sign-in through Chrome's identity API.
// The token stays in the browser; EmailDump has no server.

// Everything EmailDump does needs this one permission: read headers and move
// mail to or from Trash. It can't permanently delete anything.
export const REQUIRED_SCOPES = ['https://www.googleapis.com/auth/gmail.modify'];

// True if every required scope was granted. Chrome only reports granted
// scopes in newer versions; when it doesn't say, assume they're fine and
// let Gmail's answer decide.
export function hasScopes(granted, required = REQUIRED_SCOPES) {
  if (!Array.isArray(granted)) return true;
  return required.every((s) => granted.includes(s));
}

async function requestToken(interactive) {
  const result = await chrome.identity.getAuthToken({ interactive, scopes: REQUIRED_SCOPES });
  // Newer Chrome versions return { token, grantedScopes }, older ones the token string.
  if (typeof result === 'string') return { token: result, grantedScopes: undefined };
  return { token: result?.token, grantedScopes: result?.grantedScopes };
}

export async function getToken({ interactive = true } = {}) {
  let { token, grantedScopes } = await requestToken(interactive);

  // Chrome can hand back a token saved before EmailDump needed more access
  // (for example, read-only from Phase 1). Drop it and ask again, which
  // shows Google's consent screen for the missing permission.
  if (token && !hasScopes(grantedScopes)) {
    await clearToken(token);
    ({ token, grantedScopes } = await requestToken(true));
  }

  if (!token) throw new Error('Google sign-in did not return a token.');
  if (!hasScopes(grantedScopes)) {
    throw new Error('EmailDump needs permission to manage your Gmail. Please approve it on the Google sign-in screen.');
  }
  return token;
}

// Drop a token Google has rejected (expired, revoked or missing a
// permission) so the next getToken() call fetches a fresh one.
export async function clearToken(token) {
  await chrome.identity.removeCachedAuthToken({ token });
}

// Errors that a fresh token can fix.
export function isAuthError(err) {
  return err?.code === 'AUTH_EXPIRED' || err?.code === 'AUTH_SCOPE';
}
