CREATE TABLE IF NOT EXISTS teeko_course_imports (
  id uuid PRIMARY KEY,
  course_id text NOT NULL,
  version text NOT NULL,
  manifest jsonb NOT NULL,
  author_notes text NOT NULL,
  package_checksum text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_at timestamptz,
  UNIQUE (course_id, version, package_checksum),
  UNIQUE (course_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS teeko_one_import_per_published_course_version
  ON teeko_course_imports(course_id, version) WHERE published_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS teeko_course_import_assets (
  import_id uuid NOT NULL REFERENCES teeko_course_imports(id),
  name text NOT NULL,
  content_type text NOT NULL,
  bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 5242880),
  PRIMARY KEY (import_id, name)
);

CREATE TABLE IF NOT EXISTS teeko_topic_releases (
  course_id text PRIMARY KEY,
  import_id uuid NOT NULL,
  FOREIGN KEY (course_id, import_id) REFERENCES teeko_course_imports(course_id, id)
);

CREATE TABLE IF NOT EXISTS teeko_course_release_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  import_id uuid NOT NULL REFERENCES teeko_course_imports(id),
  action text NOT NULL CHECK (action IN ('publish', 'activate')),
  actor text NOT NULL,
  happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
