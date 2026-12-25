// Runs only in the packaged main app's local origin. Generated feature pages
// never receive this function or gain access to the app WebView.
(function(){
  if(window.__yhwhSurface)return;
  const original=new Map(), protectedElement=e=>e.closest('#ws-dialog,[data-workshop],script,style,head,iframe')||['HTML','BODY'].includes(e.tagName);
  let recipes=[],timer;
  const styles=new Set(('color background-color opacity display visibility font-size font-weight font-style text-align text-decoration letter-spacing line-height margin margin-top margin-right margin-bottom margin-left padding padding-top padding-right padding-bottom padding-left border-color border-width border-style border-radius width height max-width max-height min-width min-height gap order flex-grow flex-shrink flex-basis grid-template-columns align-items justify-content').split(' '));
  const safeStyle=(key,value)=>styles.has(key)&&typeof value==='string'&&value.length<=120&&!/[;{}\\@]|(?:url|expression|var)\s*\(/i.test(value);
  const get=(e,k)=>k==='text'?e.textContent:k==='description'?e.getAttribute('aria-label'):e.style.getPropertyValue(k);
  function put(e,k,v){
    if(k==='text'){if(e.childElementCount===0)e.textContent=v||'';return}
    if(k==='description'){if(v===null)e.removeAttribute('aria-label');else e.setAttribute('aria-label',v);return}
    if(!v)e.style.removeProperty(k);else e.style.setProperty(k,v);
  }
  function apply(){
    timer=null;
    // Match selectors against the app's own attributes, including when a recipe
    // selects the very aria label or inline style it changes. This synchronous
    // pass never yields a frame with the overlays removed.
    observer.disconnect();
    try{applyStored()}finally{observe()}
  }
  function applyStored(){
    for(const [e,props] of original){
      if(!e.isConnected)continue;
      for(const [k,h] of Object.entries(props)){
        const now=get(e,k);
        if(now===h.actual&&now!==h.base)put(e,k,h.base);
      }
    }
    original.clear();
    const wanted=new Map();
    for(const rule of recipes){
      let elements;try{elements=document.querySelectorAll(rule.selector)}catch{continue}
      let used=0;
      for(const e of elements){
        if(++used>400)break;
        if(protectedElement(e))continue;
        const props=wanted.get(e)||{};wanted.set(e,props);
        if(typeof rule.set.text==='string'&&!e.childElementCount&&!/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName))props.text=rule.set.text;
        if(typeof rule.set.description==='string')props.description=rule.set.description;
        for(const [k,v] of Object.entries(rule.set.style||{}))if(safeStyle(k,v))props[k]=v;
      }
    }
    for(const [e,desired] of wanted){
      const saved=original.get(e)||{};original.set(e,saved);
      for(const [k,v] of Object.entries(desired)){
        const now=get(e,k);
        const h=saved[k]||(saved[k]={base:now,actual:now});
        if(h.requested===v&&now===h.actual)continue;
        if(now!==h.actual)h.base=now;
        put(e,k,v);h.requested=v;h.actual=get(e,k);
      }
    }
  }
  const observer=new MutationObserver(()=>{if(recipes.length&&!timer)timer=setTimeout(apply,50)});
  function observe(){observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true})}
  observe();
  function selectPath(e){
    if(e.id)return '#'+CSS.escape(e.id);
    const pieces=[];
    while(e&&e!==document.body&&pieces.length<12){
      if(e.id){pieces.unshift('#'+CSS.escape(e.id));break}
      const name=e.localName;
      let index=1;
      for(let s=e.previousElementSibling;s;s=s.previousElementSibling)if(s.localName===name)index++;
      pieces.unshift(name+':nth-of-type('+index+')');e=e.parentElement;
    }
    return pieces.join(' > ');
  }
  function describe(labels){
    const result=[];
    for(const e of document.querySelectorAll('main,nav,header,section,article,button,input,select,textarea,canvas,table,a,svg,h1,h2,h3,h4,p,[id],[role]')){
      if(result.length>=150)break;
      if(protectedElement(e)||!e.getClientRects().length)continue;
      const r={type:e.localName,selector:selectPath(e)};
      if(e.getAttribute('role'))r.role=e.getAttribute('role').slice(0,60);
      if(labels&&!/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName))r.label=(e.getAttribute('aria-label')||(!e.childElementCount?e.textContent:'')||'').trim().slice(0,90);
      result.push(r);
    }
    return result;
  }
  Object.defineProperty(window,'__yhwhSurface',{value:Object.freeze({set:r=>{recipes=r;apply()},describe})});
})();

