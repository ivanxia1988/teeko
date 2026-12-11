import { TopicProfile } from '../../../components/topics/topic-profile';
import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import {accountFromRequest} from '../../../lib/server/account-runtime';
import {getClassroomService} from '../../../lib/server/classroom-runtime';
export const dynamic='force-dynamic';
export const metadata = { title: '学习记录 · Teeko' };
export default async function TopicProfilePage() {
  const request=new Request('https://app.local',{headers:await headers()});
  const user=await accountFromRequest(request).catch(()=>undefined);
  if(user===null)redirect('/topics/login?next=%2Ftopics%2Fme');
  if(!user)return <TopicProfile/>;
  const history=await getClassroomService().then(service=>service.topicHistory(user.id,{pageSize:'6'})).catch(()=>null);
  return <TopicProfile key={user.id} initialUser={user} initialHistory={history?{ok:true,...history}:undefined}/>;
}
