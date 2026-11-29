import {readBundledTopicAsset} from '../../../../../lib/server/topic-content';
import {courseAssetPattern,courseIdPattern,courseVersionPattern} from '../../../../../lib/server/course-package';
import {CoursePublishingService} from '../../../../../lib/server/course-publishing';
import {getAccountPool} from '../../../../../db/postgres';
import {readRuntimeEnv} from '../../../../../lib/server/runtime-env';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(_request:Request,{params}:{params:Promise<{courseId:string;version:string;asset:string}>}){
  const {courseId,version,asset}=await params;
  if(courseId.length>80||version.length>30||asset.length>120||!courseIdPattern.test(courseId)||!courseVersionPattern.test(version)||!courseAssetPattern.test(asset))return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
  let file;
  try{
    file=await readBundledTopicAsset(courseId,version,asset);
    const url=readRuntimeEnv('DATABASE_URL');
    if(!file&&url)file=await new CoursePublishingService(getAccountPool(url)).getPublishedAsset(courseId,version,asset);
  }catch{return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});}
  if(!file)return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
  return new Response(Uint8Array.from(file.bytes),{headers:{
    'Content-Type':file.contentType,
    'Content-Security-Policy':"default-src 'none'; sandbox",
    'X-Content-Type-Options':'nosniff',
    'Cache-Control':'public, max-age=3600',
  }});
}
