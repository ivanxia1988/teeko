import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

export function FirstLetter(){
  return <div className="study-empty">
    <div className="study-scene" aria-hidden="true">
      <div className="study-env"/><div className="study-print study-whale"><img src="/topic-assets/museum/model.webp" alt=""/></div>
      <div className="study-print study-moon"><img src="/topic-assets/museum/moon.webp" alt=""/></div><div className="study-fold"/><div className="study-seal">T</div>
    </div>
    <div className="study-copy"><h2>第一封课后信</h2><p>上完第一节课，就能在这里拆开 Teeko 的信，看看下次可以练哪一句。</p>
      <Link href="/topics" className="tk-topic-button">选一节课 <ArrowRight size={16}/></Link></div>
  </div>;
}
