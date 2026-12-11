import assert from 'node:assert/strict';
import test from 'node:test';
import {publishWhaleLesson} from '../scripts/publish-whale-lesson';
import {validateUploadedCoursePackage, type CourseImportSummary} from '../lib/server/course-publishing';

test('release stages the validated whale package and publishes its immutable version',async()=>{
  const draft={state:'draft',importId:'release-id'} as CourseImportSummary;
  const result=await publishWhaleLesson({getPublishedVersion:async()=>'3',stage:async input=>{
    assert.equal((await validateUploadedCoursePackage(input)).course.version,'4');return draft;
  },publish:async id=>{assert.equal(id,draft.importId);return draft;}});
  assert.equal(result,'published version 4');
});
test('redeployment preserves newer lessons and deliberate editorial rollbacks',async()=>{
  const unexpected=async()=>{throw new Error('unexpected write');};
  assert.equal(await publishWhaleLesson({getPublishedVersion:async()=>'5',stage:unexpected,publish:unexpected}),'kept newer version');
  assert.equal(await publishWhaleLesson({getPublishedVersion:async()=>'3',stage:async()=>({state:'published',isCurrent:false} as CourseImportSummary),publish:unexpected}),'kept editorial selection');
});
