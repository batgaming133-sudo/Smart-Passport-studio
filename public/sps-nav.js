(()=>{
 const mount=document.getElementById('spsGlobalNav');
 if(!mount)return;
 const path=location.pathname;
 const active=test=>test?' active':'';
 const shopkeeperLink=(path==='/'||path==='/index.html')?'<a class="sps-shopkeeper-link" href="/shopkeeper-login.html">Shopkeeper</a>':'';
 let cached=null;try{cached=JSON.parse(localStorage.getItem('sps-nav-profile')||'null');}catch(_e){}
 const nav=`<header class="sps-global-header"><div class="sps-global-inner">
 <a class="sps-global-brand" href="/"><span aria-hidden="true">📷</span><span>SMART PASSPORT <span class="brand-accent">STUDIO</span></span></a>
 <button type="button" class="sps-mobile-menu-toggle" id="spsMobileMenuToggle" aria-label="Open navigation menu" aria-expanded="false" aria-controls="spsGlobalLinks">☰</button>
 <nav class="sps-global-links" id="spsGlobalLinks" aria-label="Main navigation">
 <a href="/" class="${active(path==='/')}">Home</a><a href="/#studio">Studio</a><a href="/profile.html" class="${active(path==='/profile.html')}">Profile</a><a href="/feedback.html" class="${active(path==='/feedback.html')}">Feedback</a>${shopkeeperLink}
 <select class="sps-language" id="spsNavLanguage" aria-label="Website language"><option value="en">English</option><option value="hi">हिंदी</option><option value="hinglish">Hinglish</option></select>
 <a href="/profile.html" class="sps-profile" aria-label="Open profile"><span class="sps-avatar" id="spsNavAvatar">P</span><span class="sps-nav-profile-copy"><span id="spsNavProfileText">Profile</span><span id="spsNavShopkeeperBadge" class="sps-nav-shopkeeper-badge" hidden>🏪 Shopkeeper</span></span></a>
 <button type="button" id="spsNavLogout" style="display:none">Logout</button></nav></div></header>`;
 mount.innerHTML=nav;
 const menuToggle=document.getElementById('spsMobileMenuToggle');
 const navLinks=document.getElementById('spsGlobalLinks');
 menuToggle.addEventListener('click',()=>{
   const open=menuToggle.getAttribute('aria-expanded')!=='true';
   menuToggle.setAttribute('aria-expanded',String(open));
   menuToggle.setAttribute('aria-label',open?'Close navigation menu':'Open navigation menu');
   menuToggle.textContent=open?'✕':'☰';
   navLinks.classList.toggle('sps-mobile-open',open);
 });
 navLinks.addEventListener('click',event=>{
   const clickedLink=event.target.closest('a');
   if(clickedLink){
     try{const u=new URL(clickedLink.href,location.href);if(u.origin===location.origin&&u.pathname==='/profile.html'&&location.pathname!=='/profile.html'){sessionStorage.setItem('sps-profile-return-url',location.pathname+location.search+location.hash);}}catch(_e){}
     menuToggle.setAttribute('aria-expanded','false');
     menuToggle.setAttribute('aria-label','Open navigation menu');
     menuToggle.textContent='☰';
     navLinks.classList.remove('sps-mobile-open');
   }
 });
 const lang=document.getElementById('spsNavLanguage');
 const getLang=()=>{try{return localStorage.getItem('sps-site-language')||'en'}catch(_e){return 'en'}};
 lang.value=getLang();
 const applyLanguage=value=>{const v=['en','hi','hinglish'].includes(value)?value:'en';try{localStorage.setItem('sps-site-language',v)}catch(_e){};lang.value=v;document.documentElement.lang=v==='hinglish'?'en':v;const run=()=>{if(window.SPSI18N&&typeof window.SPSI18N.apply==='function')window.SPSI18N.apply(v);};run();requestAnimationFrame(run);setTimeout(run,180);};
 applyLanguage(lang.value);
 lang.addEventListener('change',()=>applyLanguage(lang.value));
 lang.addEventListener('input',()=>applyLanguage(lang.value));
 const nameEl=document.getElementById('spsNavProfileText'),avatarEl=document.getElementById('spsNavAvatar');
 function applyProfile(name,photo){
   if(name)nameEl.textContent=name;
   if(photo){const img=document.createElement('img');img.alt='Profile photo';img.referrerPolicy='no-referrer';img.src=photo;img.onerror=()=>{img.remove();avatarEl.textContent=(name||'P').trim().charAt(0).toUpperCase();};avatarEl.replaceChildren(img);}
   else avatarEl.textContent=(name||'P').trim().charAt(0).toUpperCase();
 }
 if(cached)applyProfile(cached.name,cached.photo);
 // Read the current Supabase session from its browser storage and query the profile REST API.
 // This avoids a CDN module dependency on every page and keeps avatar sync consistent.
 function readSupabaseSession(){
   try{
     for(let i=0;i<localStorage.length;i++){
       const key=localStorage.key(i);if(!key||!key.startsWith('sb-')||!key.endsWith('-auth-token'))continue;
       const raw=localStorage.getItem(key);if(!raw)continue;const data=JSON.parse(raw);
       const session=data.currentSession||data.session||data;
       if(session?.access_token&&session?.user)return session;
     }
   }catch(_e){}return null;
 }
 async function syncCustomerProfile(){
   const cfg=window.SMART_PASSPORT_SUPABASE,session=readSupabaseSession();
   if(!cfg?.url||!cfg?.anonKey||!session?.access_token||!session?.user?.id)return;
   try{
     const url=cfg.url.replace(/\/$/,'')+'/rest/v1/user_profiles?user_id=eq.'+encodeURIComponent(session.user.id)+'&select=full_name,profile_photo_url&limit=1';
     const r=await fetch(url,{headers:{apikey:cfg.anonKey,Authorization:'Bearer '+session.access_token}});
     if(!r.ok)return;const rows=await r.json(),profile=rows?.[0]||{},meta=session.user.user_metadata||{};
     const photo=profile.profile_photo_url||meta.avatar_url||meta.profile_photo_url||localStorage.getItem('sps-profile-photo-'+session.user.id)||cached?.photo||'';
     const name=profile.full_name||meta.full_name||meta.name||session.user.email||cached?.name||'Profile';
     applyProfile(name,photo);const next={name,photo};try{localStorage.setItem('sps-nav-profile',JSON.stringify(next));}catch(_e){}
   }catch(_e){}
 }
 syncCustomerProfile();
 fetch('/api/shopkeeper/session',{cache:'no-store'}).then(r=>r.ok?r.json():{authenticated:false}).then(async session=>{
   if(!session.authenticated)return;
   const logout=document.getElementById('spsNavLogout');logout.style.display='inline-flex';const shopBadge=document.getElementById('spsNavShopkeeperBadge');if(shopBadge)shopBadge.hidden=false;
   logout.addEventListener('click',async()=>{try{await fetch('/api/shopkeeper/logout',{method:'POST'});}finally{location.href='/shopkeeper-login.html';}});
   try{
     const r=await fetch('/api/shopkeeper/me',{cache:'no-store'}),j=await r.json();
     if(r.ok&&j.shopkeeper){const p=j.shopkeeper;let photo=p.profile_photo_url||p.avatar_url||p.photo_url||'';let name=p.full_name||p.name||p.username||'';
       const s=readSupabaseSession();
       if(s?.user){const meta=s.user.user_metadata||{};photo=photo||meta.avatar_url||meta.profile_photo_url||localStorage.getItem('sps-profile-photo-'+s.user.id)||'';name=name||meta.full_name||meta.name||s.user.email||'';}
       photo=photo||cached?.photo||'';name=name||cached?.name||'Profile';applyProfile(name,photo);try{localStorage.setItem('sps-nav-profile',JSON.stringify({name,photo}));}catch(_e){}
     }
   }catch(_e){}
 }).catch(()=>{});
 if(path!=='/'&&path!=='/index.html'&&!document.querySelector('a.sps-back-home,a.back[href="/"]')){
   const back=document.createElement('div');back.className='sps-back-home-wrap'+((path==='/shop-orders.html'||path==='/order-history.html')?' sps-back-home-solid':'');back.innerHTML='<a class="sps-back-home" href="/">← <span aria-hidden="true">⌂</span> Back to Home</a>';mount.appendChild(back);
 }
})();
