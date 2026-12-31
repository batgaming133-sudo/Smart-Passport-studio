(()=>{
 const mount=document.getElementById('spsGlobalNav');
 if(!mount)return;
 const path=location.pathname;
 const active=test=>test?' active':'';
 // Keep the Shopkeeper entry on the Home page navigation only.
 const shopkeeperLink=(path==='/'||path==='/index.html')
   ? '<a class="sps-shopkeeper-link" href="/shopkeeper-login.html">Shopkeeper</a>'
   : '';
 let cached=null;
 try{cached=JSON.parse(localStorage.getItem('sps-nav-profile')||'null');}catch(_e){}
 const nav=`<header class="sps-global-header"><div class="sps-global-inner">
 <a class="sps-global-brand" href="/"><span aria-hidden="true">📷</span><span>SMART PASSPORT <span class="brand-accent">STUDIO</span></span></a>
 <nav class="sps-global-links" aria-label="Main navigation">
 <a href="/" class="${active(path==='/')}">Home</a>
 <a href="/#studio">Studio</a>
 <a href="/profile.html" class="${active(path==='/profile.html')}">Profile</a>
 <a href="/feedback.html" class="${active(path==='/feedback.html')}">Feedback</a>
 ${shopkeeperLink}
 <select class="sps-language" id="spsNavLanguage" aria-label="Website language"><option value="en">English</option><option value="hi">हिंदी</option><option value="hinglish">Hinglish</option></select>
 <a href="/profile.html" class="sps-profile" aria-label="Open profile"><span class="sps-avatar" id="spsNavAvatar">P</span><span id="spsNavProfileText">Profile</span></a>
 <button type="button" id="spsNavLogout" style="display:none">Logout</button>
 </nav></div></header>`;
 mount.innerHTML=nav;
 const lang=document.getElementById('spsNavLanguage');
 try{const savedLang=localStorage.getItem('sps-site-language')||'en';lang.value=savedLang==='ur'?'en':savedLang;}catch(_e){}
 if(window.SPSI18N) window.SPSI18N.apply(lang.value);
 lang.addEventListener('change',()=>{try{localStorage.setItem('sps-site-language',lang.value);}catch(_e){}document.documentElement.lang=lang.value;window.SPSI18N?.apply(lang.value);});
 const nameEl=document.getElementById('spsNavProfileText');
 const avatarEl=document.getElementById('spsNavAvatar');
 function applyProfile(name,photo){if(name)nameEl.textContent=name;if(photo){const img=document.createElement('img');img.alt='';img.src=photo;avatarEl.replaceChildren(img);}}
 if(cached)applyProfile(cached.name,cached.photo);
 // Shopkeeper-only controls remain inside the Shopkeeper Dashboard; public navigation stays customer-focused.
 fetch('/api/shopkeeper/session',{cache:'no-store',signal:AbortSignal.timeout(2500)}).then(r=>r.ok?r.json():{authenticated:false}).then(async session=>{
   if(!session.authenticated)return;
   const logout=document.getElementById('spsNavLogout');
   logout.style.display='inline-flex';
   logout.addEventListener('click',async()=>{try{await fetch('/api/shopkeeper/logout',{method:'POST'});}finally{location.href='/shopkeeper-login.html';}});
   try{
     const r=await fetch('/api/shopkeeper/me',{cache:'no-store',signal:AbortSignal.timeout(2500)});
     const j=await r.json();
     if(r.ok&&j.shopkeeper){
       const p=j.shopkeeper;
       // The Shopkeeper and Home profile use the same user_profiles account record.
       applyProfile(p.full_name||p.username||cached?.name||'Profile',p.profile_photo_url||p.avatar_url||cached?.photo);
     }
   }catch(_e){}
 }).catch(()=>{});
 // A separate Back to Home control appears on every non-home page, including Shopkeeper pages.
 if(path!=='/'&&path!=='/index.html'&&!document.querySelector('a.sps-back-home,a.back[href="/"]')){
   const back=document.createElement('div');
   back.className='sps-back-home-wrap'+((path==='/shop-orders.html'||path==='/order-history.html')?' sps-back-home-solid':'');
   back.innerHTML='<a class="sps-back-home" href="/">← <span aria-hidden="true">⌂</span> Back to Home</a>';
   mount.appendChild(back);
 }
})();
