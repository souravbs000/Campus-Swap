import { supabase, supabaseConfigError } from './supabase';

/**
 * Invoke a deployed Supabase Edge Function written in TypeScript.
 * Automatically sends the current user's Supabase session JWT when signed in.
 */
export async function invokeEdgeFunction(functionName, options = {}) {
  if (!supabase) {
    throw new Error(supabaseConfigError || 'Supabase client is not initialized.');
  }

  const { data, error } = await supabase.functions.invoke(functionName, options);
  if (error) {
    throw error;
  }

  return data;
}

export function fetchEdgeHealth() {
  return invokeEdgeFunction('health', { method: 'GET' });
}

export function fetchMarketplaceStats() {
  return invokeEdgeFunction('marketplace-stats', { method: 'GET' });
}
