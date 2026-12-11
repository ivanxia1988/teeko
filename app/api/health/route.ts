import { getAccountPool } from '../../../db/postgres';
import { accountOrigin, getAccountService } from '../../../lib/server/account-runtime';
import { readRuntimeEnv } from '../../../lib/server/runtime-env';
import { ACCOUNT_TERMS_VERSION } from '../../../lib/account-terms';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET() {
  try {
    accountOrigin(); getAccountService();
    if (!readRuntimeEnv('RESEND_API_KEY') || !readRuntimeEnv('RESEND_FROM') || readRuntimeEnv('ACCOUNT_TERMS_VERSION') !== ACCOUNT_TERMS_VERSION) throw new Error('configuration');
    const required=['0001_accounts.sql','0002_classrooms.sql','0003_teacher_agents.sql','0004_admin_auth.sql','0005_model_credentials.sql','0006_classroom_journal.sql','0007_classroom_notes.sql','0008_grok_credentials.sql','0009_course_publishing.sql','0010_child_avatar.sql'];
    const result = await getAccountPool(readRuntimeEnv('DATABASE_URL')).query('SELECT count(*)::int AS applied FROM teeko_schema_migrations WHERE name=ANY($1)', [required]);
    if (result.rows[0]?.applied !== required.length) throw new Error('migration');
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch { return Response.json({ ok: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } }); }
}
