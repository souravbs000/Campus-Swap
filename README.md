# Campus Swap (React Version)

A full-featured student marketplace application converted from vanilla JavaScript to modern **React 18** and **Vite**.

## 🚀 Getting Started

### 1. Prerequisites
- **Node.js** v20+ (tested on Node v20.10.0)
- **npm** or **pnpm**

### 2. Installation & Run
```bash
# Navigate to the project directory
cd campus-swap-react

# Install dependencies (already installed if using this folder)
npm install

# Start the Vite development server
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview
```

### Supabase setup

1. Create a Supabase project and enable email/password sign-up with email confirmation.
2. Apply all migrations in [`supabase/migrations/`](./supabase/migrations/) in timestamp order in the Supabase SQL Editor. The latest migrations remove the bundled admin seed, allow confirmed `@bmsce.ac.in` and `@gmail.com` accounts, repair missing profile rows, add per-user saved data and private groups, and enforce database-side content, upload, and rate limits.
3. Configure the Supabase project URL and anon/public key in a root `.env.local` file:

```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
```

Copy `.env.example` as a starting point. Only the Supabase URL and anon key belong
in these frontend variables; never use a service-role key. Configure Supabase
Auth's Site URL and allowed redirect URLs for the local and production app URLs.
The database trigger allows new registrations with `@bmsce.ac.in` or
`@gmail.com` addresses; email confirmation must remain enabled.

No admin email is seeded by default, and no admin addresses are bundled into
the client. Existing browser-local marketplace data is not imported; the
Supabase database starts empty. To add an admin, run in the SQL Editor:

```sql
insert into private.admin_email_seeds (email)
values (lower('new-admin@bmsce.ac.in'))
on conflict (email) do nothing;

update public.profiles
set role = 'admin'
where lower(email) = lower('new-admin@bmsce.ac.in');
```

The seed also promotes that address automatically if it registers later. To
remove an admin, first downgrade its profile and then remove its seed row:

```sql
update public.profiles
set role = 'user'
where lower(email) = lower('admin-address');

delete from private.admin_email_seeds
where email = lower('admin-address');
```

The latest migration removes the previously bundled admin seed and downgrades
that account. Add an administrator only after verifying the intended campus
address. Removing a seed changes only the admin role; the campus domain remains
available to regular users.

Saved listings, saved searches, notifications, and private groups are stored in
Supabase with per-user or per-group RLS. Older browser-local saved items,
searches, and alerts are cleared and are not imported. Private groups are
invite-only; owners can invite verified campus members, and members can post
text, leave, or delete their own posts. Group owners can delete their group.
Database triggers enforce limits of 5 new listings, 60 chat messages and group
posts combined, and 5 reports per verified user per hour, as well as prohibited
listing content and resized JPEG photo constraints.

### Edge Functions (TypeScript backend)

TypeScript server-side endpoints live in `supabase/functions/` (Deno runtime):

- [`supabase/functions/health/index.ts`](./supabase/functions/health/index.ts): Public health check endpoint.
- [`supabase/functions/marketplace-stats/index.ts`](./supabase/functions/marketplace-stats/index.ts): Authenticated endpoint that validates the caller's campus account and returns active listing counts by type and category using RLS.
- [`supabase/functions/price-suggestion/index.ts`](./supabase/functions/price-suggestion/index.ts): Builds a price range from comparable active sale listings visible to the verified user; no AI provider or API key is used for pricing.
- [`supabase/functions/safety-check/index.ts`](./supabase/functions/safety-check/index.ts): Sends listing text to Gemini for an advisory safety review.
- [`src/lib/edgeFunctions.js`](./src/lib/edgeFunctions.js): Frontend helper (`fetchEdgeHealth`, `fetchMarketplaceStats`, `invokeEdgeFunction`) using `supabase.functions.invoke(...)`.

To serve locally or deploy with the Supabase CLI:

