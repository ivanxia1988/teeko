export function TopicArrival({text}:{text:string}){
  return <div className="tk-topic-arrival" role="status">
    <picture className="tk-topic-arrival-face" aria-hidden="true">
      <source media="(prefers-reduced-motion: no-preference)" srcSet="/teacher/clay-v5/arrival.webp"/>
      <img src="/teacher/clay-v5/closed.webp" alt=""/>
    </picture>
    <span>{text}</span>
  </div>;
}
