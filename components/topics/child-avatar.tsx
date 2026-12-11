import { childAvatarId, childAvatarLabels, defaultChildAvatar, type ChildAvatarId } from '../../lib/child-avatar';

export function ChildAvatar({id = defaultChildAvatar}: {id?: ChildAvatarId}) {
  const i = childAvatarId.options.indexOf(id);
  return <span aria-hidden="true" className="tk-child-portrait" data-avatar={id}
    style={{backgroundPosition: `${(i % 3) * 50}% ${Math.floor(i / 3) * 100}%`}}/>;
}

export function ChildAvatarPicker({value = defaultChildAvatar, onChange}: {value?: ChildAvatarId; onChange:(id:ChildAvatarId)=>void}) {
  return <fieldset className="tk-avatar-picker"><legend>选一个头像</legend><div>
    {childAvatarId.options.map(id=><label key={id} title={childAvatarLabels[id]}>
      <input type="radio" name="child-avatar" aria-label={childAvatarLabels[id]} checked={value===id} onChange={()=>onChange(id)}/>
      <ChildAvatar id={id}/>
    </label>)}
  </div></fieldset>;
}
