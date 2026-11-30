'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { discardTopicVoiceStartOutside } from '../../lib/topic-voice-start';

export function TopicVoiceNavigation() {
  const pathname = usePathname();
  useEffect(() => { discardTopicVoiceStartOutside(pathname); }, [pathname]);
  useEffect(() => () => discardTopicVoiceStartOutside(null), []);
  return null;
}
