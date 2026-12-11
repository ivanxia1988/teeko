ALTER TABLE teeko_profiles ADD COLUMN avatar_id text
  CHECK (avatar_id IN ('blue-shirt','hairclip','glasses','curls','stripes','buns'));
