export function mountAuthorSettings(page,content,{bridge,el,button,message}){
  const binding={...page.lease,id:page.panelId}
  const fields=page.form.fields
  const form=el('form')
  form.noValidate=true
  form.setAttribute('aria-label',page.title)
  const group=el('fieldset',undefined,'shell-setting-card plugin-settings-fields')
  const controls=new Map()
  let revision=0, loaded=false
  const status=message('')
  status.className='settings-toast'
  for(const field of fields){
    const row=el('label',undefined,'shell-setting-row')
    const label=el('span',field.label,'setting-row-title')
    const control=el(field.type==='select'?'select':'input',undefined,'plugin-settings-input')
    if(field.type==='select'){
      for(const item of field.options){
        const option=el('option',item.label)
        option.value=item.value
        control.append(option)
      }
    }else if(field.type==='boolean')control.type='checkbox'
    else if(field.type==='integer'){
      control.type='number'
      control.min=field.min
      control.max=field.max
      control.step=1
    }else{
      control.type='text'
      control.maxLength=field.maxLength
      control.required=field.required
    }
    control.name=field.id
    control.title=field.label
    control.addEventListener('input',()=>control.removeAttribute('aria-invalid'))
    controls.set(field.id,control)
    row.append(label,control)
    group.append(row)
  }
  const footer=el('div',undefined,'settings-footer-bar')
  const reset=button('恢复默认值',()=>{
    populate(Object.fromEntries(fields.map(field=>[field.id,field.default])))
    announce('已恢复为默认值，点击「保存设置」后生效。')
  })
  const reload=button('重新读取',()=>void load(),'放弃未保存的修改，重新读取当前生效的设置')
  const save=button('保存设置')
  save.type='submit'
  footer.append(status,reload,reset,save)
  form.append(group,footer)
  content.append(form)

  function setBusy(busy){
    form.setAttribute('aria-busy',String(busy))
    group.disabled=busy||!loaded
    save.disabled=busy||!loaded
    reset.disabled=busy||!loaded
    reload.disabled=busy
  }
  function announce(text,error=false){
    status.setAttribute('role',error?'alert':'status')
    status.textContent=text
  }
  function populate(values){
    for(const field of fields){
      const control=controls.get(field.id)
      control.removeAttribute('aria-invalid')
      if(field.type==='boolean')control.checked=values[field.id]
      else control.value=String(values[field.id])
    }
  }
  async function load(){
    setBusy(true)
    announce('正在读取…')
    try{
      const result=await bridge.readPluginSettings(binding)
      if(!form.isConnected)return
      revision=result.revision
      populate(result.values)
      loaded=true
      announce('')
    }catch{if(form.isConnected)announce('无法读取插件设置，请重试。',true)}
    finally{if(form.isConnected)setBusy(false)}
  }
  form.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&event.isComposing)event.preventDefault()
  })
  form.addEventListener('submit',async event=>{
    event.preventDefault()
    if(save.disabled)return
    const values=Object.fromEntries(fields.map(field=>{
      const control=controls.get(field.id)
      return [field.id,field.type==='boolean'?control.checked:field.type==='integer'?control.valueAsNumber:control.value]
    }))
    let firstInvalid
    for(const control of controls.values())control.removeAttribute('aria-invalid')
    setBusy(true)
    announce('正在保存…')
    try{
      const result=await bridge.savePluginSettings(binding,revision,values)
      if(!form.isConnected)return
      if(result.status==='saved'){
        revision=result.revision
        announce('设置已保存。')
      }else if(result.status==='conflict'){
        announce('设置已在其他地方被修改，请先点击「重新读取」后再保存。',true)
      }else if(result.status==='invalid'){
        for(const id of result.fields)controls.get(id)?.setAttribute('aria-invalid','true')
        firstInvalid=controls.get(result.fields[0])
        announce('部分填写内容不符合要求，请检查标红项。',true)
      }else announce('填写内容过长，超出了单个插件的设置大小上限（4 KB）。',true)
    }catch{if(form.isConnected)announce('该插件可能已停用或卸载，暂时无法保存设置。',true)}
    finally{
      if(form.isConnected){
        setBusy(false)
        firstInvalid?.focus()
      }
    }
  })
  void load()
}
