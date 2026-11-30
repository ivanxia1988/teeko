const MARKERS=['<|end|>','|end|>'] as const;
const PREFIXES=[...new Set(MARKERS.flatMap(marker=>Array.from({length:marker.length-1},(_,index)=>marker.slice(0,index+1))))].sort((a,b)=>b.length-a.length);

/** Remove observed OpenAI transcript artifacts, never infer a speech boundary. */
export class ClassroomSpeechTokenCleaner{
 private pending='';
 push(delta:string):string{
  const text=(this.pending+delta).replace(/<?\|end\|>/g,' ');
  this.pending=PREFIXES.find(prefix=>text.endsWith(prefix))??'';
  return text.slice(0,text.length-this.pending.length);
 }
 /** An unmatched literal suffix is preserved when the application ends a turn. */
 finish():string{const text=this.pending;this.pending='';return text;}
 reset():void{this.pending='';}
}
