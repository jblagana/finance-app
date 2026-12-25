/* Fin.AI online coach — the remote-coach client.
 *
 * The coach is online-only: a hosted LLM the user connects in Settings,
 * either as a Cloudflare Worker URL (the Worker holds the provider key) or
 * bring-your-own key (the phone calls the provider directly). What remains:
 *  - the rule engine stays the only writer; the coach produces chat text
 *  - rules-first (v68): the rule engine answers EVERY message it owns first
 *    — the v55 "coach answers everything first" pass is removed
 *  - "Let the coach answer questions the rules don't own" (Settings, default
 *    ON): open questions that slip past the rules go to the online coach, or
 *    to a "needs the online coach" card when off / offline / not configured
 *  - direct keys live only in memory. The Worker URL remains available to Owed.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || !window.FinApp) return;

  function byId(id) { return document.getElementById(id); }

  // --- the online coach: a Cloudflare Worker URL, or bring-your-own key ----
  var REMOTE_KEY = 'fin.ai.remote.v1';
  var REMOTE_URL_KEY = 'fin.ai.remote.url.v1';
  var FORCE_KEY = 'fin.ai.forceonline.v1'; // v68: "let the coach answer questions the rules don't own" — ON unless explicitly '0'
  var lastSource = 'remote';        // always 'remote' — the coach is online-only
  var remoteFailAt = 0;             // circuit breaker: skip remote right after a failure
  var REMOTE_COOL_MS = 30000;
  var REMOTE_TIMEOUT_MS = 20000;
  // Legacy storage keys are read for migration only. Never reuse an old secret.
  var BYO_PROVIDER_KEY = 'fin.ai.by.provider.v1';
  var BYO_KEY = 'fin.ai.by.key.v1';
  var BYO_BASE_KEY = 'fin.ai.by.base.v1';
  var BYO_MODEL_KEY = 'fin.ai.by.model.v1';
  var GROQ_BASE = 'https://api.groq.com/openai/v1';
  var GROQ_MODEL = 'qwen/qwen3.8-27b';
  var OPENAI_BASE = 'https://api.openai.com/v1';

  function remoteEnabled() { var k = null; try { k = localStorage.getItem(REMOTE_KEY); } catch (e) {} return k === '1'; }
  function setRemoteEnabled(v) {
    try { if (v) localStorage.setItem(REMOTE_KEY, '1'); else localStorage.removeItem(REMOTE_KEY); } catch (e) {}
    refreshRemoteNote();
  }
  function remoteUrl() { var u = null; try { u = localStorage.getItem(REMOTE_URL_KEY); } catch (e) {} return String(u || '').trim(); }
  // v68 (was v55 "Coach answers everything"): "let the coach answer questions
  // the rules don't own" — DEFAULT ON. Gates only the open-question path:
  // on → the online coach answers what the rule engine doesn't own (when
  // available); off → the fallback card. The rule engine runs first either
  // way and stays the only writer. Only an explicit '0' turns it off; the
  // value is always written so a cleared key can't flip the default.
  function forceOnline() { try { return localStorage.getItem(FORCE_KEY) !== '0'; } catch (e) { return true; } }
  function setForceOnline(v) {
    try { localStorage.setItem(FORCE_KEY, v ? '1' : '0'); } catch (e) {}
    refreshRemoteNote();
  }

  // v75.96. A direct secret belongs to one exact destination in this page only.
  var MODE = 'fin.ai.mode.2', SHARE = 'fin.ai.share.2', LIMIT = 'fin.ai.limit.2';
  var session = null, revision = 0, cache = [], pending = [], budgetNotice = '';
  function read(k) { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } }
  function mode() { return read(MODE) || (remoteUrl() ? 'worker' : 'groq'); }
  function sharing() { return read(SHARE) === '1'; }
  function normalize(raw, worker) {
    var u;
    try { u = new URL(String(raw).trim()); } catch (_) { throw Error('Enter a complete HTTPS URL.'); }
    if (u.protocol !== 'https:') throw Error('HTTPS required. No request sent.');
    if (u.username || u.password || u.hash || (!worker && u.search)) throw Error('Remove embedded credentials, query or fragment.');
    return worker ? u.href : u.href.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  }
  function workerConfigured() {
    try { return mode() === 'worker' && !!normalize(remoteUrl(), true); } catch (_) { return false; }
  }
  function byoConfigured() {
    return !!session && session.mode === mode() && session.base === read(BYO_BASE_KEY) && session.model === read(BYO_MODEL_KEY);
  }
  function remoteConfigured() { return workerConfigured() || byoConfigured(); }
  function active() {
    if (workerConfigured()) return {mode:'worker',url:normalize(remoteUrl(), true)};
    if (byoConfigured()) return session;
    throw Error('Save a connection in Settings → Coach.');
  }
  function draft() {
    var picker = byId('aiByoProvider');
    if (!picker) return active();
    var kind = picker.value;
    if (kind === 'worker') {
      // Keep an edited Worker URL confined to this draft until Save.
      var ruIn = byId('aiRemoteUrl'), endpoint = remoteUrl();
      function setRemoteUrl(value) { endpoint = value; }
      if (ruIn && String(ruIn.value || '').trim() !== remoteUrl()) setRemoteUrl(ruIn.value);
      return {mode:kind,url:normalize(endpoint,true)};
    }
    var base = kind === 'groq' ? GROQ_BASE : normalize(byId('aiByoBase').value,false);
    var model = byId('aiByoModel').value.trim();
    var key = byId('aiByoKey').value.trim();
    if (!key && session && session.mode === kind && session.base === base) key = session.key;
    if (!key || /\s/.test(key)) throw Error('Enter a key for this endpoint, without the Bearer prefix.');
    if (!model) throw Error('Enter the exact model ID.');
    return {mode:kind,base:base,url:base+'/chat/completions',model:model,key:key};
  }
  function dailyLimit() { return read(LIMIT) === '' ? 0.10 : Number(read(LIMIT)); }
  function dayKey() { return 'fin.ai.usage.' + new Date(Date.now()+28800000).toISOString().slice(0,10); }
  function totals(k) {
    var data = JSON.parse(localStorage.getItem(k) || 'null');
    if (!data) return {input:0,output:0,estimatedIn:0,estimatedOut:0,held:0,calls:0};
    if (!['input','output','estimatedIn','estimatedOut','held','calls'].every(function (n) {
      return Number.isSafeInteger(data[n]) && data[n]>=0;
    })) throw Error('Usage unavailable');
    return data;
  }
  // Integer tenths of a microdollar. Groq Qwen reference price, not an invoice.
  function cost(a,b) { return 8*a+40*b; }
  function spent(d) { return cost(d.input+d.estimatedIn,d.output+d.estimatedOut)+d.held; }
  function room() {
    try { return spent(totals(dayKey())) < Math.round(dailyLimit()*1e7); } catch (_) { return false; }
  }
  function locked(fn) {
    if (typeof navigator !== 'undefined' && navigator.locks && navigator.locks.request)
      return navigator.locks.request('fin-coach-usage',function () {
        try { return {value:fn()}; } catch (error) { return {error:error}; }
      }).then(function(result){if(result.error)throw result.error;return result.value;});
    return Promise.resolve().then(fn);
  }
  function reserve(messages,max) {
    var bytes = new TextEncoder().encode(JSON.stringify(messages)).length;
    var hold = cost(bytes+64,max);
    return locked(function () {
      var k=dayKey(), d=totals(k);
      if (!(spent(d)+hold <= Math.round(dailyLimit()*1e7))) {
        budgetNotice=k;
        refreshRemoteNote();
        throw Error('This request could exceed today’s limit. Local rules still work.');
      }
      budgetNotice='';
      d.held+=hold;
      localStorage.setItem(k,JSON.stringify(d));
      return {day:k,hold:hold,input:Math.ceil(bytes/3),max:max};
    });
  }
  function settle(r,usage,text,uncertain) {
    return locked(function () {
      var d=totals(r.day);
      d.held=Math.max(0,d.held-r.hold);
      if (usage && Number.isSafeInteger(usage.prompt_tokens) && usage.prompt_tokens>0 &&
          Number.isSafeInteger(usage.completion_tokens) && usage.completion_tokens>=0) {
        d.input+=usage.prompt_tokens; d.output+=usage.completion_tokens;
      } else if (text || uncertain) {
        d.estimatedIn+=r.input;
        d.estimatedOut+=uncertain ? r.max : Math.min(r.max,Math.ceil(text.length/3));
      }
      if (usage || text || uncertain) d.calls++;
      localStorage.setItem(r.day,JSON.stringify(d));
      paintUsage();
    });
  }
  function paintUsage() {
    var el=byId('aiUsage');
    if (!el) return;
    try {
      var d=totals(dayKey()), usd=spent(d)/1e7;
      el.textContent='$'+usd.toFixed(5)+' of $'+dailyLimit().toFixed(2)+' · '+d.calls+' calls';
      byId('aiCounts').textContent='Reported tokens · '+d.input+' in / '+d.output+' out'+
        '\nEstimated tokens · '+d.estimatedIn+' in / '+d.estimatedOut+' out'+
        (d.held ? '\nIncludes $'+(d.held/1e7).toFixed(5)+' reserved for pending or interrupted calls.' : '')+
        (!room() ? '\nLimit reached. Local rules only.' : usd>=0.05 ? '\nDaily $0.05 target reached.' : '');
    } catch (_) { el.textContent='Usage unavailable. Online requests paused.'; }
  }
  function noteRemote(ok) { remoteFailAt = ok ? 0 : Date.now(); refreshLed(); }

  // v74.08: a timed-out call is CANCELLED (AbortController), and nothing
  // that settles after the timeout touches the LED / cooldown — before, the
  // fetch kept running and a late success flipped the coach back to
  // "available" right after the app had given up on it.
  function abortableTimer(onTimeout) {
    var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    var t = setTimeout(function () { if (ctl) { try { ctl.abort(); } catch (e) {} } onTimeout(); }, REMOTE_TIMEOUT_MS);
    return { signal: ctl ? ctl.signal : undefined, clear: function () { clearTimeout(t); } };
  }
  // v74.08: never show a URL's query in the UI — a Worker URL may carry ?t=<app token>
  function safeUrl(u) { return new URL(u).origin + '/'; }

  function failure(status) {
    return ({400:'Check the model and Chat Completions options.',401:'Authentication failed. Check the key or Worker token.',
      403:'Access denied. Check model permissions and allowed origins.',404:'Endpoint or model not found.',
      413:'Prompt too large.',429:'Rate or quota limit reached.',502:'Worker could not get a provider reply.'})[status] || 'Provider request failed.';
  }
  function request(c,messages,max,test) {
    var direct=c.mode!=='worker', url=c.url, rev=revision;
    var body={messages:messages,max_tokens:max}, headers={'content-type':'application/json'};
    if (direct) { body.model=c.model; body.temperature=0.2; headers.authorization='Bearer '+c.key; }
    return reserve(messages,max).then(function (r) {
      if (rev!==revision || (!test && (!remoteEnabled() || !sharing() || activeChanged(c)))) {
        return settle(r,null,'',false).then(function () { throw Error('Connection changed.'); });
      }
      return new Promise(function(resolve,reject) {
        var done=false, timer;
        function note(okv) { if (!done) noteRemote(okv); }
        function finish(err,text,usage,uncertain) {
          if (done) return;
          if (!test && rev===revision) note(!err);
          done=true; timer.clear();
          settle(r,usage,text,uncertain).then(function () {
            refreshRemoteNote();
            if (rev!==revision) reject(Error('Settings changed. Please retry.'));
            else if (err) reject(Error(err));
            else { remoteFailAt=0; refreshLed(); resolve(text); }
          },function () { reject(Error('Usage could not be saved.')); });
        }
        timer=abortableTimer(function(){finish('remote coach timed out','',null,true);});
        Promise.resolve().then(function(){
          return fetch(url,{method:'POST',headers:headers,body:JSON.stringify(body),signal: timer.signal,
            redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'});
        }).then(function(res){
          if (!res.ok) { finish('HTTP '+res.status+' · '+failure(res.status),'',null,res.status>=500); return; }
          return res.json().then(function(data){
            var choice=data && data.choices && data.choices[0];
            var t=direct ? choice && choice.message && choice.message.content : data && data.text;
            if (typeof t!=='string' || !t.trim()) finish('Empty or incompatible reply. Check the model and token settings.','',data && data.usage,true);
            else finish('',t.trim(),data.usage,false);
          },function(){finish('Expected a JSON reply. Check the endpoint.','',null,true);});
        }).catch(function(){finish('Could not reach ' + safeUrl(url)+' — check network, HTTPS, redirects and browser CORS.','',null,true);});
      });
    });
  }
  function activeChanged(c) {
    try { var a=active(); return a.mode!==c.mode || a.url!==c.url || a.key!==c.key; } catch (_) { return true; }
  }
  function byoGenerate(c,messages,max) { return request(c,messages,max,false); }
  function remoteGenerate(messages,opts,onToken) {
    if (!remoteEnabled() || !sharing() || !remoteConfigured()) return Promise.reject(Error('Online sharing is off or unconfigured.'));
    var c=active(), max=Math.min(512, (opts && opts.maxNew) || 256);
    var id=JSON.stringify([revision,max,messages]), now=Date.now();
    cache=cache.filter(function(x){return x.until>now;});
    var hit=cache.filter(function(x){return x.id===id;})[0];
    var inFlight=pending.filter(function(x){return x.id===id;})[0];
    var promise=hit ? Promise.resolve(hit.text) : inFlight && inFlight.promise;
    if (!promise) {
      var rev=revision;
      promise=(c.mode==='worker'?request(c,messages,max,false):byoGenerate(c,messages,max)).then(function(text){
        if (revision===rev && max===128) {
          cache.push({id:id,text:text,until:Date.now()+300000});
          cache=cache.slice(-4);
        }
        return text;
      });
      var entry={id:id,promise:promise};
      pending.push(entry);
      function clear(){pending=pending.filter(function(x){return x!==entry;});}
      promise.then(clear,clear);
    }
    return promise.then(function(text){lastSource='remote';if(onToken)onToken(text);return text;});
  }
  // Is the online coach usable right now? (drives the header LED)
  function remoteAvailable() {
    var online = typeof navigator === 'undefined' || navigator.onLine !== false;
    var inCooldown = remoteFailAt !== 0 && (Date.now() - remoteFailAt < REMOTE_COOL_MS);
    return remoteEnabled() && sharing() && room() && remoteConfigured() && online && !inCooldown;
  }
  function paintConnectionStatus(on) {
    var title=byId('aiStatusTitle'), note=byId('aiRemoteNote');
    if(!title && !note) return;
    var label='Local only', detail='', style='';
    if(!remoteConfigured()) detail='Save a connection below to use online coaching.';
    else if(!remoteEnabled()) detail='Online coach is off.';
    else if(!sharing()) detail='Allow financial sharing to use online coaching.';
    else if(!room()){label='Online paused';detail='Daily budget reached or unavailable.';style=' paused';}
    else if(!on){
      label='Online unavailable';style=' paused';
      detail=(typeof navigator !== 'undefined' && navigator.onLine === false) ? 'Device is offline.' : 'Recent connection failed. Try again shortly.';
    }
    else {
      label='Online available';style=' on';
      detail=new URL(active().url).host+' · on demand';
      if(budgetNotice===dayKey())detail+=' · Last request would exceed the budget. Try a shorter question.';
    }
    if(title){
      if(title.textContent!==label)title.textContent=label;
      if(title.className!=='coach-status-title'+style)title.className='coach-status-title'+style;
    }
    if(note && note.textContent!==detail)note.textContent=detail;
  }
  function refreshLed() {
    var led = byId('coachLed');
    var on = remoteAvailable();
    if(led){
      led.className = 'coach-led' + (on ? ' on' : '');
      led.setAttribute('title', on ? 'Online coach: available' : 'Online coach: not available');
    }
    var hl = byId('hdLed'); if (hl) hl.className = 'hd-led' + (on ? ' on' : ''); // v74.24 look upgrade: the header button's LED mirrors it
    paintConnectionStatus(on);
  }

  // Generation is a remote call to the online coach, nothing more. If it's
  // down, the rule engine stands in.
  function generate(messages, opts, onToken) {
    lastSource = 'remote';
    return remoteGenerate(messages, opts, onToken);
  }

  // v55: the read-only "Coach's note" for the Home Overview card. The app sends
  // the locally-computed snapshot (chat.js coachSnapshot) and gets back a short
  // plain paragraph. Same availability rules as chat; it never writes anything.
  function note(snapshotText, opts, onToken) {
    if (!remoteAvailable()) return Promise.reject(new Error('coach unavailable'));
    var pr = [
      { role: 'system', content: 'You are Coach Fin, the personal money coach of the Fin.AI app. Below are the user\'s current numbers, computed on their phone. Write ONE short, warm, plain note (2-3 sentences, under 50 words) about their money right now: what looks healthy, what needs attention, and one concrete next step. Use only the numbers given. No questions, no lists, no markdown, at most one emoji and only where it genuinely fits, no numbers that are not in the list. Personality (v72.3): light and funny - one dry, self-aware quip at most; the coaching content (healthy / attention / next step) must stay clear and exact.' },
      { role: 'user', content: String(snapshotText || '').replace(/[ \t]+/g, ' ').slice(0, 3300) }
    ];
    return remoteGenerate(pr, { maxNew: 128 }, onToken);
  }

  function show(msg,ok) {
    var notes = [byId('aiRemoteNote'), byId('aiRemoteTestNote')];
    var el=notes[1]||notes[0];
    if(el){el.textContent=msg;el.style.color=ok===true?'var(--ok)':ok===false?'var(--bad)':'';}
  }
  function testRemote() {
    var c;
    try { c=draft(); } catch(e) { show(e.message,false);return; }
    var btn=byId('aiRemoteTest');
    if(btn)btn.disabled=true;
    show('Testing '+new URL(c.url).host+'…');
    var rev=revision;
    function end(msg,ok){if(btn)btn.disabled=false;if(rev===revision)show(msg,ok);}
    return request(c,[{role:'user',content:'Reply with just OK.'}],64,true).then(function(){
      end('Text reply received from '+new URL(c.url).host+'. Test does not save changes.',true);
    },function(e){end(e.message,false);});
  }
  function refreshRemoteNote() {
    var rc=byId('aiRemoteToggle');
    if(rc)rc.checked=remoteEnabled();
    var permission=byId('aiShare');
    if(permission){permission.disabled=!remoteConfigured();permission.checked=remoteConfigured() && sharing();}
    paintUsage(); refreshLed();
  }
  function bindSettings() {
    var picker=byId('aiByoProvider'), key=byId('aiByoKey'),base=byId('aiByoBase'),model=byId('aiByoModel');
    var worker=byId('aiRemoteUrl'),allow=byId('aiShare'),limit=byId('aiLimit');
    function invalidate(){revision++;cache=[];remoteFailAt=0;show('');}
    function toggle(el,get,set) {
      if(!el)return;
      el.checked=get();
      el.onchange=function(){
        invalidate();
        try { set(el.checked); } catch (_) { el.checked=get(); }
        refreshRemoteNote();
      };
    }
    toggle(byId('aiRemoteToggle'),remoteEnabled,setRemoteEnabled);
    toggle(byId('aiForceOnline'),forceOnline,setForceOnline);
    toggle(byId('aiShare'),sharing,function(v){
      localStorage.setItem(SHARE,v?'1':'0');
    });
    function fields(){
      var m=picker.value, direct=m!=='worker',saved=mode()===m;
      byId('aiWorkerFields').hidden=direct;byId('aiDirectFields').hidden=!direct;
      worker.value=remoteUrl();key.value='';
      base.readOnly=m==='groq';
      base.value=m==='groq'?GROQ_BASE:(saved && read(BYO_BASE_KEY))||OPENAI_BASE;
      model.value=(saved && read(BYO_MODEL_KEY))||(m==='groq'?GROQ_MODEL:'');
      key.placeholder=byoConfigured() && saved?'•••••• · active until reload':'Enter API key';
      byId('aiLegacy').hidden=!read(BYO_KEY);
      limit.value=dailyLimit().toFixed(2);
    }
    if(picker){
      picker.value=mode();fields();
      picker.onchange=function(){invalidate();fields();};
      base.oninput=function(){invalidate();key.value='';key.placeholder='Enter key for this URL';};
      key.oninput=model.oninput=worker.oninput=function(){revision++;show('');};
      byId('aiRemoteTest').onclick=testRemote;
      byId('aiSave').onclick=function(){
        try {
          var c=draft(), changed=activeChanged(c);
          invalidate();
          if(changed) {localStorage.removeItem(SHARE);allow.checked=false;}
          if(c.mode==='worker') { localStorage.setItem(REMOTE_URL_KEY,c.url); session=null; }
          else {
            localStorage.setItem(BYO_BASE_KEY,c.base);localStorage.setItem(BYO_MODEL_KEY,c.model);
            localStorage.removeItem(BYO_KEY);session=c;
          }
          localStorage.setItem(MODE,c.mode);
          fields();refreshRemoteNote();
          show('Saved '+new URL(c.url).host+'. '+(changed?'Enable sharing above to use this connection.':''),true);
        } catch(e){show(e.message,false);}
      };
      byId('aiForget').onclick=function(){
        if(!window.confirm('Remove the Worker URL and all direct Coach credentials from this browser?'))return;
        invalidate();session=null;
        [REMOTE_KEY,REMOTE_URL_KEY,BYO_KEY,BYO_PROVIDER_KEY,BYO_BASE_KEY,BYO_MODEL_KEY,SHARE,MODE].forEach(function(k){localStorage.removeItem(k);});
        picker.value='groq';allow.checked=false;fields();refreshRemoteNote();show('Connections removed.',true);
      };
      byId('aiSetLimit').onclick=function(){
        var n=Number(limit.value),out=byId('aiLimitNote');
        if(!limit.value.trim() || !isFinite(n) || n<0 || n>100 || Math.abs(n*100-Math.round(n*100))>0.00001){
          out.textContent='Enter $0 to $100 in whole cents.';return;
        }
        try{localStorage.setItem(LIMIT,n.toFixed(2));budgetNotice='';limit.value=n.toFixed(2);out.textContent='Daily limit saved.';refreshRemoteNote();}
        catch(_){out.textContent='Could not save the limit.';}
      };
      window.addEventListener('storage',function(e){
        if(e.key===null || [MODE,SHARE,REMOTE_KEY,REMOTE_URL_KEY,BYO_BASE_KEY,BYO_MODEL_KEY].indexOf(e.key)>=0){
          invalidate();session=null;picker.value=mode();allow.checked=sharing();fields();
        }
        refreshRemoteNote();
      });
      document.addEventListener('visibilitychange',refreshRemoteNote);
      var panel=document.querySelector('[data-spgo="worker"]');
      if(panel)panel.addEventListener('click',refreshRemoteNote);
    }
    window.addEventListener('online',refreshLed);window.addEventListener('offline',refreshLed);
    refreshRemoteNote();
  }
  window.FinAI = {
    generate: generate,
    lastSource: function () { return lastSource; },
    remoteEnabled: remoteEnabled,
    setRemoteEnabled: setRemoteEnabled,
    remoteUrl: remoteUrl,
    remoteConfigured: remoteConfigured,
    remoteAvailable: remoteAvailable,
    refreshLed: refreshLed,
    forceOnline: forceOnline,
    setForceOnline: setForceOnline,
    byoConfigured: byoConfigured,
    testRemote: testRemote,
    note: note
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindSettings);
    else bindSettings();
  }
})();