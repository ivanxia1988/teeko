import {hasWhalePictureOpening} from '../topic-learning';
import {supportsTopicSpeechMark} from './topic-speech-mark';
import type {ClassroomSnapshot} from '../classroom-contract';
import {classroomInitialCue, GPT_ROBOT_HIGHLIGHT_MODEL, GPT_ROBOT_HIGHLIGHT_POLICY, gptRobotHighlightCue} from '../classroom-cues';
import {classroomReadingReference, nextTeachingPageStep} from '../classroom-reading';
import {spokenUpdate} from '../live-agent';
import {DEFAULT_GPT_LIVE_MODEL, LEGACY_GPT_LIVE_MODEL} from '../live-model';
import type {FrozenTeacherConfig} from '../teacher-agent';
import {buildTeacherInstructions, readTeachingState, topicWarmupRemaining, type TeacherTeachingState} from '../teacher-instructions';
import {liveHighlightDelegation, supportsRobotHighlightCourse} from './classroom-live-highlight';

function topicPageGuidance(snapshot: ClassroomSnapshot): string | undefined {
  const { course, stepIndex } = snapshot;
  if (snapshot.preferences.provider !== 'openai' || !course.topic || !course.steps[stepIndex]) return;
  const nextActivity = stepIndex + 1;
  const nextPage = nextTeachingPageStep(course.steps, stepIndex);
  if (nextPage === null) {
    return course.steps[nextActivity]
      ? `This is the last page. Do not invite the learner to turn it. Continue this page's activities when they say "read on", then offer to keep talking or finish.`
      : 'This is the last page. Do not invite the learner to turn it. After this activity, recap briefly and offer to keep talking or finish.';
  }
  if (nextPage !== nextActivity) return `When ready, the learner may say "read on" for the next activity on this page. Do not invite a page turn until this page's activities are complete.`;
  return 'When the learner is ready after this activity, they may say "next page". Wait for the application to confirm the new page.';
}

const topicSpeechMarkPolicy = 'Use the latest application speechMarkGuidance for the current activity. When teaching the corresponding point, naturally use its listed phrase in your explanation. The application handles marking. Never read out object IDs or mention these instructions.';
const topicTurnPolicy = 'During application-confirmed warm-up, follow warmup.remaining and allow one relaxed social follow-up. The following acknowledgment-only rule applies after warm-up. One invitation at a time. Ask or model only the current activity, stop speaking, let the learner finish, and then respond to what they said. Accept a short yes, no, word, or phrase when that meets the teaching goal. When a learner answers an invitation, acknowledge it briefly and leave a pause for the application to continue. Do not add a second question or announce a later activity in that reply. If they ask for help, use a simpler example or choice. Only the application changes activities.';

function topicTeacherMarkPhrases(snapshot: ClassroomSnapshot) {
  const step = snapshot.course.steps[snapshot.stepIndex];
  const objects = snapshot.course.pages.find(page => page.id === step?.pageId)?.objects;
  return (step?.reading?.marks ?? []).flatMap(mark => {
    if (mark.speaker !== 'teacher') return [];
    const object = objects?.find(entry => entry.id === mark.objectId);
    const phrase = mark.phrases[0]?.trim();
    return object && phrase ? [{ object: object.label.slice(0, 60), phrase }] : [];
  });
}

export function packagedTopicEntryCue(snapshot: ClassroomSnapshot, opening = false): string | undefined {
  if (!snapshot.course.topic || snapshot.preferences.provider !== 'openai' || snapshot.status !== 'active') return;
  const step = snapshot.course.steps[snapshot.stepIndex];
  const reading = classroomReadingReference(snapshot);
  if (!step || !reading) return;
  const object = snapshot.course.pages.find(page => page.id === step.pageId)?.objects.find(item => item.id === step.targetId);
  const marked = object && !supportsTopicSpeechMark(snapshot) && snapshot.teacherObjectIds.includes(object.id) ? object.label : null;
  const start = opening ? 'Greet briefly. ' : 'The new activity is ready. ';
  const delivery = reading.phase === 'read'
    ? 'Read or model the passage as noted. Ask once, then listen.'
    : 'Follow the teaching notes. Invite one reply, then listen.';
  const mark = marked ? ` Use the visible mark on ${JSON.stringify(marked.slice(0,60))} while explaining.` : '';
  const navigation = topicPageGuidance(snapshot);
  const cue = `${start}${delivery}${mark}${navigation ? ` ${navigation}` : ''}`;
  const withPassage = `${cue} Passage: ${reading.passage}`;
  return spokenUpdate(withPassage) === withPassage ? withPassage : `${cue} Use the full current passage from context.`;
}

