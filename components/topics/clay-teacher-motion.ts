import {TeacherAvatarMotion,type TeacherAvatarInput,type TeekoMouth} from '../product/teacher-avatar-state';

export type ClayPose = Exclude<TeekoMouth,'closed'> | 'listen' | 'think' | 'handoff';
export const clayAssets='/teacher/clay-v5';

/** A brief waiting pose follows sustained child audio. Silence at startup never triggers it. */
export class ClayTeacherMotion {
  private playback=new TeacherAvatarMotion();
  private childStart:number|null=null;
  private lastChild:number|null=null;
  private heardTurn=false;

  sample(input:TeacherAvatarInput,now:number):ClayPose {
    if(!input.connected||input.paused||input.childSpeaking){
      this.playback.sample({...input,connected:false},now);
      if(input.connected&&!input.paused&&input.childSpeaking){
        this.childStart??=now;this.lastChild=now;
        if(now-this.childStart>=180)this.heardTurn=true;
      }else{this.childStart=null;this.lastChild=null;this.heardTurn=false;}
      return 'listen';
    }
    this.childStart=null;
    const visual=this.playback.sample(input,now);
    if(input.level>=.008)this.heardTurn=false;
    if(visual.handingOff)return 'handoff';
    if(visual.mouth!=='closed')return visual.mouth;
    if(this.heardTurn&&this.lastChild!==null){
      const gap=now-this.lastChild;
      if(gap>3500)this.heardTurn=false;
      else if(gap>=450&&!input.celebrating)return 'think';
    }
    return 'listen';
  }
}
