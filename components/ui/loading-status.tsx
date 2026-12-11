import type {ReactNode} from 'react';
import {Spinner} from './spinner';

export function LoadingStatus({children,className}:{children:ReactNode;className?:string}){
  return <p role="status" className={className}><span className="inline-flex items-center gap-2"><Spinner aria-hidden="true" className="motion-reduce:animate-none"/>{children}</span></p>;
}
