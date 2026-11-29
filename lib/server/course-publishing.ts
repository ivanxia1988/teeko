import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { PublishedCourse } from '../classroom-contract';
import {
  courseAssetByteLimit, courseAssetPattern, courseIdPattern, courseManifestByteLimit, courseVersionPattern, isReservedTopicId,
  normalizeTopicCourse, validateCourseAssetBytes, validateCoursePackageContent, type CourseAsset,
} from './course-package';
import { bundledTopicContent } from './topic-content';

export type CoursePackageUpload = { course: unknown; authorNotes: string; assets: Record<string, string> };
export type CourseImportSummary = {
  importId: string;
  courseId: string;
  version: string;
  title: string;
  state: 'draft' | 'published';
  isCurrent: boolean;
  createdAt: string;
  publishedAt?: string;
  authorNotes: string;
  manifest: PublishedCourse;
};

export class CoursePublishingError extends Error {
  constructor(readonly code: string, readonly status: number, message: string, readonly issues?: string[]) {
    super(message);
  }
}

const maxAssets = 20;
const maxAssetBytes = 10 * 1024 * 1024;
const maxNotesBytes = 128 * 1024;
const maxRasterDimension = 4096;
const maxRasterPixels = 12_000_000;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const object = (input: unknown): input is Record<string, unknown> => !!input && typeof input === 'object' && !Array.isArray(input);
const invalid = (issues: string[]) => new CoursePublishingError('INVALID_PACKAGE', 422, '教材包校验未通过。', issues);
const absent = () => new CoursePublishingError('NOT_FOUND', 404, '找不到该教材版本。');
const conflict = () => new CoursePublishingError('COURSE_VERSION_CONFLICT', 409, '请使用高于所有已发布版本的新版本号。');
const sha256 = (input: string | Uint8Array) => createHash('sha256').update(input).digest('hex');
const isAssetName = (name: string) => name.length <= 120 && courseAssetPattern.test(name);

