grant select (
  id,
  owner_id,
  type,
  title,
  description,
  category,
  price,
  want,
  condition,
  place,
  course,
  bundle,
  photos,
  status,
  created_at
) on public.listings to anon;

create policy "anyone can browse listings"
  on public.listings for select to public
  using (true);
