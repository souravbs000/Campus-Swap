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
    if (error.context instanceof Response) {
      const responseText = await error.context.clone().text();
      let responseBody;
      try {
        responseBody = JSON.parse(responseText);
      } catch {
        throw error;
      }
      if (typeof responseBody?.error === 'string') {
        throw new Error(responseBody.error);
      }
    }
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

export function fetchPriceSuggestion({ category, condition }) {
  return invokeEdgeFunction('price-suggestion', {
    body: { category, condition }
  });
}

export function checkListingSafety({ title, category, description, want }) {
  return invokeEdgeFunction('safety-check', {
    body: { title, category, description, want }
  });
}
