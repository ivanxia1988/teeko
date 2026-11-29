import {AdminCourses} from '../../../components/admin/courses';
import {requireAdminAccount} from '../../../lib/server/admin-guard';
import {courseSyncConfigured} from '../../../lib/server/course-sync';
import '../../../components/product/product.css';
import '../../../components/admin/admin.css';
import '../../../components/admin/courses.css';

export const metadata = {title: '教材管理 · Teeko'};
export const dynamic = 'force-dynamic';

export default async function AdminCoursesPage() {
  await requireAdminAccount('/admin/courses');
  return <AdminCourses syncEnabled={courseSyncConfigured()} />;
}
