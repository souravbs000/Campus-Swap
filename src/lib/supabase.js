import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

const fetchWithSignupTimeout = async (input, init = {}) => {
  const requestUrl = input instanceof Request ? input.url : String(input);
  const requestPath = new URL(requestUrl, window.location.origin).pathname;
  if (!requestPath.endsWith('/auth/v1/signup')) return fetch(input, init);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20_000);
  const requestSignal = init.signal || (input instanceof Request ? input.signal : null);
  const abortWithRequest = () => controller.abort(requestSignal.reason);
  if (requestSignal?.aborted) {
    abortWithRequest();
  } else {
    requestSignal?.addEventListener('abort', abortWithRequest, { once: true });
  }

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted && !requestSignal?.aborted) {
      throw new Error('Sign-up request timed out. Check your connection and try again.');
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    requestSignal?.removeEventListener('abort', abortWithRequest);
  }
};

export const supabaseConfigError =
  !supabaseUrl || !supabaseAnonKey
    ? 'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
    : '';

export const supabase = supabaseConfigError
  ? null
  : createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true
      },
      global: { fetch: fetchWithSignupTimeout }
    });
