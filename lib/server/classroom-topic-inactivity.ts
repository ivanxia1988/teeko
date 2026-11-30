/** Connection budget is reset by completed learner responses, never teacher audio or camera frames. */
export class ClassroomTopicInactivity {
 private responseAt:number;
 private nextPresenceAt:number;
 private speechAt=-Infinity;
 readonly presenceMs:number;
 readonly disconnectMs:number;
 constructor(private readonly now:()=>number=Date.now,options:{presenceMs?:number;disconnectMs?:number}={}){
  this.presenceMs=Number.isFinite(options.presenceMs)&&options.presenceMs!>=100?options.presenceMs!:30000;
  this.disconnectMs=Number.isFinite(options.disconnectMs)&&options.disconnectMs!>this.presenceMs?options.disconnectMs!:90000;
  this.responseAt=now();this.nextPresenceAt=this.responseAt+this.presenceMs;
 }
 start(){this.responded();}
 responded(){this.responseAt=this.now();this.nextPresenceAt=this.responseAt+this.presenceMs;this.speechAt=-Infinity;}
 transcriptProgress(){this.speechAt=this.now();}
 get elapsedMs(){return Math.max(0,this.now()-this.responseAt);}
 get presenceDue(){return this.now()>=this.nextPresenceAt&&this.elapsedMs<this.disconnectMs;}
 presenceSent(){this.nextPresenceAt=this.now()+this.presenceMs;}
 get expired(){
  const elapsed=this.elapsedMs;
  if(elapsed<this.disconnectMs)return false;
  // A recent actual transcript may finish; amplitude/noise alone cannot extend the budget.
  return elapsed>=this.disconnectMs+15000||this.now()-this.speechAt>1500;
 }
}
