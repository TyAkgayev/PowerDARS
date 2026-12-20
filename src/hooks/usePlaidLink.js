import { useCallback } from 'react';
import { authedFetch } from '../utils/api';

const FUNCTION_URLS = {
  createLinkToken:    'https://createlinktoken-v5nh5hrtnq-uc.a.run.app',
  exchangePublicToken:'https://exchangepublictoken-v5nh5hrtnq-uc.a.run.app',
  syncBalances:       'https://syncbalances-v5nh5hrtnq-uc.a.run.app',
};

const OAUTH_ACCOUNT_KEY = 'plaid_oauth_account_id';
const OAUTH_UPDATE_MODE_KEY = 'plaid_oauth_update_mode';

function loadPlaidScript() {
  return new Promise((resolve, reject) => {
    if (window.Plaid) { resolve(); return; }
    const script = document.createElement('script');
    script.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

function getRedirectUri() {
  const uri = window.location.origin + (window.location.pathname.replace(/\/$/, '') || '/');
  return uri.startsWith('https://') ? uri : null;
}

async function initPlaidLink({ accountId, onSuccess, onExit, receivedRedirectUri, updateMode = false }) {
  const redirectUri = getRedirectUri();
  const res = await authedFetch(FUNCTION_URLS.createLinkToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(redirectUri ? { redirect_uri: redirectUri } : {}),
      ...(updateMode ? { accountId, updateMode: true } : {}),
    }),
  });
  const tokenData = await res.json();
  if (!res.ok) {
    const detail = tokenData.plaid_error_code
      ? `${tokenData.plaid_error_code}: ${tokenData.plaid_error_message}`
      : (tokenData.error || 'Failed to get link token');
    throw new Error(detail);
  }
  const { link_token } = tokenData;

  await loadPlaidScript();

  const handler = window.Plaid.create({
    token: link_token,
    ...(receivedRedirectUri ? { receivedRedirectUri } : {}),
    onSuccess: async (public_token, metadata) => {
      sessionStorage.removeItem(OAUTH_ACCOUNT_KEY);
      sessionStorage.removeItem(OAUTH_UPDATE_MODE_KEY);
      try {
        if (updateMode) {
          await onSuccess?.(metadata);
          return;
        }
        // A new Link session may expose several accounts. Map automatically
        // only when there is one unambiguous Plaid account.
        const plaidAccountId = metadata?.accounts?.length === 1 ? metadata.accounts[0].id : null;
        const ex = await authedFetch(FUNCTION_URLS.exchangePublicToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ public_token, accountId, plaidAccountId }),
        });
        if (!ex.ok) throw new Error('Token exchange failed');
        await onSuccess?.(metadata);
      } catch (error) {
        console.error('Plaid handoff completion failed:', error);
        onExit?.(error);
        throw error;
      }
    },
    onExit: (err, metadata) => {
      if (err) {
        console.error('Plaid onExit error:', JSON.stringify(err));
        console.error('Plaid onExit metadata:', JSON.stringify(metadata));
        alert(err.error_code
          ? `Plaid error: ${err.error_code} — ${err.error_message}`
          : (err.message || 'Bank sign-in could not be completed.'));
      }
      onExit?.(err, metadata);
    },
  });

  handler.open();
}

export function usePlaidLink() {
  // True when Plaid has redirected back after OAuth bank login
  const isOAuthReturn = typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).has('oauth_state_id');

  const openLink = useCallback(async (accountId, onSuccess, { updateMode = false } = {}) => {
    try {
      sessionStorage.setItem(OAUTH_ACCOUNT_KEY, accountId);
      sessionStorage.setItem(OAUTH_UPDATE_MODE_KEY, updateMode ? 'true' : 'false');
      await initPlaidLink({ accountId, onSuccess, receivedRedirectUri: null, updateMode });
    } catch (err) {
      console.error('usePlaidLink error:', err);
      alert('Could not open bank linking. Check the console for details.');
    }
  }, []);

  // Call this on app load when isOAuthReturn is true
  const completeOAuthReturn = useCallback(async (onSuccess, onExit) => {
    try {
      const accountId = sessionStorage.getItem(OAUTH_ACCOUNT_KEY);
      if (!accountId) throw new Error('Missing accountId for OAuth return');
      const updateMode = sessionStorage.getItem(OAUTH_UPDATE_MODE_KEY) === 'true';
      const receivedRedirectUri = window.location.href;
      await initPlaidLink({ accountId, onSuccess, onExit, receivedRedirectUri, updateMode });
    } catch (err) {
      console.error('OAuth return error:', err);
      alert('Bank linking could not complete. Please try again.');
      onExit?.(err);
    }
  }, []);

  const syncBalances = useCallback(async (request = {}) => {
    const res = await authedFetch(FUNCTION_URLS.syncBalances, {
      method: 'POST',
      ...(Object.keys(request).length ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) } : {}),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(payload.error || payload.detail || `Balance refresh failed (${res.status}).`);
      error.code = payload.plaid_error_code || payload.error_code || null;
      error.accountId = payload.accountId || null;
      throw error;
    }
    return payload;
  }, []);

  return { openLink, completeOAuthReturn, isOAuthReturn, syncBalances };
}
