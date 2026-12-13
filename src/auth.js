// Google sign-in through Chrome's identity API.
// The token stays in the browser; EmailDump has no server.

export async function getToken({ interactive = true } = {}) {
  const result = await chrome.identity.getAuthToken({ interactive });
  // Newer Chrome versions return { token }, older ones return the token string.
  const token = typeof result === 'string' ? result : result?.token;
  if (!token) throw new Error('Google sign-in did not return a token.');
  return token;
}

// Drop a token Google has rejected (expired or revoked) so the next
// getToken() call fetches a fresh one.
export async function clearToken(token) {
  await chrome.identity.removeCachedAuthToken({ token });
}