```bash
# Create the ignored .env.functions.local file with GEMINI_API_KEY=your-key, then serve
npx supabase functions serve --env-file .env.functions.local

# Deploy functions to your Supabase project
npx supabase functions deploy health --project-ref <your-project-ref>
npx supabase functions deploy marketplace-stats --project-ref <your-project-ref>
npx supabase functions deploy price-suggestion --project-ref <your-project-ref>
npx supabase functions deploy safety-check --project-ref <your-project-ref>
```

Apply `supabase/migrations/20261209190000_listing_assistance_rate_limits.sql`
in the Supabase SQL Editor before deploying the new functions. Create a Gemini
API key in [Google AI Studio](https://aistudio.google.com/api-keys), then add it
to your Supabase project's **Edge Functions → Secrets** as `GEMINI_API_KEY`.
Never put this key in a `VITE_` variable or client-side code.
The database limits each verified user to 20 price suggestions and 8 safety
checks per hour; Google AI Studio also applies project-level free-tier limits.

Price estimates use the median and 25th–75th percentile range of up to 500
recent active sale listings in the same category, preferring the same condition
when at least three listings match. They exclude the current user's own
listings, require at least three comparisons, and are based on asking prices,
not confirmed sale prices.

The safety check analyzes only the title, category, description, and swap
request. It does not send photos, account details, or chat messages. The check
is advisory, may be wrong, and does not replace existing posting rules or
human review. Google AI Studio's free tier has usage limits and may use
submitted content to improve Google products; do not include private
information in listing text.

### Authorization verification checklist

With Vite running, submit a disposable report through the app first. Then sign
in as a verified normal user and run these checks in the browser's developer
console. Use an expendable listing owned by a different test account for the
delete checks:

```js
const { supabase } = await import('/src/lib/supabase.js');
const reportRead = await supabase.from('reports').select('id');
// reportRead.data is [] and reportRead.error is null.

const { data: authData } = await supabase.auth.getUser();
const roleChange = await supabase
  .from('profiles')
  .update({ role: 'admin' })
  .eq('id', authData.user.id)
  .select('role');
// roleChange.error is set; authenticated users have no profile UPDATE grant.

const otherListingDelete = await supabase
  .from('listings')
  .delete()
  .eq('id', '<other-user-listing-uuid>')
  .select('id');
// otherListingDelete.data is [].
```

After creating an explicitly approved administrator, sign in with that account
and repeat the final delete against a different expendable listing; `data` must contain the deleted row. RLS, not UI state,
determines these results. Resolve the disposable report in the admin queue after
the test.

Alternatively, the Supabase SQL Editor can test the policies with test account
UUIDs. Start a separate transaction for each identity, impersonate that
verified account by setting its JWT claims, and roll back afterward:

```sql
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<verified-user-uuid>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
```

As a normal verified user:

1. Run `insert into public.reports (reporter_id, target_type, target_id, reason)
   values (auth.uid(), 'chat', gen_random_uuid(), 'RLS test');`, then select from
   `public.reports`; the select must return zero rows, including that report.
2. `update public.profiles set role = 'admin' where id = auth.uid();` must fail
   with a permission error.
3. Delete a listing owned by the other test user; the statement must return zero
   rows.

Repeat check 3 with the approved admin UUID; deleting the other user's test
listing must return one row. Roll back each test transaction so the sample data
is not retained. The SQL policies remain the enforcement layer even if a user
modifies the React UI or calls the Supabase API directly.

---

## 📁 Project Structure

```
campus-swap-react/
├── index.html
├── package.json
├── vite.config.js
├── README.md
├── src/
│   ├── main.jsx                     # Application entry point
│   ├── App.jsx                      # Main app shell & modal wiring
│   ├── constants/
│   │   └── index.js                 # Categories, rules, domains, hints, options
│   ├── utils/
│   │   └── helpers.js               # Canvas image compression, matching & filter logic
│   ├── context/
│   │   └── AppContext.jsx           # Supabase auth, profile, and marketplace data
│   ├── hooks/
│   │   └── useIsAdmin.js            # Verified profile role lookup
│   ├── lib/
│   │   └── supabase.js              # Public Supabase client configuration
│   ├── styles/
│   │   └── app.css                  # Unified dark theme styles, animations, dialogs & drawer
│   ├── components/
│       ├── Navbar.jsx               # Header, badges, session state, role-gated navigation
│       ├── Hero.jsx                 # Dynamic mode tabs (Buy, Sell, Swap, Donate, Request) & search
│       ├── BrowseSection.jsx        # Category chips, filters, search, wishlist & cards grid
│       ├── ListingCard.jsx          # Individual listing card with contextual action controls
│       ├── HowItWorks.jsx           # Educational 3-step sequence
│       ├── StaySafe.jsx             # Safety guidelines & campus meeting spots
│       ├── Footer.jsx               # Site footer
│       ├── Toast.jsx                # Non-blocking notification toasts
│       ├── ChatDrawer.jsx           # Supabase message drawer with negotiations & multi-select
│       └── modals/
│           ├── AuthModal.jsx        # Supabase login, signup, email verification, and password reset
│           ├── PostListingModal.jsx # Create & Edit listing with client-side canvas photo compression
│           ├── ListingDetailModal.jsx # Full gallery, facts, donation queue, and seller profile
│           ├── UserProfileModal.jsx # Student reviews, ratings, and active listings
│           ├── RateModal.jsx        # Post-exchange 5-star rating & review submission
│           ├── DoneModal.jsx        # Deal completion & partner attachment
│           ├── HoldModal.jsx        # 24-hour reservation for a specific student
│           ├── ReportModal.jsx      # Safety reporting for listings, users, or chats
│           ├── AdminReportsModal.jsx# Admin review queue for resolving/dismissing reports
│           ├── AlertsModal.jsx      # Notifications & saved search manager
│       ├── GroupsModal.jsx      # Private group invitations, members, and posts
│       ├── OfferModal.jsx       # Counter-offer negotiation in chat
│           └── SwapModal.jsx        # Direct item swap proposal in chat
└── supabase/
    └── migrations/
        ├── 20261101000000_campus_swap_security.sql
        ├── 20261101100000_allow_gmail_signup.sql
        └── 20261104190000_secure_campus_swap_features.sql
```

---

## ✨ Features Included

1. **Authentication & Campus Email Verification**:
   - Supabase Auth email/password signup, email verification, login, and password reset.
   - The database trigger allows `@bmsce.ac.in` and `@gmail.com` signups and creates each profile.
   - Email verification is required before marketplace writes.

2. **Listing Management & Photo Uploads**:
   - Modes: **Sell**, **Swap**, **Donate** (free), and **Request** (wanted).
   - Client-side canvas image downscaling (720px max, 0.72 quality JPEG); listings persist in Supabase.
   - Up to 4 photos per listing with cover badge and individual deletion.
   - Move-out bundle tagging & book course codes.
   - Client and database-side prohibited-content and photo validation.

3. **Slide-out Chat & Deals**:
   - Direct messaging with unread count badges.
   - Suggested campus public meeting spots (`library entrance`, `main canteen`, etc.).
   - Quick reply chips.
   - Deal cards: **Make an offer** with Accept/Decline; **Propose a swap** with Accept/Decline.
   - Message selection: Copy, Reply (quoted preview that jumps to original), and Delete (for me / for everyone).
   - Supabase-backed conversations/messages, participant-scoped state, and sender-protected message edits/deletes.

4. **Saved Data & Private Groups**:
   - Saved listings, saved searches, and notifications are stored per account in Supabase.
   - Private, invite-only groups with member lists and text posts.

5. **Safety & Ratings**:
   - 24-hour holds on listings for interested buyers.
   - Donation queue: owners can select which student claims a free item.
   - Post-exchange 5-star rating and review system.
   - Student achievement badges (*First swap*, *Regular*, *Campus hero*, *Giver*, *Trusted*).
   - User blocking and reporting system with an Admin Report Queue.

6. **Server-enforced authorization**:
   - Supabase Row Level Security protects listings, conversations, messages, ratings, blocks, reports, saved data, notifications, and private groups.
   - Admin role checks read `profiles.role`; report access and listing removal are independently enforced by RLS.
   - Database triggers enforce 5 listing creations, 60 messages, and 5 reports per verified user per hour.
