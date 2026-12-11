'use client';

import {Classroom,type VoiceFactory} from '../product/classroom';
import {ClassroomVoiceClient} from '../../lib/classroom-voice-client';
import {hasTopicVoiceStart,takeTopicVoiceStart} from '../../lib/topic-voice-start';

const createVoice:VoiceFactory=options=>new ClassroomVoiceClient(options,undefined,takeTopicVoiceStart(options.classroomId));
const navigate=(path:string)=>{
 if(path==='/topics'||path.startsWith('/topics/login?next='))window.location.assign(path);
};
export function TopicClassroom({id}:{id:string}){
 return <Classroom key={id} classroomId={id} voiceFactory={createVoice} variant="topic" navigate={navigate} hasPreparedVoice={hasTopicVoiceStart}/>;
}
