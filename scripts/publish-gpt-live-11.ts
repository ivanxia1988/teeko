import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {DEFAULT_GPT_LIVE_MODEL, LEGACY_GPT_LIVE_MODEL} from '../lib/live-model';
import {teacherModelInputSchema, type FrozenTeacherConfig} from '../lib/teacher-agent';

export async function publishGptLive11(pool: Pool) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query("SELECT pg_advisory_xact_lock(hashtext('teeko-teacher-config'))");
    const active = (await db.query<{config: FrozenTeacherConfig}>(`
      SELECT r.config FROM teeko_teacher_active a
      JOIN teeko_teacher_releases r ON r.id = a.release_id WHERE a.singleton = true
    `)).rows[0]?.config;
    const openai = active?.routes.openai;
    if (!active || !openai || openai.realtime.provider !== 'openai' || openai.realtime.purpose !== 'realtime') {
      throw new Error('No published OpenAI realtime binding.');
    }
    if (openai.realtime.model === DEFAULT_GPT_LIVE_MODEL) {
      await db.query('COMMIT');
      return {changed: false, previousVersion: active.version, activeVersion: active.version};
    }
    if (openai.realtime.model !== LEGACY_GPT_LIVE_MODEL) throw new Error('Unexpected published OpenAI model.');

    const modelId = openai.realtime.id;
    const row = (await db.query<{config: unknown; revision: number; updated_at: Date}>(
      'SELECT config, revision, updated_at FROM teeko_teacher_models WHERE id = $1 FOR UPDATE', [modelId],
    )).rows[0];
    const model = teacherModelInputSchema.parse(row?.config);
    if (model.provider !== 'openai' || model.purpose !== 'realtime' || !model.enabled ||
        ![LEGACY_GPT_LIVE_MODEL, DEFAULT_GPT_LIVE_MODEL].includes(model.model)) {
      throw new Error('The published model binding has an incompatible draft.');
    }

    const now = new Date();
    const modelUpdate = await db.query<{revision: number; updated_at: Date}>(`
      UPDATE teeko_teacher_models SET config = jsonb_set(config, '{model}', to_jsonb($2::text)),
        revision = revision + 1, updated_at = $3 WHERE id = $1 AND config->>'model' = $4
      RETURNING revision, updated_at
    `, [modelId, DEFAULT_GPT_LIVE_MODEL, now, LEGACY_GPT_LIVE_MODEL]);
    const old = openai.realtime;
    const updated = modelUpdate.rows[0] ?? row;
    const realtime = {...old, model: DEFAULT_GPT_LIVE_MODEL, revision: updated.revision,
      updatedAt: updated.updated_at.toISOString()};
    const version = (await db.query<{version: number}>(
      'SELECT COALESCE(MAX(version),0)+1 AS version FROM teeko_teacher_releases WHERE agent_id = $1', [active.agentId],
    )).rows[0].version;
    // Copy the published configuration so pending edits to the teacher remain drafts.
    const next = {...active, id: randomUUID(), version, publishedAt: now.toISOString(),
      routes: {...active.routes, openai: {...openai, realtime}}};
    await db.query(`INSERT INTO teeko_teacher_releases(id, agent_id, version, config, published_at)
      VALUES ($1, $2, $3, $4, $5)`, [next.id, next.agentId, version, JSON.stringify(next), now]);
    await db.query('UPDATE teeko_teacher_active SET release_id = $1, updated_at = $2 WHERE singleton = true', [next.id, now]);
    await db.query('COMMIT');
    return {changed: true, previousVersion: active.version, activeVersion: version};
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
