import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2';

const ALLOWED_EMAIL_DOMAINS = ['@bmsce.ac.in', '@gmail.com'] as const;

export interface AuthenticatedContext {
  client: SupabaseClient;
  user: User;
}

/**
 * Create a Supabase client scoped to the incoming request's Authorization header
 * so all queries obey PostgreSQL Row Level Security (RLS).
 */
export function createUserClient(req: Request): SupabaseClient {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_ANON_KEY environment variables.');
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  return createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: authHeader ? { Authorization: authHeader } : {}
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
}

/**
 * Validate that the caller has a valid JWT, a confirmed email, and an allowed
 * Campus Swap email domain.
 */
export async function requireVerifiedCampusUser(
  req: Request
): Promise<AuthenticatedContext | { error: string; status: number }> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return { error: 'Missing bearer token.', status: 401 };
  }

  const client = createUserClient(req);
  const { data, error } = await client.auth.getUser();

  if (error || !data.user) {
    return { error: 'Invalid or expired session.', status: 401 };
  }

  const email = (data.user.email ?? '').toLowerCase();
  const isAllowedDomain = ALLOWED_EMAIL_DOMAINS.some((domain) => email.endsWith(domain));

  if (!data.user.email_confirmed_at || !isAllowedDomain) {
    return { error: 'Verified campus account required.', status: 403 };
  }

  return { client, user: data.user };
}
