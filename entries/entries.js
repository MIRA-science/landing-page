/* PROPOSALS AND USE CASES
   The lists of /proposals/ and of /use-cases/: the element with data-entries says which ("proposal" or
   "use_case"), and holds the page's lists and dialogs. An entry with a page of its own, written by hand
   (page_url), is listed apart on /proposals/ and not at all in the list of /use-cases/, whose written-up
   use cases are the page's own cards; links to such a use case go to its page.

   The lists live in the MIRA Supabase project. The key below is the project's publishable key,
   meant for browsers. Visitors can only read the *_shown views and use_case_map, and call the checked
   write functions; the database refuses everything else (see supabase/migrations/*_proposals.sql).
   Everything that comes from the database goes on the page as plain text, never as HTML. */
(function(){
  'use strict';
  const API='https://vcdkoqpvurrdheyxeduu.supabase.co';
  const KEY='sb_publishable_fYOCFVHuLxgQhh3YAOMTXA_HjA-0yjM';
  const LIBRARY_SESSION='sb-vcdkoqpvurrdheyxeduu-auth-token';  // the library's sign-in, kept by supabase-js
  const STATUS={idea:'Idea',experimenting:'Experimenting',in_use:'In use'};
  const KIND={record_type:'Record type',link:'Link',field:'Field',other:'Other'};
  // What a proposal holds, and how a use case's parts combine.
  const HOLDS=[['has_schema','Schema'],['has_tool','Tool'],['has_convention','Convention']];
  const COMPOSE={Sequence:'In order',Aspects:'All of these',Means:'Any one of these'};
  const COMMIT=/^[0-9a-f]{7,64}$/i;
  // How a row relates to the core: stored as pairs, adds, or differs; shown in that order as what the
  // proposal's schema uses from the core, adds, and changes.
  const STANDING={pairs:'Uses from the core',adds:'Adds',differs:'Changes'};
  const STANDING_SHORT={pairs:'Uses',adds:'Adds',differs:'Changes'};
  const STANDINGS=['pairs','adds','differs'];
  const ROW_TAB=STANDING;
  const ROW_COUNT={pairs:'used',adds:'added',differs:'changed'};
  const ROWS_SHOWN=8;
  const FAILED='The lists could not be loaded. Try again in a minute.';
  const GENERIC='Something went wrong. Try again in a minute.';
  const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const STORE={voter:'mira-proposals-voter',supported:'mira-proposals-supported',keys:'mira-proposals-keys',filters:'mira-entries-filters',expanded:'mira-entries-expanded'};
  // The stages listed, highest first; drafts are for members and are not listed. The filters start with
  // endorsed and proposed entries of every kind.
  const STAGES=[['endorsed','Endorsed'],['proposed','Proposed'],['rejected','Rejected'],['duplicate','Duplicate']];
  const STAGE_RANK=Object.fromEntries(STAGES.map(([k],i)=>[k,i]));
  const KINDS=[['schema','Schema','has_schema'],['tool','Tool','has_tool'],['convention','Convention','has_convention']];
  const DEFAULT_FILTERS={stage:['endorsed','proposed'],kind:KINDS.map(([k])=>k)};

  const $=id=>document.getElementById(id);
  const ROOT=document.querySelector('[data-entries]');
  if(!ROOT)return;
  const PAGE=ROOT.dataset.entries==='use_case'?'use_case':'proposal';
  const HOME={proposal:'/proposals/',use_case:'/use-cases/'};
  // Adds a listener when the element is on this page.
  const on=(id,type,fn)=>{const n=$(id);if(n)n.addEventListener(type,fn);};

  // Builds an element; strings among the children become text nodes, never HTML.
  function el(tag,attrs,...kids){
    const n=document.createElement(tag);
    for(const [k,v] of Object.entries(attrs||{})){
      if(v==null||v===false)continue;
      if(k==='class')n.className=v;
      else n.setAttribute(k,v===true?'':String(v));
    }
    for(const kid of kids.flat()){if(kid!=null&&kid!==false&&kid!=='')n.append(kid);}
    return n;
  }
  const str=v=>typeof v==='string'?v:(v==null?'':String(v));
  function say(target,text,kind){const m=typeof target==='string'?$(target):target;if(!m)return;m.textContent=text||'';m.className=m.className.replace(/\s*\b(err|ok)\b/g,'')+(kind?' '+kind:'');}
  function fmtDate(s){const d=new Date(s);return isNaN(d)?'':d.toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'});}
  const plural=(n,one,many)=>n+' '+(n===1?one:many);
  const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
  const icon=name=>$('tpl-'+name).content.firstElementChild.cloneNode(true);
  const valid=items=>(Array.isArray(items)?items:[]).filter(i=>i&&UUID.test(str(i.id)));
  // An entry's page, written by hand: a path on this site or an https:// address, or '' for none.
  const pageOf=x=>{const u=str(x&&x.page_url);return (u.startsWith('/')&&!u.startsWith('//'))||u.startsWith('https://')?u:'';};

  /* ---------- what this browser keeps ---------- */

  function readJSON(k,fallback){try{const v=JSON.parse(localStorage.getItem(k));return v==null?fallback:v;}catch(_){return fallback;}}
  function writeJSON(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(_){}}
  function newId(){
    if(window.crypto&&crypto.randomUUID)return crypto.randomUUID();
    const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
    const h=[...b].map(x=>x.toString(16).padStart(2,'0')).join('');
    return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
  }
  // A random id for thumbs up, made once per browser. When storage is blocked, it is kept in memory,
  // so that it stays the same for the rest of the visit.
  let voterId=null;
  function voter(){
    if(voterId)return voterId;
    let v=null;try{v=localStorage.getItem(STORE.voter);}catch(_){}
    if(!v||!UUID.test(v)){v=newId();try{localStorage.setItem(STORE.voter,v);}catch(_){}}
    voterId=v;
    return v;
  }
  // This browser's thumbs up: each entry's key, with the version it was given to. A list kept by the page
  // before versions holds keys only; those count for version 1.
  const supported=(()=>{
    const v=readJSON(STORE.supported,{}),m=new Map();
    if(Array.isArray(v))v.forEach(k=>{if(typeof k==='string')m.set(k,1);});
    else if(v&&typeof v==='object')for(const [k,n] of Object.entries(v))if(Number.isInteger(n)&&n>0)m.set(k,n);
    return m;
  })();
  // An entry's version and its thumbs up on earlier versions; lists read before versions existed have
  // neither, and count as version 1 with none.
  const versionOf=x=>Number.isInteger(x.version_no)&&x.version_no>0?x.version_no:1;
  const earlierOf=x=>Math.max(0,Math.floor(Number(x.earlier_support_count))||0);
  const editKeys=(()=>{const k=readJSON(STORE.keys,{});return k&&typeof k==='object'&&!Array.isArray(k)?k:{};})();

  // This browser's library sign-in (a member's, an admin's, or a non-member's), if it has not expired.
  function session(){
    try{
      const s=JSON.parse(localStorage.getItem(LIBRARY_SESSION));
      if(s&&typeof s.access_token==='string'&&Number(s.expires_at)*1000>Date.now()+60000)return s;
    }catch(_){}
    return null;
  }
  const sessionToken=()=>{const s=session();return s?s.access_token:null;};
  const myId=()=>{const s=session(),id=s&&s.user&&s.user.id;return typeof id==='string'&&UUID.test(id)?id:null;};
  // The edit keys this browser holds, the newest 100, so that a browser without a sign-in sees the
  // entries it added while they wait for review.
  const keyList=()=>Object.values(editKeys).filter(k=>typeof k==='string'&&k).slice(-100);

  /* ---------- the database ---------- */

  // Every request gives up after 10 seconds and ends in the same message as a failed one.
  const TIMEOUT=10000;
  // Reads and writes go with this browser's sign-in when it has one: members see the entries that are not
  // public yet, and what members add is theirs.
  async function api(path,opts){
    opts=opts||{};
    const token=sessionToken();
    const headers={apikey:KEY,Authorization:'Bearer '+(token||KEY),Accept:'application/json'};
    const post=opts.body!==undefined;
    if(post)headers['Content-Type']='application/json';
    const ctl=new AbortController();
    const timer=setTimeout(()=>ctl.abort(),TIMEOUT);
    let res,data=null;
    try{
      res=await fetch(API+'/rest/v1/'+path,{method:post?'POST':'GET',headers,body:post?JSON.stringify(opts.body):undefined,credentials:'omit',cache:'no-store',signal:ctl.signal});
      try{data=await res.json();}catch(_){}
      if(ctl.signal.aborted)throw new Error(GENERIC);
    }catch(_){throw new Error(GENERIC);}
    finally{clearTimeout(timer);}
    if(!res.ok){
      // The write functions' own refusals (code P0001) are written for visitors; anything else is not.
      const err=new Error(data&&data.code==='P0001'&&typeof data.message==='string'&&data.message?data.message:GENERIC);
      err.status=res.status;throw err;
    }
    return data;
  }
  const rpc=(name,body)=>api('rpc/'+name,{body:body||{}});
  // A list (proposals_shown, use_cases_shown, comments_shown): the view, or, for a browser without a
  // sign-in that holds edit keys, the function that adds the entries those keys open.
  function list(view,query){
    const keys=keyList();
    return !sessionToken()&&keys.length?api('rpc/'+view+'_for?'+query,{body:{p_keys:keys}}):api(view+'?'+query);
  }

  /* ---------- checks, the same as the database's ---------- */

  const EDGE=/^[ \t\r\n]+|[ \t\r\n]+$/g;
  const n0=n=>n.toLocaleString('en-US');
  function text(raw,label,max,required){
    const v=String(raw==null?'':raw).replace(EDGE,'');
    if(!v)return required?{error:'“'+label+'” is required.'}:{value:null};
    const n=[...v].length;
    if(n>max)return {error:'“'+label+'” can be at most '+n0(max)+' characters. This one has '+n0(n)+'.'};
    return {value:v};
  }
  // The spaces refused inside a link or an email address are the ones the database refuses whatever
  // its locale, the no-break space among them.
  const LINK=/^https:\/\/[^\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$/;
  const EMAIL=/^[^@\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+@[^@\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+\.[^@\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$/;
  function link(raw,label,required){
    const r=text(raw,label,500,required);
    if(r.error||!r.value)return r;
    if(!r.value.startsWith('https://'))return {error:'“'+label+'” must start with https://.'};
    if(!LINK.test(r.value))return {error:'“'+label+'” must be a single web address without spaces.'};
    return r;
  }
  function email(raw){
    const r=text(raw,'Your email',254,false);
    if(r.value&&!EMAIL.test(r.value))return {error:'“Your email” does not look like an email address.'};
    return r;
  }
  const status=v=>STATUS[v]?{value:v}:{error:'Choose a status.'};
  const firstError=checks=>{for(const c of Object.values(checks))if(c.error)return c.error;return '';};
  // A check's result, with the field to go to when it fails.
  const at=(id,r)=>r.error?{error:r.error,focus:$(id)}:r;

  /* ---------- state and loading ---------- */

  // The use cases whose parts this browser unfolded: kept in the browser, never in the address.
  const expanded=new Set((()=>{const v=readJSON(STORE.expanded,[]);return Array.isArray(v)?v.filter(k=>typeof k==='string'&&UUID.test(k)):[];})());
  const keepExpanded=()=>writeJSON(STORE.expanded,[...expanded]);

  // What stays as it was when the lists are drawn again: open entries, open comments, the rows
  // choice of each proposal, and the row tables shown in full. map: each use case's parts and coverage.
  const state={prop:[],uc:[],map:new Map(),admin:false,member:false,sponsored:new Set(),loaded:false,filters:null,forced:new Set(),open:new Set(),comments:new Set(),rowTab:new Map(),showAll:new Set()};

  // Left and right arrows, Home, and End move between the tabs of a tab list and choose the one they
  // reach; a tab that is turned off is passed over.
  function arrowKeys(list,choose){
    list.addEventListener('keydown',e=>{
      const tabs=[...list.querySelectorAll('[role="tab"]')].filter(t=>!t.hidden&&t.getAttribute('aria-disabled')!=='true');
      const i=tabs.indexOf(e.target);
      if(i<0)return;
      const j=e.key==='ArrowRight'?(i+1)%tabs.length:e.key==='ArrowLeft'?(i-1+tabs.length)%tabs.length:e.key==='Home'?0:e.key==='End'?tabs.length-1:-1;
      if(j<0)return;
      e.preventDefault();
      choose(tabs[j]);
      tabs[j].focus();
    });
  }

  function skeleton(){
    const rows=()=>Array.from({length:4},()=>el('li',{class:'skel','aria-hidden':'true'},el('span'),el('span'),el('span')));
    for(const name of ['prop','uc']){
      if(!$(name+'-list'))continue;
      $(name+'-list').replaceChildren(...rows());
      $(name+'-list').hidden=false;$(name+'-empty').hidden=true;
    }
  }

  async function load(){
    try{
      // Every listed stage is read; the filters choose among them on the page. Drafts are not listed.
      // /use-cases/ needs the proposals only to offer them in its form: endorsed and proposed ones.
      const LISTED='stage=in.(endorsed,proposed,rejected,duplicate)';
      const me=state.member?myId():null;
      const [prop,uc,map,mine]=await Promise.all([
        list('proposals_shown',PAGE==='proposal'?'select=*&'+LISTED+'&order=support_count.desc,created_at.desc'
          :'select=id,name,rows,page_url&stage=in.(proposed,endorsed)&order=name.asc'),
        PAGE==='use_case'?list('use_cases_shown','select=*&'+LISTED+'&order=support_count.desc,created_at.desc'):[],
        PAGE==='use_case'?api('use_case_map?select=id,level,composition_type,composed_of,covered,parts,parts_covered'):[],
        me?api('entry_sponsors?select=proposal_id,use_case_id&member_id=eq.'+me):[]
      ]);
      if(!Array.isArray(prop)||!Array.isArray(uc)||!Array.isArray(map)||!Array.isArray(mine))throw new Error(FAILED);
      state.sponsored=new Set(mine.map(r=>r.proposal_id?'proposal:'+r.proposal_id:'use_case:'+r.use_case_id));
      state.prop=valid(prop);
      state.uc=valid(uc);
      state.map=new Map(valid(map).map(m=>[m.id,m]));
      state.loaded=true;
      $('load-box').hidden=true;$('lists-wrap').hidden=false;$('lists-wrap').removeAttribute('aria-busy');
      say('lists-msg','');say('lists-status','');
      render();
      if(state.admin)await loadHidden();
      return true;
    }catch(_){
      if(state.loaded)say('lists-msg',FAILED,'err');
      else{
        $('load-msg').textContent=FAILED;
        $('retry').hidden=false;$('retry').disabled=false;
        $('load-box').hidden=false;$('lists-wrap').hidden=true;
      }
      return false;
    }
  }

  function render(){
    // When the keyboard is on an entry's control, the same control of the redrawn entry takes it back.
    const a=document.activeElement,was=a&&a.closest&&a.closest('.entry');
    const sel=was&&['.thumb','.disc','.seg-btn[aria-selected="true"]','.toggle'].find(s=>a.matches(s)||s==='.toggle');
    const key=was&&was.dataset.key;
    drawFilters();
    if(PAGE==='proposal'){
      const shown=state.prop.filter(passes).sort(byStage);
      fill('prop',shown.map(x=>entry('proposal',x)),null,state.prop.length);
    }else{
      const tree=useCaseTree();
      fill('uc',tree.items,tree.count,state.uc.filter(x=>!pageOf(x)).length);
      cardProposals();
    }
    for(const k of [...state.open]){const li=entryFor(k);if(li)setOpen(li,true);else state.open.delete(k);}
    for(const k of [...state.comments]){const li=entryFor(k);if(li&&state.open.has(k))openComments(li);else state.comments.delete(k);}
    const back=key&&entryFor(key),t=back&&back.querySelector(sel);
    if(t&&visible(t))t.focus({preventScroll:true});
  }

  // After a redraw the keyboard goes to the element given (or returned by the function given) when it is
  // on the page and visible, and otherwise to the chosen tab. While a dialog is open it stays there.
  const visible=n=>n.checkVisibility?n.checkVisibility():n.getClientRects().length>0;
  function settle(target){
    if(document.querySelector('dialog[open]'))return;
    const t=typeof target==='function'?target():target;
    const fallback=$(PAGE==='proposal'?'add-prop':'add-uc');
    (t&&t.isConnected&&visible(t)?t:fallback).focus();
  }
  // total: how many there are before the filters; when the filters leave none, the empty box says so.
  function fill(name,items,n,total){
    $(name+'-list').replaceChildren(...items);
    $(name+'-list').hidden=!items.length;
    const box=$(name+'-empty'),title=box.querySelector('.empty-title'),hint=box.querySelector('.empty-hint');
    box.hidden=items.length>0;
    if(!box.dataset.title)box.dataset.title=title.textContent;
    const filtered=!items.length&&total>0;
    title.textContent=filtered?'Nothing matches these filters.':box.dataset.title;
    if(hint)hint.hidden=filtered;
    if($('n-'+name))$('n-'+name).textContent=String(n==null?items.length:n);
  }

  /* ---------- filters and order ---------- */

  // The filters come from the address (?stage=…&kind=…), else from what this browser chose last on this
  // page, else the defaults. Each change goes back to both, the address keeping only what differs from
  // the defaults, so that a filtered view can be shared.
  function readFilters(){
    const pick=(list,allowed)=>{const ok=new Set(allowed);const v=(Array.isArray(list)?list:[]).filter(k=>ok.has(k));return [...new Set(v)];};
    const q=new URLSearchParams(location.search);
    const kept=readJSON(STORE.filters,{});
    const mine=kept&&typeof kept==='object'?kept[PAGE]:null;
    // An address that names any filter is a shared view: what it leaves out takes the defaults.
    const shared=q.has('stage')||q.has('kind');
    const from=(name,allowed)=>q.has(name)?pick(q.get(name).split(','),allowed)
      :!shared&&mine&&Array.isArray(mine[name])?pick(mine[name],allowed):DEFAULT_FILTERS[name].slice();
    return {stage:new Set(from('stage',STAGES.map(([k])=>k))),kind:new Set(from('kind',KINDS.map(([k])=>k)))};
  }
  // store: false when the filters come from a shared address, so that following a link leaves this
  // browser's own choice as it was.
  function keepFilters(store){
    const f=state.filters;
    if(store!==false){
      const all=readJSON(STORE.filters,{});
      const out=all&&typeof all==='object'&&!Array.isArray(all)?all:{};
      out[PAGE]={stage:[...f.stage],kind:[...f.kind]};
      writeJSON(STORE.filters,out);
    }
    const q=new URLSearchParams(location.search);
    for(const name of ['stage','kind']){
      const v=[...f[name]],d=DEFAULT_FILTERS[name];
      if(name==='kind'&&PAGE!=='proposal'){q.delete(name);continue;}
      if(v.length===d.length&&d.every(k=>f[name].has(k)))q.delete(name);else q.set(name,v.join(','));
    }
    // Commas stay commas: the values are fixed words, so nothing else needs escaping.
    const qs=q.toString().replace(/%2C/gi,',');
    history.replaceState(history.state,'',location.pathname+(qs?'?'+qs:'')+location.hash);
  }
  const kindsOf=x=>KINDS.filter(([,,col])=>x[col]===true).map(([k])=>k);
  // Whether an entry passes the filters: its stage is ticked and, for a proposal, one of its kinds is.
  // An entry someone was linked to shows whatever the filters say.
  function passes(x){
    if(state.forced.has(x.id))return true;
    if(!state.filters.stage.has(x.stage))return false;
    return PAGE!=='proposal'||kindsOf(x).some(k=>state.filters.kind.has(k));
  }
  // Highest stage first; within a stage, entries with a page of their own, then the most sponsors (members'
  // backing), then the most thumbs up, then the newest.
  function byStage(a,b){
    return (STAGE_RANK[a.stage]??9)-(STAGE_RANK[b.stage]??9)
      ||(pageOf(a)?0:1)-(pageOf(b)?0:1)
      ||(Number(b.sponsor_count)||0)-(Number(a.sponsor_count)||0)
      ||(Number(b.support_count)||0)-(Number(a.support_count)||0)
      ||str(b.created_at).localeCompare(str(a.created_at));
  }

  // The filter boxes, each with how many entries it would add: for a stage, among the kinds ticked; for a
  // kind, among the stages ticked.
  function drawFilters(){
    const box=$('filters');
    if(!box)return;
    const list=PAGE==='proposal'?state.prop:state.uc.filter(x=>!pageOf(x));
    const f=state.filters;
    const kindOk=x=>PAGE!=='proposal'||kindsOf(x).some(k=>f.kind.has(k));
    const group=(name,label,choices,count)=>{
      const id='f-'+name;
      return el('div',{class:'f-group',role:'group','aria-labelledby':id},
        el('span',{class:'f-label',id},label),
        choices.map(([k,l])=>{
          const input=el('input',{type:'checkbox',value:k,checked:f[name].has(k)});
          input.addEventListener('change',()=>{
            if(input.checked)f[name].add(k);else f[name].delete(k);
            state.forced.clear();
            say('lists-msg','');
            keepFilters();
            render();
            const again=$('filters').querySelector('[data-f="'+name+':'+k+'"] input');
            if(again)again.focus();
          });
          return el('label',{class:'f-chip','data-f':name+':'+k},input,el('span',{},l),el('span',{class:'count'},String(count(k))));
        }));
    };
    const groups=[];
    if(PAGE==='proposal')groups.push(group('kind','Holds',KINDS,k=>list.filter(x=>f.stage.has(x.stage)&&kindsOf(x).includes(k)).length));
    groups.push(group('stage','Stage',STAGES,k=>list.filter(x=>x.stage===k&&kindOk(x)).length));
    box.replaceChildren(...groups);
  }


  // The use cases under discussion as a tree: those without a page of their own that are no listed use
  // case's part at the top, each with its parts under it, in their order. A part with a page of its own
  // is a link to that page. A use case that is a part of several shows in full under the first one
  // drawn, and as a link under the others.
  const partsOf=id=>{const m=state.map.get(id);return (m&&Array.isArray(m.composed_of)?m.composed_of:[]).filter(c=>byId.has(c));};
  let byId=new Map();
  function useCaseTree(){
    byId=new Map(state.uc.map(x=>[x.id,x]));
    // The roots in stage order; parts stay in their own order, and only those that pass the filters show.
    // When the filters hide a use case, its parts that pass are listed at the top.
    const listed=state.uc.filter(x=>!pageOf(x)&&passes(x)).sort(byStage);
    const isPart=new Set();
    for(const x of listed)partsOf(x.id).forEach(c=>isPart.add(c));
    const placed=new Set();
    const ref=(href,title,note,cls)=>el('li',{class:'part-ref'},el('a',{class:cls,href},title),el('span',{class:'part-note'},note));
    const node=x=>{
      placed.add(x.id);
      const li=entry('use_case',x);
      const parts=partsOf(x.id);
      if(parts.length){
        const m=state.map.get(x.id)||{};
        const ul=el('ul',{class:'parts','aria-label':'Parts of '+str(x.title)});
        for(const c of parts){
          const cx=byId.get(c);
          if(!passes(cx))continue;
          ul.append(pageOf(cx)?ref(pageOf(cx),str(cx.title),cx.stage==='endorsed'?'Endorsed · its own page':'Its own page','out')
            :placed.has(c)?ref('#'+anchor('use_case',c),str(cx.title),'shown above','xref')
            :node(cx));
        }
        const shown=ul.children.length;
        if(shown){
          // The parts fold under their use case, folded at first; the page remembers which are open.
          const id='pt-'+anchor('use_case',x.id),open=expanded.has(x.id);
          ul.id=id;ul.hidden=!open;
          const b=el('button',{type:'button',class:'parts-toggle','aria-expanded':String(open),'aria-controls':id},
            icon('chev'),el('span',{},(COMPOSE[m.composition_type]||COMPOSE.Aspects)+': '+plural(shown,'part','parts')));
          b.addEventListener('click',()=>setParts(li,b.getAttribute('aria-expanded')!=='true'));
          li.append(b,ul);
        }
      }
      return li;
    };
    const items=listed.filter(x=>!isPart.has(x.id)).map(node);
    // Parts whose every parent is hidden from this visitor were drawn nowhere: list them at the top too.
    for(const x of listed)if(!placed.has(x.id))items.push(node(x));
    return {items,count:listed.length};
  }

  // The written-up use cases are the page's own cards (.uc-list), one link to each page: under each, the
  // proposals that cover it.
  function cardProposals(){
    document.querySelectorAll('.uc-props').forEach(n=>n.remove());
    for(const a of document.querySelectorAll('.uc-list .t a[href]')){
      const href=a.getAttribute('href');
      const props=state.uc.filter(x=>pageOf(x)===href).flatMap(x=>valid(x.proposals));
      if(!props.length)continue;
      const seen=new Set(),links=[];
      for(const e of props){
        if(seen.has(e.id))continue;
        seen.add(e.id);
        if(links.length)links.push(', ');
        links.push(el('a',{href:entryHref('proposal',e)},str(e.name)));
      }
      a.closest('li').append(el('p',{class:'uc-props'},(seen.size===1?'Proposal: ':'Proposals: '),...links));
    }
  }

  /* ---------- one entry: a row that opens ---------- */

  const anchor=(kind,id)=>(kind==='proposal'?'proposal-':'use-case-')+id;
  // Where a link to another entry goes: a use case with a page of its own, to that page; any other entry,
  // to its place in the list of its kind, on this page or on the other.
  const entryHref=(kind,i)=>kind==='use_case'&&pageOf(i)?pageOf(i):(kind===PAGE?'':HOME[kind])+'#'+anchor(kind,i.id);
  const entryFor=key=>document.querySelector('.entry[data-key="'+key+'"]');

  function entry(kind,x){
    const isProp=kind==='proposal';
    const key=kind+':'+x.id,a=anchor(kind,x.id);
    const [cls,txt]=isProp?proposalLabel(x):useCaseLabel(x);
    const label=txt?el('span',{class:'status status-'+cls,id:'st-'+a},txt):null;
    // What a proposal holds, as pills beside its name.
    const kinds=isProp?kindsOf(x):[];
    const pills=kinds.length?el('span',{class:'pills',id:'kd-'+a},KINDS.filter(([k])=>kinds.includes(k)).map(([,l])=>el('span',{class:'pill'},l))):null;
    const pv=publication(x);
    const vis=pv?el('span',{class:'vis vis-'+pv[0],id:'vs-'+a},pv[1]):null;
    const li=el('li',{class:'entry',id:a,'data-key':key});
    const toggle=el('button',{type:'button',class:'toggle','aria-expanded':'false','aria-controls':'dt-'+a,
        'aria-labelledby':'nm-'+a+(label?' st-'+a:'')+(vis?' vs-'+a:'')+(pills?' kd-'+a:''),'aria-describedby':'sm-'+a+' mt-'+a},
      el('span',{class:'lines'},
        el('span',{class:'l1'},
          el('span',{class:'name',id:'nm-'+a},str(isProp?x.name:x.title)),
          label,vis,pills),
        el('span',{class:'l2',id:'sm-'+a},str(isProp?x.purpose:x.goal)),
        meta(kind,x,'mt-'+a)),
      icon('chev'));
    toggle.addEventListener('click',()=>setOpen(li,toggle.getAttribute('aria-expanded')!=='true'));
    li.append(
      el('div',{class:'entry-head'},thumb(kind,x),el('h3',{class:'entry-h'},toggle)),
      el('p',{class:'msg entry-msg',role:'status'}),
      detail(kind,x,a));
    li._entry={kind,x,toggle,ctoggle:li.querySelector('.disc')};
    return li;
  }

  // The quiet label beside the name. A proposal: endorsed (into the core, or as an extension), or how
  // far along it is. A use case: endorsed, or a gap (how many of its parts are covered is in its third line).
  function proposalLabel(x){
    if(x.stage==='rejected')return ['rejected','Rejected'];
    if(x.stage==='duplicate')return ['duplicate','Duplicate'];
    if(x.stage==='endorsed')return ['endorsed',x.in_core===true?'In the core':x.in_core===false?'Endorsed extension':'Endorsed'];
    return STATUS[x.status]?[x.status,STATUS[x.status]]:['',''];
  }
  function useCaseLabel(x){
    if(x.stage==='rejected')return ['rejected','Rejected'];
    if(x.stage==='duplicate')return ['duplicate','Duplicate'];
    if(x.stage==='endorsed')return ['endorsed','Endorsed'];
    const m=state.map.get(x.id);
    return m&&!m.covered?['gap','Gap']:['',''];
  }
  const holds=x=>HOLDS.filter(([k])=>x[k]===true).map(([,l])=>l);
  // Whether the public sees the entry, for those who see more: not yet (it waits for review), or not its
  // latest changes. Visitors only ever see published versions, so they see no such label.
  function publication(x){
    const pub=Number.isInteger(x.published_version_no)?x.published_version_no:null;
    const inside=state.member||state.admin;
    if(pub==null)return ['internal',inside?'Members only':'Awaiting review'];
    if(versionOf(x)>pub)return ['pending',inside?'Changes not yet public':'Changes awaiting review'];
    return null;
  }

  // The third line: only the parts that exist.
  function meta(kind,x,id){
    const parts=[];
    const sp=Number(x.sponsor_count)||0;
    if(sp)parts.push(plural(sp,'sponsor','sponsors'));
    if(x.field)parts.push(str(x.field));
    if(kind==='proposal'){
      if(x.tool&&x.tool.name)parts.push('Tool: '+str(x.tool.name));
      const rows=valid(x.rows);
      for(const s of STANDINGS){const n=rows.filter(r=>r.standing===s).length;if(n)parts.push(n+' '+ROW_COUNT[s]);}
      const u=valid(x.use_cases).length;
      if(u)parts.push(plural(u,'use case','use cases'));
      if(pageOf(x))parts.push('Full description');
    }else{
      const m=state.map.get(x.id);
      if(m&&m.level==='Goal')parts.push('Goal');
      if(m&&m.composition_type==='Sequence')parts.push('Journey');
      const n=m?Number(m.parts)||0:0;
      if(n)parts.push((Number(m.parts_covered)||0)+' of '+plural(n,'part','parts')+' covered');
      const props=valid(x.proposals);
      if(props.length)parts.push('Covered by '+props.map(e=>str(e.name)).join(', '));
    }
    const c=Number(x.comment_count)||0;
    if(c)parts.push(plural(c,'comment','comments'));
    return el('span',{class:'l3',id},parts.map(p=>el('span',{},p)));
  }
  function refreshMeta(li){const old=li.querySelector('.l3');old.replaceWith(meta(li._entry.kind,li._entry.x,old.id));}

  // Shows or folds a use case's parts.
  function setParts(li,open){
    const b=li.querySelector(':scope > .parts-toggle'),ul=li.querySelector(':scope > .parts');
    if(!b||!ul)return;
    b.setAttribute('aria-expanded',String(open));ul.hidden=!open;
    const id=li._entry.x.id;
    if(open)expanded.add(id);else expanded.delete(id);
    keepExpanded();
  }
  // Unfolds the use cases an entry is a part of, so that it shows.
  function unfoldTo(li){
    for(let p=li.parentElement&&li.parentElement.closest('.entry');p;p=p.parentElement&&p.parentElement.closest('.entry'))setParts(p,true);
  }

  function setOpen(li,open){
    li._entry.toggle.setAttribute('aria-expanded',String(open));
    li.querySelector('.detail').hidden=!open;
    li.classList.toggle('open',open);
    if(open)state.open.add(li.dataset.key);else state.open.delete(li.dataset.key);
  }

  const part=(label,...kids)=>el('div',{class:'d-part'},label?el('h4',{class:'d-label'},label):null,...kids);

  function detail(kind,x,a){
    const d=el('div',{class:'detail',id:'dt-'+a,hidden:true});
    if(x.stage==='rejected'&&str(x.stage_reason))d.append(part('Why it was rejected',el('p',{class:'d-text'},str(x.stage_reason))));
    if(x.stage==='duplicate'){
      const list=kind==='proposal'?state.prop:state.uc,orig=list.find(o=>o.id===x.duplicate_of);
      d.append(part('A duplicate of',orig?el('p',{class:'d-text'},el('a',{class:'xref',href:entryHref(kind,orig)},str(kind==='proposal'?orig.name:orig.title)))
        :el('p',{class:'d-text d-none'},'An entry that is no longer listed.')));
    }
    if(kind==='proposal'){
      d.append(part(null,el('p',{class:'d-text'},str(x.purpose))));
      const facts=[['Holds',holds(x).join(', ')],['Tool',x.tool&&x.tool.name],['Also known as',x.also_known_as],
        ['Written as',x.written_as],['Branch',x.branch],['Commit',x.commit],['Version',x.version],
        ['Compared against',x.compared_against],['Who to talk to',x.contact]].filter(f=>f[1]).map(([k,v])=>[k,str(v)]);
      if(x.stage==='endorsed'&&x.in_core!=null)facts.unshift(['Endorsed',x.in_core?'Its schema goes into the core':'Its schema stays an endorsed extension']);
      for(const [k,u] of [['Repository',x.repository],['Pull request',x.pull_request]])
        if(str(u).startsWith('https://'))facts.push([k,el('a',{class:'out',href:str(u),target:'_blank',rel:'noopener noreferrer nofollow ugc'},str(u).slice(8))]);
      const links=linkList(x.links);
      if(links)facts.push(['Links',links]);
      if(facts.length)d.append(part(null,el('dl',{class:'facts'},facts.map(([k,v])=>el('div',{class:'fact'},el('dt',{},k),el('dd',{},v))))));
      // The mapping to the core: how it relates, when given, then the rows under one choice of three.
      const relation=x.core_relation?el('p',{class:'d-text'},str(x.core_relation)):null;
      const rows=rowsChoice(x,a);
      if(relation||rows)d.append(part('Mapping to the core',relation,rows));
      const ucs=refList(x.use_cases,'use_case','title');
      if(ucs)d.append(part('Use cases it serves',ucs));
      if(pageOf(x))d.append(part(null,el('p',{class:'d-text'},el('a',{class:'out',href:pageOf(x)},'Full description'))));
    }else{
      // Use cases from the adoption map may have no goal or gap of their own.
      if(str(x.goal))d.append(part('What they are trying to do',el('p',{class:'d-text'},str(x.goal))));
      if(str(x.gap))d.append(part('What is missing today',el('p',{class:'d-text'},str(x.gap))));
      const m=state.map.get(x.id),n=m?Number(m.parts)||0:0;
      const none=n?'No proposal covers it directly; its parts are listed under it.':'Nothing covers it yet.';
      d.append(part('Covered by',coveredBy(x.proposals)||el('p',{class:'d-text d-none'},none)));
      if(pageOf(x))d.append(part(null,el('p',{class:'d-text'},el('a',{class:'out',href:pageOf(x)},'Full description'))));
    }
    d.append(commentsPart(kind,x,a),foot(kind,x));
    return d;
  }

  // Links to other entries, on this page or on the other.
  function refList(items,kind,labelKey){
    const list=valid(items);
    if(!list.length)return null;
    return el('ul',{class:'refs'},list.map(i=>el('li',{},el('a',{class:'xref',href:entryHref(kind,i)},str(i[labelKey])))));
  }
  // A proposal's links: each label is the link, with the address's host beside it. Only an https://
  // address becomes a link.
  function linkList(links){
    const list=(Array.isArray(links)?links:[]).filter(k=>k&&str(k.url).startsWith('https://'));
    if(!list.length)return null;
    return el('ul',{class:'refs'},list.map(k=>{
      let host='';try{host=new URL(str(k.url)).host;}catch(_){}
      return el('li',{},el('a',{class:'out',href:str(k.url),target:'_blank',rel:'noopener noreferrer nofollow ugc'},str(k.label)||str(k.url)),
        host?el('span',{class:'host'},host):null);
    }));
  }
  // A use case's proposals, each followed by the rows of its schema the use case picked.
  function coveredBy(items){
    const list=valid(items);
    if(!list.length)return null;
    return el('ul',{class:'covered'},list.map(i=>{
      const rows=(Array.isArray(i.rows)?i.rows:[]).map(r=>str(r&&r.name)).filter(Boolean);
      return el('li',{},el('a',{class:'xref',href:entryHref('proposal',i)},str(i.name)),
        rows.length?el('span',{class:'picked'},rows.join(', ')):null);
    }));
  }

  // A proposal's rows: one choice of three (what its schema uses from the core, adds, and changes) over one table.
  function rowsChoice(x,a){
    const key='proposal:'+x.id;
    const by={adds:[],pairs:[],differs:[]};
    for(const r of valid(x.rows))if(by[r.standing])by[r.standing].push(r);
    const first=STANDINGS.find(s=>by[s].length);
    if(!first)return null;
    const list=el('div',{class:'seg',role:'tablist','aria-label':'Mapping to the core'});
    const panel=el('div',{class:'rpanel',role:'tabpanel',id:'rp-'+a});
    const tabs={};
    const show=s=>{
      state.rowTab.set(key,s);
      for(const [k,b] of Object.entries(tabs)){const on=k===s;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;}
      panel.setAttribute('aria-labelledby',tabs[s].id);
      panel.replaceChildren(...rowTable(by[s],s,key));
    };
    for(const s of STANDINGS){
      const n=by[s].length;
      const b=el('button',{type:'button',role:'tab',class:'seg-btn',id:'rt-'+s+'-'+a,'aria-controls':'rp-'+a,'aria-selected':'false',
        tabindex:'-1','aria-disabled':n?null:'true'},ROW_TAB[s],el('span',{class:'count'},String(n)));
      b.addEventListener('click',()=>{if(n)show(s);});
      tabs[s]=b;list.append(b);
    }
    arrowKeys(list,b=>b.click());
    const kept=state.rowTab.get(key);
    show(kept&&by[kept]&&by[kept].length?kept:first);
    return [list,panel];
  }
  function rowTable(list,s,key){
    const term=s!=='adds';
    const shown=state.showAll.has(key+'|'+s)?list:list.slice(0,ROWS_SHOWN);
    const table=el('table',{class:'rtable'},
      el('thead',{},el('tr',{},
        el('th',{scope:'col',class:'c-name'},'Name'),el('th',{scope:'col',class:'c-kind'},'Kind'),
        term?el('th',{scope:'col',class:'c-term'},'Core term'):null,el('th',{scope:'col',class:'c-note'},'Note'))),
      el('tbody',{},shown.map(r=>el('tr',{},
        el('td',{class:'c-name'},str(r.name)),
        el('td',{class:'c-kind'},KIND[r.kind]||''),
        term?el('td',{class:'c-term'},str(r.core_term)):null,
        el('td',{class:'c-note'},r.note?el('span',{class:'note'},str(r.note)):null,neededBy(r))))));
    if(shown.length===list.length)return [table];
    const more=el('button',{type:'button',class:'act show-all'},'Show all '+list.length);
    more.addEventListener('click',()=>{
      state.showAll.add(key+'|'+s);
      const holder=table.parentNode;
      holder.replaceChildren(...rowTable(list,s,key));
      const tr=holder.querySelectorAll('tbody tr')[shown.length];
      if(tr){tr.tabIndex=-1;tr.focus();}
    });
    return [table,more];
  }
  function neededBy(r){
    const l=refList(r.use_cases,'use_case','title');
    return l?el('div',{class:'uses'},el('span',{class:'uses-label'},'Needed by'),l):null;
  }

  // The version, when the entry has been edited, and the thumbs up given to earlier versions.
  function versionText(x){
    const v=versionOf(x),n=earlierOf(x),parts=[];
    if(v>1){parts.push('Version '+v);if(fmtDate(x.updated_at))parts.push('edited '+fmtDate(x.updated_at));}
    if(n)parts.push(n===1?'1 thumbs up on an earlier version':n+' thumbs up on earlier versions');
    return parts.join(' · ');
  }
  function foot(kind,x){
    const key=kind+':'+x.id;
    const f=el('div',{class:'d-foot'},el('span',{class:'by'},'Added by '+str(x.author_name)+(fmtDate(x.created_at)?' · '+fmtDate(x.created_at):'')),
      el('span',{class:'ver'},versionText(x)));
    if(state.admin||editKeys[key]){
      const ed=el('button',{type:'button',class:'act'},'Edit');
      ed.addEventListener('click',()=>kind==='proposal'?openProposal(x):openUseCase(x));
      f.append(ed);
    }
    if(state.member&&x.stage==='proposed')f.append(sponsorButton(kind,x));
    if(state.admin&&x.stage!=='draft'){
      const pub=Number.isInteger(x.published_version_no)?x.published_version_no:null;
      const behind=pub!=null&&versionOf(x)>pub;
      if(pub==null||behind)f.append(publishButton(kind,x,true,behind?'Publish changes':'Publish'));
      if(pub!=null&&x.stage!=='endorsed')f.append(publishButton(kind,x,false,'Unpublish'));
    }
    if(state.admin){
      const hd=el('button',{type:'button',class:'act act-danger'},'Hide');
      hd.addEventListener('click',()=>{
        const li=hd.closest('.entry'),near=li.nextElementSibling||li.previousElementSibling,nearKey=near&&near.dataset.key;
        setHidden(kind,x.id,true,hd,li.querySelector('.entry-msg'),()=>{const n=nearKey&&entryFor(nearKey);return n&&n._entry.toggle;});
      });
      f.append(hd);
    }
    return f;
  }

  // Members back a proposed entry they want the group to endorse; the entry's owner cannot.
  function sponsorButton(kind,x){
    const key=kind+':'+x.id;
    const b=el('button',{type:'button',class:'act sponsor'});
    const show=()=>{
      const on=state.sponsored.has(key);
      b.setAttribute('aria-pressed',String(on));
      b.textContent=on?'Sponsored':'Sponsor';
      b.title=on?'Stop sponsoring it':'Back it as a member, toward endorsing it';
    };
    show();
    b.addEventListener('click',async()=>{
      const li=b.closest('.entry'),msg=li.querySelector('.entry-msg');
      const on=!state.sponsored.has(key);
      b.disabled=true;say(msg,'');
      try{
        const r=await rpc('sponsor_entry',{p_kind:kind,p_id:x.id,p_on:on});
        if(on)state.sponsored.add(key);else state.sponsored.delete(key);
        x.sponsor_count=Number(r&&r.sponsor_count)||0;
        show();refreshMeta(li);
      }catch(e){say(msg,e.message,'err');}
      b.disabled=false;
    });
    return b;
  }

  // Admins publish an entry's current version for everyone, or make it members-only again.
  function publishButton(kind,x,on,label){
    const b=el('button',{type:'button',class:'act'},label);
    b.addEventListener('click',async()=>{
      const li=b.closest('.entry'),msg=li.querySelector('.entry-msg'),key=li.dataset.key;
      b.disabled=true;say(msg,'');clearMessages();
      try{await rpc('set_entry_published',{p_kind:kind,p_id:x.id,p_published:on});}
      catch(e){say(msg,e.message,'err');b.disabled=false;return;}
      await load();
      say(PAGE==='proposal'?'prop-msg':'uc-msg',on?'Published: everyone sees this version now.':'Unpublished: only members see it now.','ok');
      settle(()=>{const e=entryFor(key);return e&&e._entry.toggle;});
    });
    return b;
  }

  /* ---------- thumbs up ---------- */

  function thumb(kind,x){
    const key=kind+':'+x.id;
    const b=el('button',{type:'button',class:'thumb','aria-describedby':'nm-'+anchor(kind,x.id)});
    b.append(icon('thumb'),el('span',{class:'n'}));
    // Pressed only when this browser's thumbs up is on the current version. One on an earlier version
    // moves to the current version with the next click.
    const show=()=>{
      const on=supported.get(key)===versionOf(x),n=Number(x.support_count)||0;
      b.setAttribute('aria-pressed',String(on));
      b.setAttribute('aria-label','Thumbs up ('+n+')');
      b.title=on?'Take back your thumbs up':'Give a thumbs up';
      b.querySelector('.n').textContent=String(n);
    };
    show();
    b.addEventListener('click',async()=>{
      const msg=b.closest('.entry').querySelector('.entry-msg');
      const on=supported.get(key)!==versionOf(x);
      b.disabled=true;say(msg,'');
      try{
        const r=await rpc('set_entry_support',{p_voter:voter(),p_on:on,[kind==='proposal'?'p_proposal_id':'p_use_case_id']:x.id});
        if(r&&Number.isInteger(r.version_no)&&r.version_no>0)x.version_no=r.version_no;
        if(r&&r.earlier_support_count!=null)x.earlier_support_count=r.earlier_support_count;
        if(r&&r.supported)supported.set(key,versionOf(x));else supported.delete(key);
        writeJSON(STORE.supported,Object.fromEntries(supported));
        x.support_count=Number(r&&r.support_count)||0;
        show();
        const ver=b.closest('.entry').querySelector('.d-foot .ver');
        if(ver)ver.textContent=versionText(x);
      }catch(e){say(msg,e.message,'err');}
      b.disabled=false;
    });
    return b;
  }

  /* ---------- comments ---------- */

  // A spam-trap field: never seen, never reached with the keyboard, and left out for screen readers.
  function trapField(){
    return el('div',{class:'hp','aria-hidden':'true',inert:true},
      el('input',{type:'text',name:'trap',tabindex:'-1',autocomplete:'off','aria-hidden':'true'}));
  }

  // Entries whose comment is being saved, so that an entry drawn again meanwhile cannot start a second one.
  const commentSaving=new Set();

  function commentsPart(kind,x,a){
    const box=commentsBox(kind,x,'cm-'+a);
    const b=el('button',{type:'button',class:'disc','aria-expanded':'false','aria-controls':'cm-'+a},
      el('span',{},'Comments'),el('span',{class:'count'},String(Number(x.comment_count)||0)),icon('chev'));
    b.addEventListener('click',()=>{const li=b.closest('.entry');if(box.hidden)openComments(li);else closeComments(li);});
    return el('div',{class:'d-part'},b,box);
  }

  function commentsBox(kind,x,id){
    const key=kind+':'+x.id;
    const box=el('div',{class:'comments',id,hidden:true});
    const form=el('form',{class:'c-form',novalidate:true});
    const trap=trapField();
    const name=el('input',{type:'text',autocomplete:'name'});
    const body=el('textarea',{rows:'3'});
    const msg=el('p',{class:'msg',role:'status'});
    const go=el('button',{type:'submit',class:'btn btn-ghost btn-sm',disabled:commentSaving.has(key)},'Add comment');
    form.append(trap,el('label',{class:'field'},el('span',{},'Your name'),name),el('label',{class:'field'},el('span',{},'Comment'),body),msg,go);
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if(commentSaving.has(key))return;
      const checks={name:text(name.value,'Your name',120,true),body:text(body.value,'Comment',2000,true)};
      const err=firstError(checks);
      if(err){say(msg,err,'err');return;}
      commentSaving.add(key);go.disabled=true;say(msg,'');
      let failed=null;
      try{
        await rpc('add_entry_comment',{p_body:checks.body.value,p_author_name:checks.name.value,[kind==='proposal'?'p_proposal_id':'p_use_case_id']:x.id,p_trap:trap.querySelector('input').value});
        body.value='';
      }catch(er){failed=er.message;}
      commentSaving.delete(key);
      go.disabled=false;
      const cur=entryFor(key);
      const curForm=cur&&cur.querySelector('.c-form');
      if(curForm&&curForm!==form)curForm.querySelector('button[type=submit]').disabled=false;
      if(failed){say(curForm?curForm.querySelector('.msg'):msg,failed,'err');return;}
      if(cur)await loadComments(cur);
    });
    box.append(el('ul',{class:'comment-list'}),el('p',{class:'c-none',hidden:true},'Nobody has commented.'),el('p',{class:'msg c-load',role:'status'}),form);
    return box;
  }

  function openComments(li){
    li.querySelector('.comments').hidden=false;
    li._entry.ctoggle.setAttribute('aria-expanded','true');
    state.comments.add(li.dataset.key);
    loadComments(li);
  }
  function closeComments(li){
    li.querySelector('.comments').hidden=true;
    li._entry.ctoggle.setAttribute('aria-expanded','false');
    state.comments.delete(li.dataset.key);
  }

  async function loadComments(li){
    const {kind,x,ctoggle}=li._entry;
    const box=li.querySelector('.comments');
    const load=box.querySelector('.c-load');
    say(load,'');
    try{
      const rows=await list('comments_shown','select=*&'+(kind==='proposal'?'proposal_id':'use_case_id')+'=eq.'+encodeURIComponent(x.id)+'&order=created_at.asc');
      if(!Array.isArray(rows))throw new Error();
      box.querySelector('.comment-list').replaceChildren(...rows.filter(r=>r&&UUID.test(str(r.id))).map(commentItem));
      box.querySelector('.c-none').hidden=rows.length>0;
      x.comment_count=rows.length;
      ctoggle.querySelector('.count').textContent=String(rows.length);
      refreshMeta(li);
    }catch(_){say(load,'The comments could not be loaded. Try again in a minute.','err');}
  }

  function commentItem(cm){
    const by=el('p',{class:'c-by'},el('span',{},str(cm.author_name)+(fmtDate(cm.created_at)?' · '+fmtDate(cm.created_at):'')));
    const li=el('li',{class:'comment'},el('p',{class:'c-body'},str(cm.body)),by);
    if(state.admin){
      const ed=el('button',{type:'button',class:'act'},'Edit');
      ed.addEventListener('click',()=>openComment(cm,li));
      const hd=el('button',{type:'button',class:'act act-danger'},'Hide');
      hd.addEventListener('click',()=>{
        const key=li.closest('.entry').dataset.key;
        setHidden('comment',cm.id,true,hd,li.closest('.comments').querySelector('.c-load'),()=>{const e=entryFor(key);return e&&e._entry.ctoggle;});
      });
      by.append(ed,hd);
    }
    return li;
  }

  /* ---------- links to entries ---------- */

  // A link to an entry (#proposal-…, #use-case-…) opens the entry and scrolls to it. One to an entry of
  // the other kind goes to the other page; one to a use case with a page of its own goes to that page.
  function goTo(hash,how){
    let id='';
    try{id=decodeURIComponent(String(hash||'').replace(/^#/,''));}catch(_){return false;}
    const m=/^(proposal|use-case)-(.+)$/.exec(id);
    if(!m||!UUID.test(m[2]))return false;
    const kind=m[1]==='proposal'?'proposal':'use_case';
    if(kind!==PAGE){location.replace(HOME[kind]+'#'+id);return true;}
    let li=document.getElementById(id);
    if(!li||!li.classList.contains('entry')){
      const x=(PAGE==='proposal'?state.prop:state.uc).find(u=>u.id===m[2]);
      if(x&&PAGE==='use_case'&&pageOf(x)){location.replace(pageOf(x));return true;}
      if(!x)return false;
      // Linked to, but hidden by the filters: it shows anyway, and the page says why.
      state.forced.add(x.id);
      render();
      say('lists-msg','The filters hide this entry; it shows because a link led to it.','ok');
      li=document.getElementById(id);
      if(!li)return false;
    }
    unfoldTo(li);
    setOpen(li,true);
    li.scrollIntoView({block:'start',behavior:how==='load'||reduced()?'instant':'smooth'});
    if(how!=='load')li._entry.toggle.focus({preventScroll:true});
    li.classList.add('flash');
    setTimeout(()=>li.classList.remove('flash'),1600);
    return true;
  }
  document.addEventListener('click',e=>{
    const a=e.target.closest&&e.target.closest('a.xref');
    if(!a||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
    // Only a link to this page is handled here; one to another page is followed.
    const u=new URL(a.href);
    if(u.origin!==location.origin||u.pathname!==location.pathname||!u.hash)return;
    const h=u.hash;
    let id='';try{id=decodeURIComponent(h.slice(1));}catch(_){return;}
    if(!document.getElementById(id))return;
    e.preventDefault();
    if(location.hash!==h)history.pushState(null,'',h);
    goTo(h,'click');
  });
  addEventListener('hashchange',()=>goTo(location.hash,'nav'));
  addEventListener('popstate',()=>goTo(location.hash,'nav'));

  /* ---------- adding and editing ---------- */

  // Each dialog remembers what it was opened for. A save takes that before it waits for the database,
  // so a slow answer closes only the dialog it came from and reports its own kind of save. While a
  // save runs, the dialog's button stays off, even if the dialog is closed and opened again.
  const dialogs={
    prop:{box:$('prop-dlg'),go:$('prop-go'),msg:'prop-form-msg',out:'prop-msg',opened:0,busy:false,entry:null},
    uc:{box:$('uc-dlg'),go:$('uc-go'),msg:'uc-form-msg',out:'uc-msg',opened:0,busy:false,entry:null},
    cm:{box:$('cm-dlg'),go:$('cm-go'),msg:'cm-form-msg',out:'lists-msg',opened:0,busy:false,entry:null}
  };
  document.querySelectorAll('dialog [data-close]').forEach(b=>b.addEventListener('click',()=>b.closest('dialog').close()));

  function openDialog(d,entry,focus){
    d.opened++;d.entry=entry||null;
    d.go.disabled=d.busy;
    say(d.msg,d.busy?'The last save is still running.':'');
    d.box.querySelectorAll('[aria-invalid]').forEach(f=>f.removeAttribute('aria-invalid'));
    clearMessages();
    d.box.showModal();focus.focus();
  }

  // One save from dialog d: work(entry) talks to the database, then done(entry, result) updates the page.
  async function save(d,work,done){
    if(d.busy)return;
    const ticket=d.opened,entry=d.entry;
    const mine=()=>d.opened===ticket&&d.box.open;
    d.busy=true;d.go.disabled=true;say(d.msg,'');
    let result;
    try{result=await work(entry);}
    catch(er){
      d.busy=false;d.go.disabled=false;
      if(mine())say(d.msg,er.message,'err');
      else{if(d.box.open)say(d.msg,'');say(d.out,er.message,'err');}
      return;
    }
    d.busy=false;d.go.disabled=false;
    if(mine())d.box.close();
    else if(d.box.open)say(d.msg,'');
    await done(entry,result);
  }

  // A refused field: its section (and row) opens by itself, and the field takes the focus.
  function reveal(f){
    for(let n=f.parentElement;n;n=n.parentElement){
      if(n.tagName==='DETAILS')n.open=true;
      else if(n.classList.contains('r-item'))openRow(n,true);
    }
  }
  function refuse(d,c){
    say(d.msg,c.error,'err');
    if(!c.focus)return;
    reveal(c.focus);
    c.focus.setAttribute('aria-invalid','true');
    c.focus.focus();
  }
  const closeSections=form=>form.querySelectorAll('details').forEach(s=>{s.open=false;});

  // The count beside each closed section: filled fields, links, rows, or proposals picked.
  function filled(ids){return ids.filter(id=>{const f=$(id);return f&&!f.closest('[hidden]')&&f.value.trim();}).length;}
  function setCount(id,n){if($(id))$(id).textContent=n?String(n):'';}
  function counts(){
    if($('prop-form')){
      setCount('x-n-details',filled(['x-aka','x-field','x-version','x-compared','x-relation','x-contact','x-email']));
      setCount('x-n-schema',filled(['x-written','x-repository','x-branch','x-commit','x-pull-request']));
      setCount('x-n-links',$('x-links').children.length);
      setCount('x-n-rows',$('x-rows').children.length);
    }
    if($('uc-form')){
      setCount('u-n-picks',$('u-picks').querySelectorAll('.pick-prop:checked').length);
      setCount('u-n-details',filled(['u-field','u-email']));
    }
  }
  for(const f of [$('prop-form'),$('uc-form')].filter(Boolean)){
    f.addEventListener('input',e=>{if(e.target.removeAttribute)e.target.removeAttribute('aria-invalid');counts();});
    f.addEventListener('change',counts);
  }

  /* ---------- the links and rows of a proposal ---------- */

  const MAX_LINKS=8,MAX_ROWS=100;
  const choices=map=>[el('option',{value:''},'Choose one'),...Object.entries(map).map(([v,l])=>el('option',{value:v},l))];
  let rowSeq=0;

  // Numbers the rows as the form shows them, names each control by its row, and turns off what cannot
  // be used.
  function renumber(){
    const rows=[...$('x-rows').children];
    rows.forEach((li,i)=>{
      const n=i+1;
      li.querySelector('.r-num').textContent=String(n);
      li.querySelector('.r-edit').setAttribute('aria-label','Edit row '+n);
      li.querySelector('.r-rm').setAttribute('aria-label','Remove row '+n);
      li.querySelector('[data-move="-1"]').setAttribute('aria-label','Move row '+n+' up');
      li.querySelector('[data-move="1"]').setAttribute('aria-label','Move row '+n+' down');
      li.querySelector('[data-move="-1"]').disabled=i===0;
      li.querySelector('[data-move="1"]').disabled=i===rows.length-1;
    });
    [...$('x-links').children].forEach((li,i)=>li.querySelector('.l-rm').setAttribute('aria-label','Remove link '+(i+1)));
    $('x-add-link').hidden=$('x-links').children.length>=MAX_LINKS;
    $('x-add-row').disabled=rows.length>=MAX_ROWS;
    rowLayout();
    counts();
  }

  // The Rows section: with rows, the list comes first, then "Add a row" and "Paste rows", and the paste
  // box shows only once "Paste rows" opens it; without rows, the paste box shows, with "Add a row" beside
  // "Add these rows".
  let pasteOpen=false;
  function rowLayout(){
    const has=$('x-rows').children.length>0;
    const add=$('x-add-row'),home=has?$('x-row-actions'):$('x-paste-actions');
    if(add.parentNode!==home){if(has)home.prepend(add);else home.append(add);}
    $('x-row-actions').hidden=!has;
    $('x-paste-box').hidden=has&&!pasteOpen;
    $('x-paste-open').setAttribute('aria-expanded',String(!$('x-paste-box').hidden));
  }
  on('x-paste-open','click',()=>{
    pasteOpen=$('x-paste-box').hidden;
    rowLayout();
    if(pasteOpen)$('x-paste').focus();
  });

  function linkEditor(k){
    const li=el('li',{class:'l-item'});
    const label=el('input',{type:'text',class:'l-label',autocomplete:'off'});
    const url=el('input',{type:'url',class:'l-url',inputmode:'url',autocomplete:'off',placeholder:'https://'});
    label.value=str(k&&k.label);url.value=str(k&&k.url);
    const rm=el('button',{type:'button',class:'act act-danger l-rm'},'Remove');
    rm.addEventListener('click',()=>removeItem(li,$('x-add-link')));
    li.append(el('label',{class:'field'},el('span',{},'Label'),label),el('label',{class:'field'},el('span',{},'Address'),url),rm);
    return li;
  }

  // A row shows as one line (name, kind, standing, core term); Edit opens its fields, one row at a time.
  function rowEditor(r){
    const li=el('li',{class:'r-item','data-id':r&&UUID.test(str(r.id))?r.id:null});
    const name=el('input',{type:'text',class:'r-name',autocomplete:'off'});
    const kind=el('select',{class:'r-kind'},choices(KIND));
    const standing=el('select',{class:'r-standing'},choices(STANDING));
    const term=el('input',{type:'text',class:'r-term',autocomplete:'off'});
    const note=el('textarea',{class:'r-note',rows:'2'});
    name.value=str(r&&r.name);
    kind.value=r&&KIND[r.kind]?r.kind:'';
    standing.value=r&&STANDING[r.standing]?r.standing:'';
    term.value=str(r&&r.core_term);note.value=str(r&&r.note);
    const fid='x-row-'+(++rowSeq);
    const edit=el('button',{type:'button',class:'act r-edit','aria-expanded':'false','aria-controls':fid},'Edit');
    const up=el('button',{type:'button',class:'icon-btn r-up','data-move':'-1',title:'Move up'},icon('chev'));
    const down=el('button',{type:'button',class:'icon-btn r-down','data-move':'1',title:'Move down'},icon('chev'));
    const rm=el('button',{type:'button',class:'act act-danger r-rm'},'Remove');
    edit.addEventListener('click',()=>openRow(li,edit.getAttribute('aria-expanded')!=='true'));
    up.addEventListener('click',()=>moveRow(li,-1,up));
    down.addEventListener('click',()=>moveRow(li,1,down));
    rm.addEventListener('click',()=>removeItem(li,$('x-add-row')));
    const optional=t=>el('span',{},t+' ',el('em',{},'(optional)'));
    li.append(
      el('div',{class:'r-sum'},el('span',{class:'r-num'}),el('span',{class:'r-text'}),el('span',{class:'r-btns'},edit,up,down,rm)),
      el('div',{class:'r-fields',id:fid,hidden:true},
        el('div',{class:'r-grid'},
          el('label',{class:'field'},el('span',{},'Name'),name),
          el('label',{class:'field'},el('span',{},'Kind'),kind),
          el('label',{class:'field'},el('span',{},'How it relates'),standing)),
        el('div',{class:'r-grid2'},
          el('label',{class:'field'},optional('Core term'),term),
          el('label',{class:'field'},optional('Note'),note))));
    for(const f of [name,kind,standing,term])f.addEventListener('input',()=>summarize(li));
    for(const f of [kind,standing])f.addEventListener('change',()=>summarize(li));
    summarize(li);
    return li;
  }
  function summarize(li){
    const q=s=>li.querySelector(s);
    const n=q('.r-name').value.trim();
    const bits=[KIND[q('.r-kind').value],STANDING_SHORT[q('.r-standing').value],q('.r-term').value.trim()].filter(Boolean);
    q('.r-text').replaceChildren(...[el('span',{class:n?'rn':'rn none'},n||'New row'),bits.length?el('span',{class:'rm'},bits.join(' · ')):null].filter(Boolean));
  }
  function openRow(li,open){
    if(open)[...$('x-rows').children].forEach(o=>{if(o!==li&&o.classList.contains('editing'))openRow(o,false);});
    li.querySelector('.r-fields').hidden=!open;
    li.querySelector('.r-edit').setAttribute('aria-expanded',String(open));
    li.classList.toggle('editing',open);
  }

  // Moving a row keeps the keyboard on the same button, or on the other one at either end.
  function moveRow(li,dir,btn){
    const sib=dir<0?li.previousElementSibling:li.nextElementSibling;
    if(!sib)return;
    li.parentNode.insertBefore(dir<0?li:sib,dir<0?sib:li);
    renumber();
    (btn.disabled?li.querySelector('[data-move="'+(-dir)+'"]'):btn).focus();
    say('x-ed-status','Moved to row '+li.querySelector('.r-num').textContent+'.');
  }
  // Removing a link or a row moves the keyboard to the next one, or to the button that adds one.
  function removeItem(li,fallback){
    const next=li.nextElementSibling||li.previousElementSibling;
    li.remove();renumber();
    const f=next&&(next.querySelector('.r-edit')||next.querySelector('input'));
    (f||fallback).focus();
  }

  on('x-add-link','click',()=>{
    if($('x-links').children.length>=MAX_LINKS)return;
    const li=linkEditor(null);$('x-links').append(li);renumber();li.querySelector('input').focus();
  });
  on('x-add-row','click',()=>{
    if($('x-rows').children.length>=MAX_ROWS)return;
    const li=rowEditor(null);$('x-rows').append(li);renumber();openRow(li,true);li.querySelector('.r-name').focus();
  });

  // Pasting rows: one per line, as name | kind | uses, adds, or changes | core term | note. A kind may be
  // written as its label, its plural, or its stored value, in any case; how a row relates to the core as
  // its label or stored value, or as uses, used, use, adds, added, addition, changes, changed, change, or
  // difference, their plurals, and the words this page took before (pairs with, match, differs from). Parts past the fifth stay in the note. A
  // line without a name, or with a kind or standing that is not one of these, is not read and stays in
  // the box.
  const WORDS=map=>Object.fromEntries(Object.entries(map).flatMap(([v,l])=>[[v,v],[l.toLowerCase(),v]]));
  const KIND_WORDS={...WORDS(KIND),'record types':'record_type',links:'link',fields:'field',others:'other'};
  const STANDING_WORDS={...WORDS(STANDING),
    uses:'pairs',used:'pairs',use:'pairs','pairs with':'pairs',match:'pairs',matches:'pairs',
    added:'adds',addition:'adds',additions:'adds',
    changes:'differs',changed:'differs',change:'differs',difference:'differs',differences:'differs','differs from':'differs'};
  const word=s=>s.trim().toLowerCase().replace(/\s+/g,' ');
  function pastedRow(line){
    const parts=line.split('|').map(p=>p.trim());
    if(!parts[0])return null;
    const kind=parts[1]?KIND_WORDS[word(parts[1])]:'';
    const standing=parts[2]?STANDING_WORDS[word(parts[2])]:'';
    if(kind===undefined||standing===undefined)return null;
    return {name:parts[0],kind,standing,core_term:parts[3]||'',note:parts.slice(4).join(' | ')};
  }
  on('x-paste-go','click',()=>{
    const bad=[],full=[],keep=[];let added=0;
    $('x-paste').value.split(/\r?\n/).forEach((line,i)=>{
      if(!line.trim())return;
      const r=pastedRow(line);
      if(!r){bad.push(i+1);keep.push(line);return;}
      if($('x-rows').children.length>=MAX_ROWS){full.push(i+1);keep.push(line);return;}
      $('x-rows').append(rowEditor(r));added++;
    });
    // When every line was read the box closes and the keyboard goes to "Paste rows"; lines left over
    // keep it open.
    const wasOpen=!$('x-paste-box').hidden;
    pasteOpen=keep.length>0;
    renumber();
    if(wasOpen&&$('x-paste-box').hidden)$('x-paste-open').focus();
    $('x-paste').value=keep.join('\n');
    const out=[];
    if(added)out.push(added===1?'Added 1 row.':'Added '+added+' rows.');
    if(bad.length)out.push('These lines could not be read: '+bad.join(', ')+'.');
    if(full.length)out.push('A schema holds at most 100 rows, so these lines were left out: '+full.join(', ')+'.');
    if(!out.length)out.push('There was nothing to add.');
    say('x-paste-msg',out.join(' '),bad.length||full.length?'err':'ok');
  });

  // Empty links and rows are dropped before the checks, so the numbers in a message match the form.
  function dropEmpty(){
    for(const box of [$('x-links'),$('x-rows')])
      [...box.children].forEach(li=>{if(![...li.querySelectorAll('input,select,textarea')].some(f=>f.value.trim()))li.remove();});
    renumber();
  }
  function readLinks(){
    const out=[];
    for(const [i,li] of [...$('x-links').children].entries()){
      const p='Link '+(i+1)+': ';
      const label=text(li.querySelector('.l-label').value,'Label',80,true);
      if(label.error)return {error:p+label.error,focus:li.querySelector('.l-label')};
      const url=link(li.querySelector('.l-url').value,'Address',true);
      if(url.error)return {error:p+url.error,focus:li.querySelector('.l-url')};
      out.push({label:label.value,url:url.value});
    }
    return {value:out};
  }
  function readRows(keepIds){
    const out=[];
    for(const [i,li] of [...$('x-rows').children].entries()){
      const p='Row '+(i+1)+': ',q=s=>li.querySelector(s);
      const name=text(q('.r-name').value,'Name',120,true);
      if(name.error)return {error:p+name.error,focus:q('.r-name')};
      const kind=q('.r-kind').value;
      if(!KIND[kind])return {error:p+'“Kind” must be Record type, Link, Field, or Other.',focus:q('.r-kind')};
      const standing=q('.r-standing').value;
      if(!STANDING[standing])return {error:p+'“How it relates” must be Uses from the core, Adds, or Changes.',focus:q('.r-standing')};
      const term=text(q('.r-term').value,'Core term',200,false);
      if(term.error)return {error:p+term.error,focus:q('.r-term')};
      const note=text(q('.r-note').value,'Note',600,false);
      if(note.error)return {error:p+note.error,focus:q('.r-note')};
      const row={name:name.value,kind,standing,core_term:term.value,note:note.value};
      if(keepIds&&UUID.test(li.dataset.id||''))row.id=li.dataset.id;
      out.push(row);
    }
    return {value:out};
  }

  const editorValue=read=>{const r=read();return r.error?null:JSON.stringify(r.value);};

  // After a save: what happens next, for members and for everyone else.
  function savedText(entry){
    const inside=state.member||state.admin;
    if(entry){
      const pub=Number.isInteger(entry.published_version_no);
      return state.admin||!pub?'Saved.':inside?'Saved. Members see the change now; the public sees it once an admin publishes it.'
        :'Saved. The public sees the change once it has been reviewed; this browser sees it now.';
    }
    return inside?'Added. Members see it now; the public sees it once an admin publishes it.'
      :'Added. Members review new entries before they are public, to merge duplicates and keep out spam. This browser sees it, and can edit it, meanwhile.';
  }

  // The review note under a form's title: for adding as written in the page, for editing about changes.
  // Admins publish, so they get none.
  function reviewNote(d,x){
    const n=d.querySelector('.dlg-note');
    if(!n)return;
    if(!n.dataset.add)n.dataset.add=n.textContent;
    n.hidden=state.admin;
    n.textContent=x?'Changes to a published entry are public once an admin has reviewed and published them; members see them at once.':n.dataset.add;
  }

  function openProposal(x){
    reviewNote($('prop-dlg'),x);
    $('prop-dlg-h').textContent=x?'Edit the proposal':'Add a proposal';
    $('prop-go').textContent=x?'Save':'Add the proposal';
    for(const [k] of HOLDS)$('x-'+k.replace('_','-')).checked=!!(x&&x[k]===true);
    $('x-repository').value=x?str(x.repository):'';
    $('x-branch').value=x?str(x.branch):'';
    $('x-commit').value=x?str(x.commit):'';
    $('x-pull-request').value=x?str(x.pull_request):'';
    $('x-name').value=x?str(x.name):'';
    $('x-aka').value=x?str(x.also_known_as):'';
    $('x-purpose').value=x?str(x.purpose):'';
    $('x-field').value=x?str(x.field):'';
    $('x-status').value=x&&STATUS[x.status]?x.status:'';
    $('x-written').value=x?str(x.written_as):'';
    $('x-version').value=x?str(x.version):'';
    $('x-compared').value=x?str(x.compared_against):'';
    $('x-relation').value=x?str(x.core_relation):'';
    $('x-contact').value=x?str(x.contact):'';
    $('x-links').replaceChildren(...(x&&Array.isArray(x.links)?x.links:[]).slice(0,MAX_LINKS).map(linkEditor));
    $('x-rows').replaceChildren(...(x&&Array.isArray(x.rows)?x.rows:[]).slice(0,MAX_ROWS).map(rowEditor));
    $('x-paste').value='';say('x-paste-msg','');say('x-ed-status','');
    pasteOpen=false;
    $('x-author').value=x?str(x.author_name):'';
    $('x-email').value='';$('x-trap').value='';
    $('x-email-wrap').hidden=!!x;
    renumber();
    syncKinds();
    // What the editors hold as the form opens. An edit sends the links or the rows only when they no
    // longer read the same (order included), so an edit of the texts alone counts one write unit, and a
    // change that is undone counts as none.
    dialogs.prop.linksAtOpen=x?editorValue(readLinks):null;
    dialogs.prop.rowsAtOpen=x?editorValue(()=>readRows(true)):null;
    closeSections($('prop-form'));
    openDialog(dialogs.prop,x,$('x-name'));
  }
  on('add-prop','click',()=>openProposal(null));
  // The schema's details and its mapping to the core show only while "A schema" is ticked.
  function syncKinds(){
    const on=$('x-has-schema').checked;
    $('x-sec-schema').hidden=!on;$('x-sec-rows').hidden=!on;
    counts();
  }
  on('x-has-schema','change',syncKinds);
  // Enter in a one-line field of the link editor or the row editor does not send the whole form; it
  // stays where it is.
  on('prop-form','keydown',e=>{
    if(e.key==='Enter'&&!e.isComposing&&e.target.matches('.l-list input, .r-list input'))e.preventDefault();
  });

  on('prop-form','submit',e=>{
    e.preventDefault();
    const d=dialogs.prop;
    if(d.busy)return;
    dropEmpty();
    // In the order the form shows them, so the first refusal is the first field it names.
    const checks={
      name:at('x-name',text($('x-name').value,'Name',120,true)),
      purpose:at('x-purpose',text($('x-purpose').value,'What it is for',2000,true)),
      kinds:HOLDS.some(([k])=>$('x-'+k.replace('_','-')).checked)?{value:true}
        :{error:'Say what it holds: a schema, a tool, a convention, or several.',focus:$('x-has-schema')},
      status:at('x-status',status($('x-status').value)),
      author:at('x-author',text($('x-author').value,'Your name',120,true)),
      aka:at('x-aka',text($('x-aka').value,'Also known as',200,false)),
      field:at('x-field',text($('x-field').value,'Field or domain',120,false)),
      written:at('x-written',text($('x-written').value,'Written as',200,false)),
      repository:at('x-repository',link($('x-repository').value,'Repository',false)),
      branch:at('x-branch',text($('x-branch').value,'Branch',200,false)),
      commit:at('x-commit',(r=>r.error||!r.value||COMMIT.test(r.value)?r:{error:'“Commit” must be a commit hash: 7 to 64 letters a to f and digits.'})(text($('x-commit').value,'Commit',64,false))),
      pull:at('x-pull-request',link($('x-pull-request').value,'Pull request',false)),
      version:at('x-version',text($('x-version').value,'Version',200,false)),
      compared:at('x-compared',text($('x-compared').value,'Compared against',300,false)),
      relation:at('x-relation',text($('x-relation').value,'How it relates to the core',2000,false)),
      contact:at('x-contact',text($('x-contact').value,'Who to talk to',300,false)),
      email:d.entry?{value:null}:at('x-email',email($('x-email').value)),
      links:readLinks(),
      rows:readRows(!!d.entry)
    };
    const schema=$('x-has-schema').checked;
    // Without a schema, its fields and rows are not checked or sent: the database removes them.
    if(!schema)for(const k of ['written','repository','branch','commit','pull','rows'])checks[k]={value:k==='rows'?[]:null};
    for(const c of Object.values(checks)){if(c.error){refuse(d,c);return;}}
    const body={p_name:checks.name.value,p_purpose:checks.purpose.value,p_status:checks.status.value,p_author_name:checks.author.value,
      p_has_schema:schema,p_has_tool:$('x-has-tool').checked,p_has_convention:$('x-has-convention').checked,
      p_also_known_as:checks.aka.value,p_field:checks.field.value,p_written_as:checks.written.value,
      p_repository:checks.repository.value,p_branch:checks.branch.value,p_commit:checks.commit.value,p_pull_request:checks.pull.value,
      p_version:checks.version.value,
      p_compared_against:checks.compared.value,p_core_relation:checks.relation.value,p_contact:checks.contact.value,
      p_links:d.entry&&JSON.stringify(checks.links.value)===d.linksAtOpen?null:checks.links.value,
      p_rows:!schema?(d.entry?null:[]):d.entry&&JSON.stringify(checks.rows.value)===d.rowsAtOpen?null:checks.rows.value};
    const extra={p_email:checks.email.value,p_trap:$('x-trap').value};
    save(d,async entry=>{
      if(entry){
        await rpc('edit_proposal',{p_id:entry.id,...body,p_edit_key:editKeys['proposal:'+entry.id]||null});
        return entry.id;
      }
      const r=await rpc('add_proposal',{...body,...extra});
      const id=r&&r.id;
      if(UUID.test(str(id))&&r.edit_key){editKeys['proposal:'+id]=String(r.edit_key);writeJSON(STORE.keys,editKeys);}
      return id;
    },async(entry,id)=>{
      await load();
      say('prop-msg',savedText(entry),'ok');
      flash('proposal',id);
    });
  });

  // The use case form: under each picked proposal that has rows, the rows it may also pick.
  function openUseCase(x){
    reviewNote($('uc-dlg'),x);
    $('uc-dlg-h').textContent=x?'Edit the use case':'Add a use case';
    $('uc-go').textContent=x?'Save':'Add the use case';
    $('u-title').value=x?str(x.title):'';
    $('u-goal').value=x?str(x.goal):'';
    $('u-gap').value=x?str(x.gap):'';
    $('u-field').value=x?str(x.field):'';
    $('u-author').value=x?str(x.author_name):'';
    $('u-email').value='';$('u-trap').value='';
    $('u-email-wrap').hidden=!!x;
    const chosen=new Map((x&&Array.isArray(x.proposals)?x.proposals:[]).filter(e=>e&&e.id)
      .map(e=>[e.id,new Set((Array.isArray(e.rows)?e.rows:[]).map(r=>r&&r.id))]));
    const picks=state.prop.map(e=>{
      const on=chosen.has(e.id);
      const box=el('input',{type:'checkbox',class:'pick-prop',value:e.id,checked:on});
      const li=el('li',{},el('label',{},box,el('span',{},str(e.name))));
      const rows=valid(e.rows);
      if(rows.length){
        const picked=chosen.get(e.id)||new Set();
        const set=el('fieldset',{class:'pick-rows',hidden:!on},
          el('legend',{},'Which rows? ',el('em',{},'(optional)')),
          el('ul',{},rows.map(r=>el('li',{},el('label',{},
            el('input',{type:'checkbox',class:'pick-row',value:r.id,checked:picked.has(r.id)}),
            el('span',{},str(r.name)),STANDING[r.standing]?el('span',{class:'pick-tag'},STANDING[r.standing]):null)))));
        box.addEventListener('change',()=>{set.hidden=!box.checked;});
        li.append(set);
      }
      return li;
    });
    $('u-picks').replaceChildren(...(picks.length?picks:[el('li',{class:'pick-none'},'Nobody has added a proposal.')]));
    // The row picks as the form opens: an edit sends them only when the set has changed.
    dialogs.uc.picksAtOpen=x?readPicks().rowIds.sort().join():null;
    closeSections($('uc-form'));
    counts();
    openDialog(dialogs.uc,x,$('u-title'));
  }
  on('add-uc','click',()=>openUseCase(null));

  // The proposals ticked, and the rows ticked under them; a row counts only under a ticked proposal.
  function readPicks(){
    const ids=[],rowIds=[];
    for(const li of $('u-picks').children){
      const box=li.querySelector('.pick-prop');
      if(!box||!box.checked||!UUID.test(box.value))continue;
      ids.push(box.value);
      li.querySelectorAll('.pick-row:checked').forEach(r=>{if(UUID.test(r.value))rowIds.push(r.value);});
    }
    return {ids,rowIds};
  }

  on('uc-form','submit',e=>{
    e.preventDefault();
    const d=dialogs.uc;
    if(d.busy)return;
    const checks={
      title:at('u-title',text($('u-title').value,'Title',200,true)),
      goal:at('u-goal',text($('u-goal').value,'What you are trying to do',2000,true)),
      gap:at('u-gap',text($('u-gap').value,'What is missing today',2000,false)),
      author:at('u-author',text($('u-author').value,'Your name',120,true)),
      field:at('u-field',text($('u-field').value,'Field or domain',120,false)),
      email:d.entry?{value:null}:at('u-email',email($('u-email').value))
    };
    for(const c of Object.values(checks)){if(c.error){refuse(d,c);return;}}
    const {ids,rowIds}=readPicks();
    if(rowIds.length>200){refuse(d,{error:'Pick at most 200 rows.',focus:$('u-picks').querySelector('.pick-row:checked')});return;}
    const body={p_title:checks.title.value,p_goal:checks.goal.value,p_gap:checks.gap.value,p_author_name:checks.author.value,
      p_field:checks.field.value,p_proposal_ids:ids,
      p_row_ids:d.entry&&[...rowIds].sort().join()===d.picksAtOpen?null:rowIds};
    const extra={p_email:checks.email.value,p_trap:$('u-trap').value};
    save(d,async entry=>{
      if(entry){
        await rpc('edit_use_case',{p_id:entry.id,...body,p_edit_key:editKeys['use_case:'+entry.id]||null});
        return entry.id;
      }
      const r=await rpc('add_use_case',{...body,...extra});
      const id=r&&r.id;
      if(UUID.test(str(id))&&r.edit_key){editKeys['use_case:'+id]=String(r.edit_key);writeJSON(STORE.keys,editKeys);}
      return id;
    },async(entry,id)=>{
      await load();
      say('uc-msg',savedText(entry),'ok');
      flash('use_case',id);
    });
  });

  // After a save: the entry's tab, the entry marked for a moment, and the keyboard on it.
  function flash(kind,id){
    if(!UUID.test(str(id))){settle(null);return;}
    const li=$(anchor(kind,id));
    if(!li){settle(null);return;}
    unfoldTo(li);
    li.classList.add('flash');
    li.scrollIntoView({block:'center',behavior:reduced()?'instant':'smooth'});
    li._entry.toggle.focus({preventScroll:true});
    setTimeout(()=>li.classList.remove('flash'),2600);
  }

  /* ---------- library admins ---------- */

  function openComment(cm,li){
    $('c-author').value=str(cm.author_name);$('c-body').value=str(cm.body);
    const c=li.closest('.entry');
    openDialog(dialogs.cm,{cm,key:c?c.dataset.key:null},$('c-body'));
  }
  on('cm-form','submit',e=>{
    e.preventDefault();
    const d=dialogs.cm;
    if(d.busy)return;
    const checks={author:text($('c-author').value,'Name',120,true),body:text($('c-body').value,'Comment',2000,true)};
    const err=firstError(checks);
    if(err){say(d.msg,err,'err');return;}
    save(d,entry=>rpc('edit_entry_comment',{p_id:entry.cm.id,p_body:checks.body.value,p_author_name:checks.author.value}),
      async entry=>{
        const c=entry.key&&entryFor(entry.key);
        if(c)await loadComments(c);
        settle(()=>{const e=entry.key&&entryFor(entry.key);return e&&e._entry.ctoggle;});
      });
  });

  async function setHidden(kind,id,hidden,btn,msg,next){
    if(btn)btn.disabled=true;
    if(msg)say(msg,'');
    clearMessages();
    try{await rpc('set_entry_hidden',{p_kind:kind,p_id:id,p_hidden:hidden});}
    catch(e){if(msg)say(msg,e.message,'err');if(btn)btn.disabled=false;return;}
    await load();
    if(!hidden)say('hid-msg','Shown again.','ok');
    else if(kind!=='comment')say(kind==='proposal'?'prop-msg':'uc-msg','Hidden. It is listed under Hidden, below.','ok');
    settle(next);
  }
  function clearMessages(){['prop-msg','uc-msg','hid-msg'].forEach(id=>say(id,''));}

  async function loadHidden(){
    $('hid-sec').hidden=false;
    try{
      const h=await rpc('hidden_entries',{});
      const rows=[];
      const add=(kind,label,item,main)=>{
        if(!item||!UUID.test(str(item.id)))return;
        const b=el('button',{type:'button',class:'btn btn-ghost btn-sm'},'Show again');
        b.addEventListener('click',()=>{
          const i=[...$('hid-list').children].indexOf(b.closest('li'));
          setHidden(kind,item.id,false,b,$('hid-msg'),()=>{const bs=[...$('hid-list').querySelectorAll('button')];return bs[Math.min(i,bs.length-1)]||$('hid-h');});
        });
        rows.push(el('li',{},el('span',{class:'h-main'},el('span',{class:'h-kind'},label),main),b));
      };
      // Each page shows the hidden entries of its kind, and every hidden comment.
      if(PAGE==='proposal')(h&&h.proposals||[]).forEach(i=>add('proposal','Proposal',i,str(i.name)+' · '+str(i.author_name)));
      else (h&&h.use_cases||[]).forEach(i=>add('use_case','Use case',i,str(i.title)+' · '+str(i.author_name)));
      (h&&h.comments||[]).forEach(i=>{const b=str(i.body);add('comment','Comment',i,(b.length>160?b.slice(0,160)+'…':b)+' · '+str(i.author_name));});
      $('hid-list').replaceChildren(...rows);
      $('hid-list').hidden=!rows.length;
      $('hid-empty').hidden=rows.length>0;
      $('n-hid').textContent=String(rows.length);
    }catch(e){say('hid-msg',e.message,'err');}
  }

  /* ---------- start ---------- */

  on('retry','click',async()=>{
    if(!state.filters)state.filters=readFilters();
    $('retry').disabled=true;$('load-msg').textContent='Loading…';
    if(await load()){
      const opened=goTo(location.hash,'load');
      const li=opened&&location.hash.length>1?document.querySelector('.entry.open'):null;
      settle(li&&li._entry.toggle);
    }
  });

  (async function start(){
    $('load-box').hidden=true;
    $('lists-wrap').hidden=false;$('lists-wrap').setAttribute('aria-busy','true');
    say('lists-status','Loading…');
    skeleton();
    if(sessionToken()){
      try{const v=await rpc('entries_viewer',{});state.admin=!!(v&&v.admin===true);state.member=!!(v&&v.member===true);}
      catch(_){state.admin=state.member=false;}
    }
    $('hid-sec').hidden=!state.admin;
    state.filters=readFilters();
    keepFilters(false);
    if(await load())goTo(location.hash,'load');
  })();
})();
