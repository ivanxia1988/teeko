import {readFile, readdir} from 'node:fs/promises';
import type {CoursePublishingService} from '../lib/server/course-publishing';

type Publisher = Pick<CoursePublishingService, 'getPublishedVersion' | 'stage' | 'publish'>;

export async function publishWhaleLesson(publisher:Publisher) {
  const id='whale-snot-drones', version='4', actor='teeko-release';
  const current=await publisher.getPublishedVersion(id);
  if(current && BigInt(current)>BigInt(version)) return 'kept newer version';
  const root=new URL('../courses/drafts/whale-snot-drones/4/',import.meta.url);
  const assetsRoot=new URL('assets/',root);
  const course=JSON.parse(await readFile(new URL('course.json',root),'utf8'));
  if(course.id!==id || course.version!==version) throw new Error('Unexpected whale course manifest.');
  const assets=Object.fromEntries(await Promise.all((await readdir(assetsRoot)).map(async name=>{
    const data=await readFile(new URL(name,assetsRoot));
    return [name,data.toString(name.endsWith('.svg')?'utf8':'base64')];
  })));
  const authorNotes=await readFile(new URL('AUTHOR-NOTES.md',root),'utf8');
  const draft=await publisher.stage({course,assets,authorNotes},actor);
  // A previously published edition may have been deliberately retired by an editor.
  if(draft.state==='published') return draft.isCurrent?'already current':'kept editorial selection';
  await publisher.publish(draft.importId,actor);
  return 'published version 4';
}