function decodeAsset(name: string, value: string): Buffer | null {
  if (name.endsWith('.svg')) return Buffer.byteLength(value) <= courseAssetByteLimit ? Buffer.from(value) : null;
  if (value.length > Math.ceil(courseAssetByteLimit / 3) * 4 || value.length % 4 !== 0 || !/^[\w+/]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  return bytes.toString('base64') === value ? bytes : null;
}

async function isDecodableRaster(bytes: Buffer): Promise<boolean> {
  // Next's locked Node image dependency is installed in the production image.
  // Load it only for uploaded rasters. Bundled files and passive SVG use the shared validator.
  const { default: sharp } = await import('sharp');
  try {
    const image = sharp(bytes, { failOn: 'warning', limitInputPixels: maxRasterPixels });
    const { width, height, pages } = await image.metadata();
    if (!width || !height || width > maxRasterDimension || height > maxRasterDimension || (pages ?? 1) > 1) return false;
    await image.stats(); // Forces a full pixel decode; metadata alone accepts truncated image data.
    return true;
  } catch { return false; }
}

export async function validateUploadedCoursePackage(input: unknown) {
  if (!object(input) || Object.keys(input).length !== 3 || !object(input.course) || !object(input.assets) || typeof input.authorNotes !== 'string') {
    throw invalid(['package: provide course, authorNotes and assets']);
  }
  if (!input.authorNotes.trim() || Buffer.byteLength(input.authorNotes) > maxNotesBytes) {
    throw invalid(['AUTHOR-NOTES.md: include non-blank source and asset provenance up to 128 KiB']);
  }
  let manifestBytes: number;
  try { manifestBytes = Buffer.byteLength(JSON.stringify(input.course)); }
  catch { throw invalid(['course.json: provide JSON']); }
  if (manifestBytes > courseManifestByteLimit) throw invalid(['course.json: limit is 512 KiB']);

  const entries = Object.entries(input.assets);
  if (!entries.length || entries.length > maxAssets) throw invalid(['assets: provide between 1 and 20 page images']);
  const assets = new Map<string, CourseAsset>();
  let totalBytes = 0;
  for (const [name, content] of entries) {
    if (!isAssetName(name) || typeof content !== 'string') throw invalid(['assets: use supported lowercase basenames and text or Base64 contents']);
    const bytes = decodeAsset(name, content);
    if (!bytes) continue;
    totalBytes += bytes.length;
    if (totalBytes > maxAssetBytes) throw invalid(['assets: combined size must be at most 10 MiB']);
    const asset = validateCourseAssetBytes(name, bytes);
    if (asset && (name.endsWith('.svg') || await isDecodableRaster(bytes))) assets.set(name, asset);
  }
  const checked = await validateCoursePackageContent(input.course, { hasAuthorNotes: true, asset: name => assets.has(name) ? 'valid' : Object.hasOwn(input.assets as object, name) ? 'invalid' : 'missing' });
  if (!checked.course) throw invalid(checked.errors);
  if (isReservedTopicId(checked.course.id)) throw invalid(['id: reserved for an existing application page or built-in course']);
  const used = new Set(checked.course.pages.map(page => page.image.split('/').at(-1)));
  if (entries.some(([name]) => !used.has(name))) throw invalid(['assets: include only images referenced by pages']);
  return { course: normalizeTopicCourse(checked.course), authorNotes: input.authorNotes, assets };
}

type ImportRow = {
  id: string; course_id: string; version: string; manifest: PublishedCourse; author_notes: string;
  created_at: Date; published_at: Date | null; is_current: boolean;
};
type AssetRow = { bytes: Buffer; content_type: string };
const summaryFields = 'i.id,i.course_id,i.version,i.manifest,i.author_notes,i.created_at,i.published_at,coalesce(r.import_id=i.id,false) AS is_current';
const summaryFrom = 'teeko_course_imports i LEFT JOIN teeko_topic_releases r ON r.course_id=i.course_id';

function summary(row: ImportRow): CourseImportSummary {
  return {
    importId: row.id, courseId: row.course_id, version: row.version, title: row.manifest.title,
    state: row.published_at ? 'published' : 'draft', isCurrent: row.is_current,
    createdAt: row.created_at.toISOString(), ...(row.published_at ? { publishedAt: row.published_at.toISOString() } : {}),
    authorNotes: row.author_notes, manifest: row.manifest,
  };
}

function assetFrom(row: AssetRow | undefined): CourseAsset | null {
  return row ? { bytes: Uint8Array.from(row.bytes), contentType: row.content_type } : null;
}

export class CoursePublishingService {
  constructor(private readonly pool: Pool) {}

  private async transaction<T>(operation: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const result = await operation(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { db.release(); }
  }

  async stage(input: unknown, actor: string): Promise<CourseImportSummary> {
    const { course, authorNotes, assets } = await validateUploadedCoursePackage(input);
    const checksums = [...assets.keys()].sort().map(name => [name, sha256(assets.get(name)!.bytes)]);
    const checksum = sha256(JSON.stringify([course, authorNotes, checksums]));
    return this.transaction(async db => {
      const inserted = await db.query<{ id: string }>(`INSERT INTO teeko_course_imports(id,course_id,version,manifest,author_notes,package_checksum,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (course_id,version,package_checksum) DO NOTHING RETURNING id`,
      [randomUUID(), course.id, course.version, JSON.stringify(course), authorNotes, checksum, actor]);
      const newId = inserted.rows[0]?.id;
      if (newId) {
        for (const [name, asset] of assets) await db.query('INSERT INTO teeko_course_import_assets(import_id,name,content_type,bytes) VALUES($1,$2,$3,$4)', [newId, name, asset.contentType, Buffer.from(asset.bytes)]);
      }
      const result = await db.query<ImportRow>(`SELECT ${summaryFields} FROM ${summaryFrom} WHERE i.course_id=$1 AND i.version=$2 AND i.package_checksum=$3`, [course.id, course.version, checksum]);
      return summary(result.rows[0]);
    });
  }

  async list(): Promise<CourseImportSummary[]> {
    const result = await this.pool.query<ImportRow>(`SELECT ${summaryFields} FROM ${summaryFrom} ORDER BY i.created_at DESC,i.id DESC LIMIT 100`);
    return result.rows.map(summary);
  }

  private async release(importId: string, actor: string, action: 'publish' | 'activate'): Promise<CourseImportSummary> {
    if (!uuid.test(importId)) throw absent();
    const bundles = action === 'publish' ? (await bundledTopicContent()).courses : [];
    return this.transaction(async db => {
      const found = await db.query<{ course_id: string }>('SELECT course_id FROM teeko_course_imports WHERE id=$1', [importId]);
      const courseId = found.rows[0]?.course_id;
      if (!courseId) throw absent();
      await db.query("SELECT pg_advisory_xact_lock(hashtext('teeko-topic-publish'), hashtext($1))", [courseId]);
      const readImport = async () => (await db.query<ImportRow>(`SELECT ${summaryFields} FROM ${summaryFrom} WHERE i.id=$1`, [importId])).rows[0];
      const row = await readImport();
      if (action === 'publish') {
        if (row.published_at) return summary(row);
        const version = BigInt(row.version);
        const prior = await db.query<{ version: string }>(`SELECT version FROM teeko_courses WHERE id=$1 AND version ~ '^[1-9][0-9]*$' ORDER BY length(version) DESC,version COLLATE "C" DESC LIMIT 1`, [courseId]);
        if ((prior.rows[0] && BigInt(prior.rows[0].version) >= version) || bundles.some(course => course.id === courseId && BigInt(course.version) >= version)) throw conflict();
        const manifest = JSON.stringify(row.manifest);
        const inserted = await db.query('INSERT INTO teeko_courses(id,version,manifest,checksum) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [courseId, row.version, manifest, sha256(manifest)]);
        if (!inserted.rowCount) throw conflict();
        await db.query('UPDATE teeko_course_imports SET published_at=clock_timestamp() WHERE id=$1', [importId]);
      } else {
        if (!row.published_at) throw new CoursePublishingError('COURSE_NOT_PUBLISHED', 409, '请选择已发布的教材版本。');
        if (row.is_current) return summary(row);
      }
      await db.query('INSERT INTO teeko_topic_releases(course_id,import_id) VALUES($1,$2) ON CONFLICT (course_id) DO UPDATE SET import_id=EXCLUDED.import_id', [courseId, importId]);
      await db.query('INSERT INTO teeko_course_release_history(import_id,action,actor) VALUES($1,$2,$3)', [importId, action, actor]);
      return summary(await readImport());
    });
  }

  publish(importId: string, actor: string) { return this.release(importId, actor, 'publish'); }
  activate(importId: string, actor: string) { return this.release(importId, actor, 'activate'); }

  async listPublished(): Promise<PublishedCourse[]> {
    const result = await this.pool.query<{ manifest: PublishedCourse }>(`SELECT c.manifest FROM teeko_topic_releases r
      JOIN teeko_course_imports i ON i.id=r.import_id JOIN teeko_courses c ON c.id=r.course_id AND c.version=i.version
      ORDER BY r.course_id`);
    return result.rows.map(row => row.manifest);
  }

  async getPublishedVersion(id: string, db: Pick<PoolClient, 'query'> = this.pool): Promise<string | null> {
    const result = await db.query<{ version: string }>('SELECT i.version FROM teeko_topic_releases r JOIN teeko_course_imports i ON i.id=r.import_id WHERE r.course_id=$1', [id]);
    return result.rows[0]?.version ?? null;
  }

  async getDraftAsset(importId: string, name: string): Promise<CourseAsset | null> {
    if (!uuid.test(importId) || !isAssetName(name)) return null;
    const result = await this.pool.query<AssetRow>('SELECT bytes,content_type FROM teeko_course_import_assets WHERE import_id=$1 AND name=$2', [importId, name]);
    return assetFrom(result.rows[0]);
  }

  async getPublishedAsset(id: string, version: string, name: string): Promise<CourseAsset | null> {
    if (id.length > 80 || !courseIdPattern.test(id) || version.length > 30 || !courseVersionPattern.test(version) || !isAssetName(name)) return null;
    const result = await this.pool.query<AssetRow>(`SELECT a.bytes,a.content_type FROM teeko_course_imports i JOIN teeko_course_import_assets a ON a.import_id=i.id
      WHERE i.course_id=$1 AND i.version=$2 AND i.published_at IS NOT NULL AND a.name=$3`, [id, version, name]);
    return assetFrom(result.rows[0]);
  }
}
