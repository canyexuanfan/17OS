// A binding belongs to a single live frame. Only the shell supplies its key.
const modeKey='s17.shell.leftPanels.v1'
const valid=value=>value==='hidden'||value==='compact'||value==='expanded'

export function createPanelControl(storage){
  let owner=null,mode,remember=true,policy='auto'
  let history=new Map()
  try{
    const raw=storage.getItem(modeKey)
    if(raw&&raw.length<=65536){
      const rows=JSON.parse(raw)
      if(Array.isArray(rows))history=new Map(rows.slice(-128).filter(row=>
        Array.isArray(row)&&typeof row[0]==='string'&&valid(row[1])))
    }
  }catch{/* Invalid local preferences have no authority over a page. */}

  function compact(){
    return owner.compact&&policy!=='two'&&(policy==='three'||owner.preferCompact!==false)
  }
  function normalize(value){
    if(value==='hidden')return value
    return value==='compact'&&compact()?'compact':'expanded'
  }
  function next(){
    if(mode==='hidden')return 'expanded'
    return mode==='expanded'&&compact()?'compact':'hidden'
  }
  function state(){
    return owner?{mode,next:next(),pressed:mode==='compact'?'mixed':String(mode==='expanded')}:null
  }
  function apply(value){
    mode=normalize(value)
    owner.send(mode)
  }
  return {
    select(target,options){
      const changed=owner!==target
      if(changed&&owner)owner.send(null)
      owner=target
      policy=options.policy
      if(!options.remember&&remember){
        history.clear()
        try{storage.removeItem(modeKey)}catch{/* session only */}
      }
      remember=options.remember
      if(!owner)return null
      if(changed)apply((remember&&history.get(owner.key))||owner.defaultMode)
      else if(normalize(mode)!==mode)apply(mode)
      return state()
    },
    toggle(){
      if(!owner)return null
      apply(next())
      if(remember){
        history.delete(owner.key)
        history.set(owner.key,mode)
        if(history.size>128)history.delete(history.keys().next().value)
        try{storage.setItem(modeKey,JSON.stringify([...history]))}catch{/* session only */}
      }
      return state()
    },
  }
}
