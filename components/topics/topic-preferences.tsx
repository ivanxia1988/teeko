'use client';

import { useEffect, useRef, useState } from 'react';
import { Settings2 } from 'lucide-react';
import type { ClassroomPreferences } from '../../lib/classroom-contract';
import { accountRequest, errorMessage } from '../product/account-request';
import { classroomOptionsResponse, savedPreferencesResponse } from '../product/classroom-request';

type Options = Awaited<ReturnType<typeof loadPreferences>>;
function loadPreferences(signal: AbortSignal) {
  return accountRequest('/classroom-options', classroomOptionsResponse, { signal });
}

export function TopicPreferences() {
  const [open, setOpen] = useState(false), [options, setOptions] = useState<Options | null>(null);
  const [attempt, setAttempt] = useState(0), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [saved, setSaved] = useState(false);
  const save = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void loadPreferences(controller.signal).then(value => {
      if (!controller.signal.aborted) setOptions(value);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => { controller.abort(); save.current?.abort(); };
  }, [open, attempt]);

  function change<K extends keyof ClassroomPreferences>(key: K, value: ClassroomPreferences[K]) {
    setSaved(false);
    setOptions(current => current && ({ ...current, preferences: { ...current.preferences, [key]: value } }));
  }

  async function submit() {
    if (!options || busy || save.current) return;
    const controller = new AbortController();
    save.current = controller;
    setError(''); setBusy(true); setSaved(false);
    try {
      const result = await accountRequest('/preferences', savedPreferencesResponse, { method: 'PATCH', body: options.preferences, signal: controller.signal });
      if (controller.signal.aborted) return;
      setOptions({ ...options, preferences: result.preferences });
      setSaved(true);
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      save.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const preferences = options?.preferences;
  const configured = options?.providers.some(provider => provider.id === preferences?.provider && provider.configured);
  return <section id="teaching-preferences" className="tk-topic-preferences">
    <button type="button" className="tk-topic-button is-outline is-small" aria-expanded={open} aria-controls="topic-settings-form" disabled={busy} onClick={() => {
      setOpen(value => !value);
      setOptions(null); setError(''); setSaved(false);
    }}><Settings2 size={16}/>教学偏好</button>
    {open && <form id="topic-settings-form" className="tk-topic-setup" onSubmit={event => { event.preventDefault(); void submit(); }}>
      {error && <p className="tk-topic-error" role="alert">{error}</p>}
      {options && preferences ? <fieldset className="tk-topic-fields" disabled={busy}>
        <div className="tk-topic-pref-grid">
          <label>语音老师<select value={preferences.provider} onChange={event => change('provider', event.target.value as ClassroomPreferences['provider'])}>{options.providers.map(provider => <option key={provider.id} value={provider.id} disabled={!provider.configured}>{provider.name}{provider.configured ? '' : ' · 暂不可用'}</option>)}</select></label>
          <label>授课语言<select value={preferences.language} onChange={event => change('language', event.target.value as ClassroomPreferences['language'])}><option value="bilingual">允许中文辅助</option><option value="english">全英文</option></select></label>
          <label>老师风格<select value={preferences.style} onChange={event => change('style', event.target.value as ClassroomPreferences['style'])}><option value="gentle">温柔</option><option value="focused">认真</option><option value="strict">严格</option></select></label>
          <label>声音<select value={preferences.voice} onChange={event => change('voice', event.target.value as ClassroomPreferences['voice'])}><option value="female">女声</option><option value="male">男声</option></select></label>
        </div>
        <div><button type="submit" className="tk-topic-button is-small" disabled={!configured}>{busy ? '正在保存…' : '保存偏好'}</button>{saved && <span className="tk-topic-saved" role="status">已保存</span>}</div>
      </fieldset> : error ? <button type="button" className="tk-topic-button is-small" onClick={() => { setError(''); setAttempt(value => value + 1); }}>重新读取</button> : <p role="status">正在读取教学偏好…</p>}
    </form>}
  </section>;
}
