grant delete on public.donation_claims to authenticated;

create policy "claimants leave unpicked donation queues"
  on public.donation_claims for delete to authenticated
  using (
    public.is_verified_campus_user()
    and claimant_id = (select auth.uid())
    and not picked
    and exists (
      select 1 from public.listings l
      where l.id = listing_id
        and l.type = 'donate'
        and l.status <> 'done'
    )
  );
