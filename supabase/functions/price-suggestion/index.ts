import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { requireVerifiedCampusUser } from '../_shared/supabase.ts';

const CATEGORIES = new Set([
  'Books',
  'Electronics',
  'Furniture',
  'Clothing',
  'Bikes & transport',
  'Kitchen & dorm',
  'Sports & hobbies',
  'Lease',
  'Other'
]);
const CONDITIONS = new Set(['new', 'good', 'used']);
const MIN_COMPARABLES = 3;

interface ComparableListing {
  price: number;
  condition: string;
}

function quantile(sorted: number[], fraction: number): number {
  const position = (sorted.length - 1) * fraction;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const value =
    sorted[lowerIndex] +
    (sorted[upperIndex] - sorted[lowerIndex]) * (position - lowerIndex);
  return Math.round(value);
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405);
  }

  try {
    const auth = await requireVerifiedCampusUser(req);
    if ('error' in auth) return jsonResponse({ error: auth.error }, auth.status);

    let body: { category?: unknown; condition?: unknown };
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON request.' }, 400);
    }

    if (
      typeof body.category !== 'string' ||
      !CATEGORIES.has(body.category) ||
      typeof body.condition !== 'string' ||
      !CONDITIONS.has(body.condition)
    ) {
      return jsonResponse({ error: 'Choose a valid category and item condition.' }, 400);
    }

    const { data: allowed, error: rateLimitError } = await auth.client.rpc(
      'consume_listing_assistance_rate_limit',
      { p_action: 'price' }
    );
    if (rateLimitError) {
      console.error('price-suggestion rate limit failed:', rateLimitError.message);
      return jsonResponse({ error: 'Could not verify price suggestion limits.' }, 500);
    }
    if (!allowed) {
      return jsonResponse({ error: 'Price suggestions are limited to 20 per hour.' }, 429);
    }

    const { data, error } = await auth.client
      .from('listings')
      .select('price,condition')
      .eq('type', 'sell')
      .eq('category', body.category)
      .eq('status', 'active')
      .neq('owner_id', auth.user.id)
      .gt('price', 0)
      .order('created_at', { ascending: false })
      .limit(500);

    if (error) {
      console.error('price-suggestion query failed:', error.message);
      return jsonResponse({ error: 'Could not load comparable listings.' }, 500);
    }

    const comparableListings = (data ?? [])
      .map((row) => ({
        price: Number(row.price),
        condition: row.condition
      }))
      .filter(
        (row): row is ComparableListing =>
          Number.isFinite(row.price) && row.price > 0 && typeof row.condition === 'string'
      );
    const conditionMatches =
      body.category === 'Lease'
        ? []
        : comparableListings.filter((row) => row.condition === body.condition);
    const useConditionMatches = conditionMatches.length >= MIN_COMPARABLES;
    const sample = useConditionMatches ? conditionMatches : comparableListings;

    if (sample.length < MIN_COMPARABLES) {
      return jsonResponse({ suggestion: null });
    }

    const sortedPrices = sample.map((row) => row.price).sort((a, b) => a - b);
    return jsonResponse({
      suggestion: {
        price: quantile(sortedPrices, 0.5),
        low: quantile(sortedPrices, 0.25),
        high: quantile(sortedPrices, 0.75),
        comparableCount: sortedPrices.length,
        basis: useConditionMatches ? 'same category and condition' : 'same category'
      }
    });
  } catch (error) {
    console.error('price-suggestion unexpected error:', error);
    return jsonResponse({ error: 'Unexpected price suggestion error.' }, 500);
  }
});
