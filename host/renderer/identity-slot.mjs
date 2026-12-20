// Neutral Topbar Identity Slot Controller — communicates solely over Host's `callIdentitySlot` & `openExternalUrl` protocol.
export function bindIdentitySlot({
  bridge,
  openAccountSettings,
  openMarket,
  recordNotice,
  el,
}){
  const btn=document.querySelector('#profile')
  if(!btn)return {refresh(){}}

  const BADGE_CACHE_KEY='s17.shell.identity-badge.v1'
  function loadCachedBadge(){
    try{
      const raw=localStorage.getItem(BADGE_CACHE_KEY)
      if(!raw||raw.length>98304)return null
      const parsed=JSON.parse(raw)
      if(!parsed||typeof parsed!=='object')return null
      return parsed
    }catch{
      return null
    }
  }
  function saveCachedBadge(snap){
    try{
      if(!snap||typeof snap!=='object'){
        localStorage.removeItem(BADGE_CACHE_KEY)
        return
      }
      const light={
        providerAvailable:Boolean(snap.providerAvailable),
        signedIn:Boolean(snap.signedIn&&snap.user),
        serverUrl:typeof snap.serverUrl==='string'?snap.serverUrl:'https://17os.hnwen17.top',
        user:snap.signedIn&&snap.user?{
          displayName:snap.user.displayName||'',
          username:snap.user.username||'',
          email:snap.user.email||'',
          githubLogin:snap.user.githubLogin||'',
          role:snap.user.role||'member',
          avatarDataUrl:typeof snap.user.avatarDataUrl==='string'&&snap.user.avatarDataUrl.startsWith('data:image/')&&snap.user.avatarDataUrl.length<=68000
            ?snap.user.avatarDataUrl:'',
        }:null,
      }
      localStorage.setItem(BADGE_CACHE_KEY,JSON.stringify(light))
    }catch{}
  }

  let snapshot=loadCachedBadge()||{providerAvailable:false,signedIn:false,user:null,serverUrl:'https://17os.hnwen17.top'}
  let hasRefreshedOnce=false
  let popover=null
  let pollTimer=0
  let waitingLoginUrl=''
  let activeTicketId=''

  function stopPolling(){
    if(pollTimer){
      clearInterval(pollTimer)
      pollTimer=0
    }
    waitingLoginUrl=''
    activeTicketId=''
  }

  function roleText(role){
    if(role==='founder')return '主理人 · 全量内测'
    if(role==='insider')return '内测会员'
    return '标准账号'
  }

  function syncAvatarButton(){
    btn.replaceChildren()
    const signedIn=Boolean(snapshot?.signedIn&&snapshot?.user)
    btn.classList.toggle('is-signed-in',signedIn)
    if(signedIn){
      const u=snapshot.user
      if(typeof u.avatarDataUrl==='string'&&u.avatarDataUrl.startsWith('data:image/')){
        const img=el('img',undefined,'title-avatar-img')
        img.src=u.avatarDataUrl
        img.alt=''
        btn.append(img)
      }else{
        const initials=String(u.displayName||u.username||'17').trim().slice(0,2).toUpperCase()
        const span=el('span',initials,'title-avatar-text')
        span.setAttribute('aria-hidden','true')
        btn.append(span)
      }
      const dot=el('span',undefined,'title-avatar-dot')
      dot.setAttribute('aria-hidden','true')
      btn.append(dot)
      const tip=`十七°账号：${u.displayName||u.username}（${roleText(u.role)}）· 点击管理账号或打开设置`
      btn.title=tip
      btn.setAttribute('aria-label',tip)
    }else{
      const span=el('span','17°','title-avatar-text')
      span.setAttribute('aria-hidden','true')
      btn.append(span)
      const tip='点击跳转十七°官网登录账号（支持邮箱 / GitHub 账号）'
      btn.title=tip
      btn.setAttribute('aria-label',tip)
    }
  }

  function closePopover(){
    if(!popover)return
    popover.remove()
    popover=null
    btn.setAttribute('aria-expanded','false')
  }

  async function refresh(){
    if(!bridge?.callIdentitySlot)return
    const res=await bridge.callIdentitySlot('account.getSession').catch(()=>null)
    if(res&&typeof res==='object'){
      hasRefreshedOnce=true
      snapshot=res
      saveCachedBadge(snapshot)
      syncAvatarButton()
      if(popover)renderPopover()
    }
  }

  async function startWebLogin(){
    stopPolling()
    if(!hasRefreshedOnce)await refresh()
    if(!snapshot?.providerAvailable){
      void bridge?.openExternalUrl?.('https://17os.hnwen17.top/login').catch(()=>{})
      openPopover()
      return
    }
    const res=await bridge.callIdentitySlot('account.beginWebLogin').catch(()=>null)
    if(!res?.ok||!res.loginUrl){
      void bridge?.openExternalUrl?.((snapshot?.serverUrl||'https://17os.hnwen17.top')+'/login').catch(()=>{})
      openPopover()
      return
    }
    waitingLoginUrl=res.loginUrl
    activeTicketId=res.ticketId
    openPopover()
    void bridge?.openExternalUrl?.(res.loginUrl).catch(()=>{})

    let ticks=0
    pollTimer=setInterval(async()=>{
      if(++ticks>90){
        stopPolling()
        if(popover)renderPopover()
        return
      }
      const poll=await bridge.callIdentitySlot('account.pollWebLogin',{ticketId:activeTicketId}).catch(()=>null)
      if(!poll)return
      if(poll.status==='approved'&&poll.session){
        stopPolling()
        snapshot={...poll.session,providerAvailable:true}
        saveCachedBadge(snapshot)
        syncAvatarButton()
        closePopover()
        recordNotice?.(`已同步十七°账号：${snapshot.user?.displayName||snapshot.user?.username}`)
      }else if(!poll.ok&&poll.status==='expired'){
        stopPolling()
        if(popover)renderPopover()
      }
    },2000)
  }

  function mkActionBtn(label,tip,cls,onClick){
    const b=el('button',label,`identity-pop-btn ${cls}`.trim())
    b.type='button'
    b.title=tip
    b.addEventListener('click',onClick)
    return b
  }

  function renderPopover(){
    if(!popover)return
    popover.replaceChildren()
    const signedIn=Boolean(snapshot?.signedIn&&snapshot?.user)

    if(signedIn){
      const u=snapshot.user
      const head=el('div',undefined,'identity-pop-head')
      const av=el('div',undefined,'identity-pop-avatar')
      if(typeof u.avatarDataUrl==='string'&&u.avatarDataUrl.startsWith('data:image/')){
        const img=el('img')
        img.src=u.avatarDataUrl
        img.alt=''
        av.append(img)
      }else{
        av.textContent=String(u.displayName||u.username||'17').trim().slice(0,2).toUpperCase()
      }
      const meta=el('div',undefined,'identity-pop-meta')
      const nameRow=el('div',undefined,'identity-pop-name-row')
      nameRow.append(
        el('strong',u.displayName||u.username,'identity-pop-name'),
        el('span',roleText(u.role),'identity-pop-badge'),
      )
      const subText=u.email||u.username||(u.githubLogin?`@${u.githubLogin}`:'')
      meta.append(nameRow,el('div',subText,'identity-pop-sub'))
      head.append(av,meta)
      popover.append(head)

      const actions=el('div',undefined,'identity-pop-actions')
      actions.append(
        mkActionBtn(
          '账号与内测设置',
          '打开「设置 → 账号与内测」管理内测邀请码、离线权益证书与实验插件',
          'is-primary',
          ()=>{
            closePopover()
            openAccountSettings?.()
          },
        ),
        mkActionBtn(
          '前往十七°官网账号中心',
          '在浏览器打开官网通行证页面查看或绑定邮箱 / GitHub 账号',
          '',
          ()=>{
            closePopover()
            void bridge?.openExternalUrl?.((snapshot.serverUrl||'https://17os.hnwen17.top')+'/login').catch(()=>{})
          },
        ),
        mkActionBtn(
          '切换账号 / 重新登录',
          '重新打开官网登录页以切换其他邮箱或 GitHub 账号',
          '',
          ()=>void startWebLogin(),
        ),
        mkActionBtn(
          '退出当前账号',
          '退出本机保存的十七°账号登录态',
          'is-danger',
          async()=>{
            stopPolling()
            const next=await bridge.callIdentitySlot('account.logout').catch(()=>null)
            if(next)snapshot={...next,providerAvailable:true}
            else snapshot={...snapshot,signedIn:false,user:null}
            saveCachedBadge(snapshot)
            syncAvatarButton()
            closePopover()
            recordNotice?.('已退出十七°账号')
          },
        ),
      )
      popover.append(actions)
      return
    }

    const head=el('div',undefined,'identity-pop-guest')
    head.append(
      el('strong',waitingLoginUrl?'等待官网完成登录授权…':'登录十七°OS 通行证','identity-pop-name'),
      el(
        'p',
        waitingLoginUrl
          ?'已在系统浏览器打开十七°OS 官网登录页，通过邮箱或 GitHub 账号完成登录后桌面端将自动同步。'
          :(snapshot?.providerAvailable
              ?'通过十七°OS 官网使用邮箱或 GitHub 账号一键登录，自动同步桌面端身份与内测权限。'
              :'前往官网通过邮箱或 GitHub 登录；如需在桌面端同步内测权限与专属实验插件，请在插件市场启用「十七°账号与内测授权」。'),
        'identity-pop-desc',
      ),
    )
    popover.append(head)

    const actions=el('div',undefined,'identity-pop-actions')
    if(waitingLoginUrl){
      actions.append(
        mkActionBtn(
          '重新打开官网登录页',
          '再次在系统浏览器打开本次登录授权链接',
          'is-primary',
          ()=>void bridge?.openExternalUrl?.(waitingLoginUrl).catch(()=>{}),
        ),
      )
    }else{
      actions.append(
        mkActionBtn(
          '前往官网登录（邮箱 / GitHub）',
          '在浏览器打开 https://17os.hnwen17.top/login 使用邮箱或 GitHub 账号登录',
          'is-primary',
          ()=>void startWebLogin(),
        ),
      )
    }

    if(snapshot?.providerAvailable){
      actions.append(
        mkActionBtn(
          '打开「设置 → 账号与内测」',
          '前往系统设置页查看账号认证源与内测权益配置',
          '',
          ()=>{
            closePopover()
            openAccountSettings?.()
          },
        ),
      )
    }else{
      actions.append(
        mkActionBtn(
          '去插件市场启用「十七°账号」组件',
          '打开插件市场安装并启用官方「十七°账号与内测授权」组件以在桌面端同步登录态',
          '',
          ()=>{
            closePopover()
            openMarket?.()
          },
        ),
      )
    }
    popover.append(actions)
  }

  function openPopover(){
    if(!popover){
      popover=el('div',undefined,'identity-popover')
      popover.setAttribute('role','dialog')
      popover.setAttribute('aria-label','十七°账号快捷菜单')
      document.body.append(popover)
    }
    btn.setAttribute('aria-expanded','true')
    renderPopover()
  }

  btn.addEventListener('click',ev=>{
    ev.stopPropagation()
    if(popover){
      closePopover()
      return
    }
    if(!snapshot?.signedIn){
      void startWebLogin()
      return
    }
    openPopover()
  })

  document.addEventListener('click',ev=>{
    if(!popover)return
    if(ev.target===btn||btn.contains(ev.target)||popover.contains(ev.target))return
    closePopover()
  })

  document.addEventListener('keydown',ev=>{
    if(ev.key==='Escape'&&popover){
      closePopover()
      btn.focus()
    }
  })

  function refreshIfActive(){
    if(popover||snapshot?.signedIn)void refresh()
  }

  syncAvatarButton()
  // Zero-worker cold boot: only wake up the identity provider worker on boot if a cached signed-in user badge needs verification.
  if(snapshot?.signedIn){
    setTimeout(()=>void refresh(),1800)
  }
  return {refresh,refreshIfActive}
}
