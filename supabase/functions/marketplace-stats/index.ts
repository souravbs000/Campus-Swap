import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { requireVerifiedCampusUser } from '../_shared/supabase.ts';

type ListingType = 'sell' | 'swap' | 'donate' | 'request';

interface ListingSummaryRow {
  type: ListingType;
  category: string;
  status: string;
  bundle: boolean;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCors(req);
  if (preflight) {
    return preflight;
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405);
  }

  try {
    const auth = await requireVerifiedCampusUser(req);
    if ('error' in auth) {
      return jsonResponse({ error: auth.error }, auth.status);
    }

    const { data, error } = await auth.client
      .from('listings')
      .select('type, category, status, bundle');

    if (error) {
      return jsonResponse({ error: error.message }, 500);
    }

    const rows = (data ?? []) as ListingSummaryRow[];
    const byType: Record<ListingType, number> = {
      sell: 0,
      swap: 0,
      donate: 0,
      request: 0
    };
    const byCategory: Record<string, number> = {};
    let activeListings = 0;
    let bundlesCount = 0;

    for (const row of rows) {
      if (row.status === 'active') {
        activeListings += 1;
        byType[row.type] = (byType[row.type] ?? 0) + 1;
        byCategory[row.category] = (byCategory[row.category] ?? 0) + 1;
        if (row.bundle) {
          bundlesCount += 1;
        }
      }
    }

    return jsonResponse({
      totalListings: rows.length,
      activeListings,
      bundlesCount,
      byType,
      byCategory,
      requestedBy: auth.user.email
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    return jsonResponse({ error: message }, 500);
  }
});