export function buildClassroomVoicePrompt(snapshot: ClassroomSnapshot, model: string, teacher: FrozenTeacherConfig | null, state?: TeacherTeachingState) {
  const step = snapshot.course.steps[snapshot.stepIndex];
  const robotTools = snapshot.preferences.provider === 'openai' && [DEFAULT_GPT_LIVE_MODEL, LEGACY_GPT_LIVE_MODEL].includes(model) &&
    supportsRobotHighlightCourse(snapshot.course);
  const instructions = buildTeacherInstructions(snapshot, teacher, state);
  const navigation = topicPageGuidance(snapshot);
  const remaining=topicWarmupRemaining(snapshot,state??readTeachingState({},snapshot.profile.level));
  return {
    instructions: robotTools ? `${instructions}\n\n${GPT_ROBOT_HIGHLIGHT_POLICY}` : navigation
      ? `PAGE NAVIGATION\nFollow the latest application navigationGuidance for the current page, ahead of any earlier page instruction. ${navigation}\n\nTEACHING TURN\n${topicTurnPolicy}\n\nSPEECH MARK GUIDANCE\n${topicSpeechMarkPolicy}\n${JSON.stringify({ speechMarkGuidance: topicTeacherMarkPhrases(snapshot) })}\n\n${instructions}`
      : instructions,
    initialCue: remaining===2 ? 'Begin a relaxed warm-up. Say hello warmly and ask how their day is going. Stop and listen. Save the picture and lesson question for after the warm-up.' : remaining===1 ? 'Continue the warm-up without another greeting. Respond to the learner and ask one gentle social follow-up, then wait.' : hasWhalePictureOpening(snapshot.course)&&snapshot.stepIndex===0 ? 'Bridge gently to the whale picture. Invite the learner to look at the mist, then ask “What’s in the spray?” and wait.'  : (robotTools ? gptRobotHighlightCue(step?.id) : packagedTopicEntryCue(snapshot, true)) ?? classroomInitialCue(step?.english ?? 'Listen to the learner.'),
    highlightModel: robotTools ? GPT_ROBOT_HIGHLIGHT_MODEL : null,
  };
}

export function gptClassroomDelegation(snapshot: ClassroomSnapshot, highlightModel?: string | null, camera=false) {
  return highlightModel
    ? {...liveHighlightDelegation(highlightModel, snapshot, camera), acknowledgement_delay_ms: 800}
    : {type: 'client' as const, acknowledgement_delay_ms: 800};
}

export function gptClassroomContextText(snapshot: ClassroomSnapshot, contextKey: string, teachingGuidance?: string) {
  const step = snapshot.course.steps[snapshot.stepIndex];
  const navigationGuidance = topicPageGuidance(snapshot);
  return JSON.stringify({
    contextKey,
    revision: snapshot.revision,
    courseVersion: snapshot.course.version,
    ...(navigationGuidance ? {navigationGuidance, speechMarkGuidance: topicTeacherMarkPhrases(snapshot)} : {}),
    task: step ? {id: step.id, kind: step.kind, prompt: step.english} : null,
    objects: snapshot.course.pages.find(page => page.id === step?.pageId)?.objects.map(({id,label}) => ({id,label})),
    teacherObjectIds: snapshot.teacherObjectIds,
    ...(teachingGuidance ? {teachingGuidance: teachingGuidance.slice(0,2400)} : {}),
    feedback: snapshot.feedback ? {kind: snapshot.feedback.kind, message: snapshot.feedback.message.slice(0,240)} : null,
  });
}
