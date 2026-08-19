(() => {
  const page = document.body.dataset.page;
  const refreshSeconds = Number(document.body.dataset.refresh || '5');
  const threshold = Number(document.body.dataset.onlineThreshold || '180');
  let snapshot = null;
  let interfacesData = {interfaces:[], suggested:null};
  let timer = null;
  let historyTimer = null;
  let tooltipTimer = null;
  let tooltipOwner = null;

  const $ = id => document.getElementById(id);
  const t = (key, fallback) => window.WGToolsI18n?.t(key, fallback) || fallback || key;
  const esc = value => String(value ?? '').replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));

  function fmtBytes(bytes) {
    const n = Number(bytes || 0); if (!n) return '0 B';
    const u = ['B','KB','MB','GB','TB']; let i = Math.floor(Math.log(n)/Math.log(1024)); i=Math.min(i,u.length-1);
    return `${(n/Math.pow(1024,i)).toFixed(i ? 1 : 0)} ${u[i]}`;
  }
  function fmtRate(bytes){ return `${fmtBytes(bytes)}/s`; }
  function fmtUptime(seconds){
    let s=Math.max(0,Number(seconds||0)); const d=Math.floor(s/86400); s%=86400; const h=Math.floor(s/3600); s%=3600; const m=Math.floor(s/60);
    if(d)return `${d}d ${h}h`; if(h)return `${h}h ${m}m`; return `${m}m`;
  }
  function ago(ts) {
    const n = Number(ts || 0); if (!n) return t('common.never','Never');
    const s = Math.max(0, Math.floor(Date.now()/1000 - n));
    if (s < 60) return `${s}s ${t('common.ago','ago')}`;
    if (s < 3600) return `${Math.floor(s/60)}m ${t('common.ago','ago')}`;
    if (s < 86400) return `${Math.floor(s/3600)}h ${t('common.ago','ago')}`;
    return `${Math.floor(s/86400)}d ${t('common.ago','ago')}`;
  }
  function online(peer){ if(peer?.expired_disabled||peer?.schedule_disabled)return false; const ts=Number(peer.latest_handshake||0); return ts>0 && Date.now()/1000-ts <= threshold; }
  function statusHtml(peer){
    if(peer?.expired_disabled)return `<span class="status-cell offline"><span class="status-dot peer-status-dot offline"></span>${esc(t('clients.expired_disabled_status','Expired'))}</span>`;
    if(peer?.schedule_disabled)return `<span class="status-cell offline"><span class="status-dot peer-status-dot offline"></span>${esc(t('clients.schedule_blocked_status','Blocked by schedule'))}</span>`;
    const is=online(peer); return `<span class="status-cell ${is?'online':'offline'}"><span class="status-dot peer-status-dot ${is?'online':'offline'}"></span>${is?t('common.online','Online'):t('common.offline','Offline')}</span>`;
  }
  function typeOf(peer){ return (peer.remote_networks||[]).length ? t('clients.site_to_site','Site-to-site') : t('clients.client','Client'); }
  function toast(msg,duration=3200){ const el=$('toast'); if(!el)return; el.textContent=msg; el.classList.add('show'); setTimeout(()=>el.classList.remove('show'),duration); }
  function healthClass(ok){ return ok ? 'health-ok' : 'health-bad'; }
  function setHidden(id, hidden){ const el=$(id); if(el) el.hidden=hidden; }
  function operationStatus(id, text, kind='info'){
    const el=$(id); if(!el)return;
    // Keep structural classes such as vps-operation-status and migration-status.
    // Replacing className here used to silently remove those classes as soon as
    // a status message was shown, which also discarded their layout rules.
    el.classList.remove('working','success','error','info');
    if(!text){ el.hidden=true; el.textContent=''; return; }
    el.hidden=false; el.textContent=text;
    if(kind) el.classList.add(kind);
  }

  function activeInterfaceItem(){
    const name=snapshot?.interface||document.body.dataset.interface||'';
    return (interfacesData.interfaces||[]).find(item=>item.name===name)||null;
  }
  function interfaceDisplay(item){
    if(!item)return '';
    const alias=String(item.display_name||'').trim();
    return alias&&alias!==item.name?`${item.name} · ${alias}`:item.name;
  }
  function setInterfaceCookie(name){
    document.cookie=`wgtools_interface=${encodeURIComponent(name)}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }
  function selectInterface(name){
    if(!name||name===(snapshot?.interface||document.body.dataset.interface))return;
    setInterfaceCookie(name);
    location.reload();
  }
  function renderInterfaceSwitcher(){
    const menu=$('interface-switcher-menu'); if(!menu)return;
    const items=interfacesData.interfaces||[];
    if(!items.length){menu.innerHTML=`<div class="interface-switcher-empty">${esc(t('interfaces.none','No WireGuard interfaces found'))}</div>`;return;}
    menu.innerHTML=`<div class="interface-switcher-menu-head">${esc(t('interfaces.switch_title','WireGuard interfaces'))}</div>`+items.map(item=>{
      const state=item.configured?(item.running?t('common.running','Running'):t('common.stopped','Stopped')):t('common.not_configured','Not configured');
      const stateClass=item.configured?(item.running?'online':'offline'):'unknown';
      const alias=item.display_name&&item.display_name!==item.name?`<span class="iface-alias">${esc(item.display_name)}</span>`:'';
      const meta=[item.address,item.listen_port?`:${item.listen_port}`:'',`${Number(item.peer_count||0)} ${t('interfaces.peers_short','peers')}`].filter(Boolean).join(' · ');
      return `<button type="button" class="interface-switcher-item ${item.active?'active':''}" data-interface-select="${esc(item.name)}" role="menuitem"><span class="status-dot ${stateClass}"></span><span class="interface-switcher-main"><span class="interface-switcher-title"><span>${esc(item.name)}</span>${alias}</span><span class="interface-switcher-meta">${esc(meta||'—')}</span></span><span class="interface-switcher-state">${esc(state)}</span></button>`;
    }).join('');
  }
  function renderInterfaceManager(){
    const list=$('interface-manager-list'); if(!list)return;
    const items=(interfacesData.interfaces||[]).filter(item=>item.configured);
    if(!items.length){list.innerHTML=`<div class="interface-switcher-empty">${esc(t('interfaces.none_configured','No configured WireGuard interfaces yet.'))}</div>`;return;}
    list.innerHTML=items.map(item=>{
      const state=item.running?t('common.running','Running'):t('common.stopped','Stopped');
      const alias=item.display_name&&item.display_name!==item.name?`<span class="interface-manager-alias">${esc(item.display_name)}</span>`:'';
      const canDelete=items.length>1;
      const deleteButton=`<button type="button" class="btn small danger" data-interface-delete="${esc(item.name)}" ${canDelete?'':`disabled aria-disabled="true"`} data-tooltip="${esc(canDelete?t('interfaces.delete_tooltip','Delete this WireGuard interface'):t('interfaces.delete_last','The last configured WireGuard interface cannot be deleted here.'))}">${esc(t('interfaces.delete','Delete'))}</button>`;
      return `<div class="interface-manager-row ${item.active?'active':''}" data-interface-select="${esc(item.name)}"><span class="status-dot ${item.running?'online':'offline'}"></span><div class="interface-manager-name"><div class="interface-manager-title"><span>${esc(item.name)}</span>${alias}</div><div class="interface-manager-meta"><span class="interface-manager-state ${item.running?'running':'stopped'}">${esc(state)}</span> · ${Number(item.peer_count||0)} ${esc(t('interfaces.peers_short','peers'))}</div></div><div class="interface-manager-value"><span class="label">${esc(t('server.address','Address'))}</span><span class="mono">${esc(item.address||'—')}</span></div><div class="interface-manager-value"><span class="label">${esc(t('server.listen_port','Listen port'))}</span><span class="mono">${item.listen_port?esc(item.listen_port):'—'}</span></div><div class="interface-manager-value hide-medium"><span class="label">${esc(t('server.policy_table','Policy table'))}</span><span class="mono">${item.policy_table?esc(item.policy_table):'—'}</span></div><div class="interface-manager-action"><button type="button" class="btn small" data-interface-select="${esc(item.name)}">${esc(item.active?t('interfaces.current','Current'):t('interfaces.select','Select'))}</button>${deleteButton}</div></div>`;
    }).join('');
  }
  async function fetchInterfaces(render=true){
    try{
      const r=await fetch('/api/interfaces',{cache:'no-store'}); const d=await r.json(); if(!r.ok)throw new Error(d.error||'Interface list failed');
      interfacesData=d||{interfaces:[],suggested:null};
      if(render){renderInterfaceSwitcher();renderInterfaceManager();}
      return d;
    }catch(e){
      if(render){const menu=$('interface-switcher-menu');if(menu)menu.innerHTML=`<div class="interface-switcher-empty">${esc(e.message)}</div>`;}
      return null;
    }
  }
  async function toggleInterfaceMenu(){
    const button=$('interface-switcher-button'), menu=$('interface-switcher-menu');if(!button||!menu)return;
    const opening=menu.hidden;
    if(opening)await fetchInterfaces(true);
    menu.hidden=!opening;button.setAttribute('aria-expanded',opening?'true':'false');
  }
  function closeInterfaceMenu(){const button=$('interface-switcher-button'),menu=$('interface-switcher-menu');if(menu)menu.hidden=true;if(button)button.setAttribute('aria-expanded','false');}
  function bindInterfaceSwitcher(){
    $('interface-switcher-button')?.addEventListener('click',e=>{e.stopPropagation();toggleInterfaceMenu();});
    $('interface-switcher-menu')?.addEventListener('click',e=>{const target=e.target.closest('[data-interface-select]');if(!target)return;selectInterface(target.dataset.interfaceSelect);});
    document.addEventListener('click',e=>{if(!e.target.closest('.interface-switcher-wrap'))closeInterfaceMenu();});
    $('interface-manager-list')?.addEventListener('click',e=>{
      const deleteTarget=e.target.closest('[data-interface-delete]');
      if(deleteTarget){e.stopPropagation();deleteInterface(deleteTarget.dataset.interfaceDelete);return;}
      const target=e.target.closest('[data-interface-select]');if(!target)return;selectInterface(target.dataset.interfaceSelect);
    });
  }

  function tooltipTextFor(el){
    if(!el)return '';
    const explicit=el.dataset?.tooltip||el.getAttribute('aria-label')||el.getAttribute('title')||'';
    if(explicit.trim())return explicit.trim();
    if(el.matches('button,.btn,.nav-item'))return String(el.textContent||'').replace(/\s+/g,' ').trim();
    return '';
  }
  function hideTooltip(){
    if(tooltipTimer){clearTimeout(tooltipTimer);tooltipTimer=null;}
    tooltipOwner=null; const tip=$('wg-delayed-tooltip'); if(tip)tip.classList.remove('show');
  }
  function showTooltipFor(el){
    const text=tooltipTextFor(el); if(!text)return;
    let tip=$('wg-delayed-tooltip');
    if(!tip){tip=document.createElement('div');tip.id='wg-delayed-tooltip';tip.className='wg-tooltip';document.body.appendChild(tip);}
    tip.textContent=text; tip.classList.remove('show'); tip.style.left='0px';tip.style.top='0px';
    const rect=el.getBoundingClientRect(); const width=Math.min(280,Math.max(80,tip.offsetWidth||180));
    let left=rect.left+(rect.width-width)/2; left=Math.max(8,Math.min(window.innerWidth-width-8,left));
    let top=rect.bottom+8; const height=tip.offsetHeight||32; if(top+height>window.innerHeight-8)top=Math.max(8,rect.top-height-8);
    tip.style.left=`${Math.round(left)}px`;tip.style.top=`${Math.round(top)}px`;requestAnimationFrame(()=>tip.classList.add('show'));
  }
  function bindDelayedTooltips(){
    document.querySelectorAll('[title]').forEach(el=>{if(!el.dataset.tooltip)el.dataset.tooltip=el.getAttribute('title')||'';el.removeAttribute('title');});
    document.addEventListener('mouseover',e=>{
      const el=e.target.closest('[data-tooltip],button,.btn,.nav-item'); if(!el||el===tooltipOwner)return;
      hideTooltip(); const text=tooltipTextFor(el); if(!text)return; tooltipOwner=el; tooltipTimer=setTimeout(()=>{if(tooltipOwner===el)showTooltipFor(el);},700);
    });
    document.addEventListener('mouseout',e=>{const el=e.target.closest('[data-tooltip],button,.btn,.nav-item');if(el&&tooltipOwner===el&&!el.contains(e.relatedTarget))hideTooltip();});
    document.addEventListener('mousedown',hideTooltip); document.addEventListener('scroll',hideTooltip,true); window.addEventListener('resize',hideTooltip);
  }

  function serverStateText(data){
    const state=data?.wireguard?.state;
    if(state==='not_installed') return t('common.not_installed','Not installed');
    if(state==='not_configured') return t('common.not_configured','Not configured');
    if(data?.running) return t('common.running','Running');
    return t('common.stopped','Stopped');
  }

  async function fetchSnapshot(showToast=false){
    try{
      const r=await fetch('/api/snapshot',{cache:'no-store'}); const data=await r.json(); if(!r.ok) throw new Error(data.error||'Server error');
      snapshot=data; renderHeader(data); renderCurrent(); if(showToast) toast(t('common.updated','Updated'));
    }catch(e){ renderHeader({running:false,error:e.message}); if(showToast) toast(e.message); }
  }
  function renderHeader(data){
    const dot=$('header-dot'), status=$('header-status'); if(!dot||!status)return;
    const active=Boolean(data.running);
    dot.className=`status-dot ${active?'online':'offline'}`;
    const item=(interfacesData.interfaces||[]).find(x=>x.name===(data.interface||''));
    const name=item?interfaceDisplay(item):(data.interface||'wg0');
    status.textContent=`${name} · ${serverStateText(data)}`;
    if(item){item.running=Boolean(data.running);item.configured=Boolean(data.wireguard?.config_exists);renderInterfaceSwitcher();renderInterfaceManager();}
  }
  function renderCurrent(){ if(!snapshot)return; if(page==='dashboard') renderDashboard(snapshot); if(page==='server') renderServer(snapshot); if(page==='clients') renderClients(snapshot); if(page==='settings') renderSettings(snapshot); }

  function renderDashboard(d){
    const peers=d.peers||[]; const on=peers.filter(online); const s2s=peers.filter(p=>(p.remote_networks||[]).length);
    $('wg-state').textContent=serverStateText(d); $('wg-state-dot').className=`status-dot ${d.running?'online':'offline'}`;
    $('wg-interface').textContent=`${t('server.interface','Interface')}: ${d.interface||'—'}`;
    $('wg-address').textContent=`${t('server.address','Address')}: ${d.config?.interface?.address||'—'}`;
    $('wg-port').textContent=`${t('server.listen_port','Listen port')}: ${d.listen_port||d.config?.interface?.listen_port||'—'}`;
    $('peer-online').textContent=on.length; $('peer-total').textContent=peers.length; $('peer-s2s').textContent=s2s.length;
    $('rx-total').textContent=fmtBytes(peers.reduce((a,p)=>a+Number(p.rx_bytes||0),0)); $('tx-total').textContent=fmtBytes(peers.reduce((a,p)=>a+Number(p.tx_bytes||0),0));
    $('forwarding-icon').textContent=d.system?.ip_forwarding?'✓':'✕'; $('forwarding-icon').className=healthClass(d.system?.ip_forwarding);
    $('nat-icon').textContent=d.config?.detected?.nat_enabled?'✓':'✕'; $('nat-icon').className=healthClass(d.config?.detected?.nat_enabled);
    $('table-icon').textContent=d.config?.detected?.policy_table?'✓':'○'; $('table-icon').className=d.config?.detected?.policy_table?'health-ok':'health-warn'; $('policy-table').textContent=d.config?.detected?.policy_table||'—';
    const cpu=d.metrics?.cpu||{}, mem=d.metrics?.memory||{}, net=d.metrics?.network||{};
    if($('cpu-percent')) $('cpu-percent').textContent=cpu.percent==null?'—':Number(cpu.percent).toFixed(1);
    if($('cpu-detail')) $('cpu-detail').textContent=`${cpu.cores||'—'} ${t('dashboard.cores','cores')} · Load ${cpu.load1??'—'}`;
    if($('cpu-bar')) $('cpu-bar').style.width=`${Math.max(0,Math.min(100,Number(cpu.percent||0)))}%`;
    if($('memory-percent')) $('memory-percent').textContent=Number(mem.percent||0).toFixed(1);
    if($('memory-detail')) $('memory-detail').textContent=`${fmtBytes(mem.used_bytes)} / ${fmtBytes(mem.total_bytes)}`;
    if($('memory-bar')) $('memory-bar').style.width=`${Math.max(0,Math.min(100,Number(mem.percent||0)))}%`;
    if($('network-rx-rate')) $('network-rx-rate').textContent=fmtRate(net.rx_bytes_per_second);
    if($('network-tx-rate')) $('network-tx-rate').textContent=fmtRate(net.tx_bytes_per_second);
    if($('network-interface')) $('network-interface').textContent=net.interface||'—';
    if($('server-uptime')) $('server-uptime').textContent=`${t('dashboard.uptime','Uptime')}: ${fmtUptime(d.metrics?.uptime_seconds)}`;
    updateWireGuardControls(d);
    const body=$('dashboard-peer-body');
    const search=String($('dashboard-peer-search')?.value||'').trim().toLocaleLowerCase();
    const visiblePeers=search?peers.filter(p=>{
      const status=p?.expired_disabled?t('clients.expired_disabled_status','Expired'):p?.schedule_disabled?t('clients.schedule_blocked_status','Blocked by schedule'):online(p)?t('common.online','Online'):t('common.offline','Offline');
      const haystack=[p?.name,p?.vpn_address,typeOf(p),p?.endpoint,status].map(v=>String(v||'').toLocaleLowerCase()).join(' ');
      return haystack.includes(search);
    }):peers;
    if(!peers.length){body.innerHTML=`<tr><td colspan="7" class="empty">${esc(t('clients.no_peers','No peers found'))}</td></tr>`;} else if(!visiblePeers.length){body.innerHTML=`<tr><td colspan="7" class="empty">${esc(t('dashboard.quick_search_empty','No peers match the search'))}</td></tr>`;} else body.innerHTML=visiblePeers.map(p=>`<tr><td><div class="peer-name">${esc(p.name||'Unnamed')}</div>${online(p)&&p.endpoint?`<div class="subtle mono">Endpoint: ${esc(p.endpoint)}</div>`:''}</td><td class="mono">${esc(p.vpn_address||'—')}</td><td>${esc(typeOf(p))}</td><td>${statusHtml(p)}</td><td>${esc(ago(p.latest_handshake))}</td><td>${fmtBytes(p.rx_bytes)}</td><td>${fmtBytes(p.tx_bytes)}</td></tr>`).join('');
    $('last-update').textContent=new Date().toLocaleTimeString();
    const checks=d.diagnostics||[]; $('diagnostic-strip').innerHTML=checks.slice(0,6).map(c=>`<div class="diag-chip"><span class="${c.ok?'health-ok':'health-bad'}">${c.ok?'✓':'✕'}</span><span>${esc(c.label)}</span></div>`).join('');
  }

  function metricHistoryPath(history,key,{min=0,max=null}={}){
    const points=(history||[]).filter(p=>Number.isFinite(Number(p?.timestamp))&&Number.isFinite(Number(p?.[key])));
    if(!points.length)return '';
    const now=Date.now()/1000, start=now-24*60*60, width=320, height=64;
    const values=points.map(p=>Number(p[key]));
    const top=max==null?Math.max(1,...values):max; const bottom=min; const span=Math.max(.0001,top-bottom);
    const coords=points.map(p=>{const x=Math.max(0,Math.min(width,(Number(p.timestamp)-start)/(24*60*60)*width));const v=Math.max(bottom,Math.min(top,Number(p[key])));const y=height-(v-bottom)/span*height;return [x,y];});
    if(coords.length===1){const [x,y]=coords[0];return `M${x.toFixed(2)} ${y.toFixed(2)}L${Math.min(width,x+.2).toFixed(2)} ${y.toFixed(2)}`;}
    return coords.map(([x,y],i)=>`${i?'L':'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join('');
  }
  function metricHistoryStats(history,key){
    const values=(history||[]).map(p=>Number(p?.[key])).filter(Number.isFinite);
    if(!values.length)return null;
    const sum=values.reduce((acc,value)=>acc+value,0);
    return {min:Math.min(...values),avg:sum/values.length,max:Math.max(...values)};
  }
  function renderHistoryStats(prefix,stats,formatter){
    for(const name of ['min','avg','max']){
      const el=$(`${prefix}-${name}`);
      if(el)el.textContent=stats?formatter(stats[name]):'—';
    }
  }
  function renderMetricsHistory(data){
    const history=(data?.history||[]).filter(p=>Number(p.timestamp)>=Date.now()/1000-24*60*60);
    const cpu=$('cpu-history-line'), mem=$('memory-history-line'), rx=$('network-rx-history-line'), tx=$('network-tx-history-line');
    if(cpu)cpu.setAttribute('d',metricHistoryPath(history,'cpu',{min:0,max:100}));
    if(mem)mem.setAttribute('d',metricHistoryPath(history,'memory',{min:0,max:100}));
    const networkMax=Math.max(1,...history.flatMap(p=>[Number(p.rx||0),Number(p.tx||0)]));
    if(rx)rx.setAttribute('d',metricHistoryPath(history,'rx',{min:0,max:networkMax}));
    if(tx)tx.setAttribute('d',metricHistoryPath(history,'tx',{min:0,max:networkMax}));
    renderHistoryStats('cpu-history',metricHistoryStats(history,'cpu'),value=>`${value.toFixed(1)}%`);
    renderHistoryStats('memory-history',metricHistoryStats(history,'memory'),value=>`${value.toFixed(1)}%`);
    renderHistoryStats('network-rx-history',metricHistoryStats(history,'rx'),fmtRate);
    renderHistoryStats('network-tx-history',metricHistoryStats(history,'tx'),fmtRate);
    document.querySelectorAll('.history-chart').forEach(svg=>svg.classList.toggle('is-empty',history.length<2));
  }
  async function loadMetricsHistory(){
    if(page!=='dashboard')return;
    try{const r=await fetch('/api/metrics/history',{cache:'no-store'});const d=await r.json();if(r.ok)renderMetricsHistory(d);}catch(_){}
  }

  function updateWireGuardControls(d){
    const configured=Boolean(d?.wireguard?.config_exists), running=Boolean(d?.running);
    const start=$('wg-start-button'), restart=$('wg-restart-button'), stop=$('wg-stop-button');
    if(start) start.disabled=!configured||running;
    if(restart) restart.disabled=!configured||!running;
    if(stop) stop.disabled=!configured||!running;
  }

  async function wireGuardControl(action){
    const labels={start:t('dashboard.start','Start'),stop:t('dashboard.stop','Stop'),restart:t('dashboard.restart','Restart')};
    if(action==='stop'&&!confirm(t('dashboard.stop_confirm','Stop WireGuard? Active VPN clients will be disconnected.')))return;
    if(action==='restart'&&!confirm(t('dashboard.restart_confirm','Restart WireGuard? Active VPN clients will reconnect automatically.')))return;
    const buttons=['wg-start-button','wg-restart-button','wg-stop-button'].map($).filter(Boolean); buttons.forEach(b=>b.disabled=true);
    try{
      const r=await fetch(`/api/server/${action}`,{method:'POST'}); const d=await r.json(); if(!r.ok)throw new Error(d.error||`${labels[action]} failed`);
      toast(t(`dashboard.${action}_ok`,`${labels[action]} completed`)); await fetchSnapshot();
    }catch(e){toast(e.message); await fetchSnapshot();}
  }

  function bindWireGuardControls(){
    $('wg-start-button')?.addEventListener('click',()=>wireGuardControl('start'));
    $('wg-restart-button')?.addEventListener('click',()=>wireGuardControl('restart'));
    $('wg-stop-button')?.addEventListener('click',()=>wireGuardControl('stop'));
  }

  let activeServerTab = 'interface';
  let vpsPreflight = null;

  function updateServerTabActions(){
    if(page!=='server')return;
    const configured=Boolean(snapshot?.wireguard?.config_exists);
    const installed=Boolean(snapshot?.wireguard?.installed);
    const configuredInterfaces=(interfacesData.interfaces||[]).filter(item=>item.configured);
    const interfaceTab=activeServerTab==='interface';
    setHidden('edit-server-button', !interfaceTab || !configured);
    setHidden('add-interface-button', !interfaceTab || !installed || configuredInterfaces.length===0);
  }

  function activateServerTab(name){
    if(page!=='server')return;
    const allowed=['interface','routing','vps','config'];
    activeServerTab=allowed.includes(name)?name:'interface';
    document.querySelectorAll('[data-server-tab]').forEach(button=>{
      const active=button.dataset.serverTab===activeServerTab;
      button.classList.toggle('active',active);
      button.setAttribute('aria-selected',active?'true':'false');
      button.tabIndex=active?0:-1;
    });
    document.querySelectorAll('[data-server-tab-panel]').forEach(panel=>{panel.hidden=panel.dataset.serverTabPanel!==activeServerTab;});
    try{sessionStorage.setItem('wgtools.server.tab',activeServerTab);}catch(_){}
    updateServerTabActions();
    if(activeServerTab==='vps')loadVpsList();
  }

  function bindServerTabs(){
    if(page!=='server')return;
    document.querySelectorAll('[data-server-tab]').forEach(button=>{
      button.addEventListener('click',()=>activateServerTab(button.dataset.serverTab));
      button.addEventListener('keydown',event=>{
        if(!['ArrowLeft','ArrowRight'].includes(event.key))return;
        const buttons=[...document.querySelectorAll('[data-server-tab]')].filter(x=>!x.hidden&&!x.disabled);
        const index=buttons.indexOf(button);if(index<0||!buttons.length)return;
        event.preventDefault();const next=buttons[(index+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length];
        activateServerTab(next.dataset.serverTab);next.focus();
      });
    });
    let remembered='interface';try{remembered=sessionStorage.getItem('wgtools.server.tab')||'interface';}catch(_){}
    activateServerTab(remembered);
  }

  let vpsItems = [];
  let vpsEditingId = '';
  let vpsModalMode = 'new';

  function vpsPayload(){
    return {
      name:$('vps-name')?.value.trim()||'',host:$('vps-host')?.value.trim()||'',
      ssh_port:Number($('vps-ssh-port')?.value||22),ssh_user:$('vps-ssh-user')?.value.trim()||'',
      auth_method:$('vps-auth-method')?.value||'password',password:$('vps-password')?.value||'',
      private_key:$('vps-private-key')?.value||'',key_passphrase:$('vps-key-passphrase')?.value||'',
      endpoint_domain:$('vps-endpoint-domain')?.value.trim()||'',relay_port:Number($('vps-relay-port')?.value||51820),
      transport_port:Number($('vps-transport-port')?.value||51900),
    };
  }

  function vpsCredentialPayload(){
    return {auth_method:$('vps-auth-method')?.value||'password',password:$('vps-password')?.value||'',private_key:$('vps-private-key')?.value||'',key_passphrase:$('vps-key-passphrase')?.value||''};
  }

  function setVpsIdentityReadonly(value){
    ['vps-name','vps-host','vps-ssh-port','vps-ssh-user','vps-endpoint-domain','vps-relay-port','vps-transport-port'].forEach(id=>{if($(id))$(id).readOnly=Boolean(value);});
  }

  function resetVpsVerification(){
    vpsPreflight=null;
    if($('vps-save-button'))$('vps-save-button').disabled=true;
    if($('vps-install-button'))$('vps-install-button').disabled=true;
    setHidden('vps-preflight-result',true);operationStatus('vps-preflight-status','');
  }

  function syncVpsAuthFields(){
    const key=$('vps-auth-method')?.value==='key';setHidden('vps-password-wrap',key);setHidden('vps-key-wrap',!key);setHidden('vps-key-passphrase-wrap',!key);
    resetVpsVerification();
  }

  function openVpsModal(item=null,mode='new'){
    const form=$('vps-form');if(!form)return;form.reset();vpsEditingId=item?.id||'';vpsModalMode=mode;
    $('vps-ssh-port').value=String(item?.ssh_port||22);$('vps-ssh-user').value=item?.ssh_user||'root';
    $('vps-name').value=item?.name||'';$('vps-host').value=item?.host||'';$('vps-endpoint-domain').value=item?.endpoint_domain||'';
    $('vps-relay-port').value=String(item?.relay_port||snapshot?.listen_port||snapshot?.config?.interface?.listen_port||51820);
    $('vps-transport-port').value=String(item?.transport_port||51900);
    $('vps-auth-method').value='password';setVpsIdentityReadonly(mode==='install');syncVpsAuthFields();
    setHidden('vps-save-button',true);setHidden('vps-install-button',mode!=='install');
    if($('vps-modal-title'))$('vps-modal-title').textContent=mode==='install'?t('vps.install_title','Install Relay'):t('vps.add_title','Add VPS');
    if($('vps-install-button'))$('vps-install-button').textContent=t('vps.install_relay','Install Relay');
    modalShow('vps-modal',true);setTimeout(()=>$(mode==='install'?'vps-password':'vps-name')?.focus(),30);
  }

  function renderVpsPreflight(data){
    const el=$('vps-preflight-result');if(!el)return;
    const yes=t('common.yes','Yes');
    const agent=data.relay_agent_installed
      ? `<div><dt>${esc(t('vps.agent','Relay Agent'))}</dt><dd>${esc(t('vps.agent_found','Already installed'))} · ${esc(t('vps.saved_short','Saved'))}: ${esc(data.relay_tenant_count||0)} · ${esc(t('vps.active_short','Active'))}: ${esc(data.relay_active_tenant_count||0)}</dd></div>`
      : `<div><dt>${esc(t('vps.agent','Relay Agent'))}</dt><dd>${esc(t('vps.agent_will_install','Will be installed'))}</dd></div>`;
    const portNote=data.ports_adjusted?` <span class="badge warn">${esc(t('vps.ports_adjusted','free ports selected'))}</span>`:'';
    const note=data.reconnect_available
      ? `<div class="inline-note success">${esc(t('vps.reconnect_note','An existing Relay connection created by this WGTools was found. WGTools will reconnect to it; no new tenant or UDP ports will be created.'))}</div>`
      : (data.relay_agent_installed?`<div class="inline-note">${esc(t('vps.multi_tenant_note','The existing Relay Agent will not be replaced. WGTools will create a separate isolated connection for this controller.'))}</div>`:'');
    el.innerHTML=`<div class="vps-preflight-head"><span class="status-dot online"></span><b>${esc(t('vps.check_ok','VPS is compatible'))}</b></div><dl class="kv-list compact"><div><dt>${esc(t('vps.os','Operating system'))}</dt><dd>${esc(data.os_name||'—')}</dd></div><div><dt>${esc(t('vps.arch','Architecture'))}</dt><dd>${esc(data.architecture||'—')}</dd></div><div><dt>${esc(t('vps.privilege','Privileges'))}</dt><dd>${esc(data.privilege_mode||'—')}</dd></div><div><dt>${esc(t('vps.host_key','SSH host key'))}</dt><dd class="mono wrap">${esc(data.host_key_fingerprint||'—')}</dd></div><div><dt>${esc(t('vps.wireguard','WireGuard'))}</dt><dd>${esc(data.wireguard_installed?yes:t('vps.not_installed','Will be installed'))}</dd></div><div><dt>${esc(t('vps.iptables','iptables'))}</dt><dd>${esc(data.iptables_installed?yes:t('vps.not_installed','Will be installed'))}</dd></div>${agent}<div><dt>${esc(t('vps.port_pair','UDP ports'))}</dt><dd class="mono">${esc(data.relay_port)} / ${esc(data.transport_port)}${portNote}</dd></div></dl>${note}`;
    el.hidden=false;
  }

  async function checkVps(){
    const button=$('vps-check-button');if(!button)return;button.disabled=true;
    if($('vps-save-button'))$('vps-save-button').disabled=true;if($('vps-install-button'))$('vps-install-button').disabled=true;
    vpsPreflight=null;setHidden('vps-preflight-result',true);operationStatus('vps-preflight-status',t('vps.checking','Checking SSH access and VPS compatibility…'),'working');
    try{
      const r=await fetch('/api/vps/preflight',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(vpsPayload())});const d=await r.json();if(!r.ok)throw new Error(d.error||t('vps.check_failed','VPS check failed'));
      vpsPreflight=d;
      if(d.relay_port)$('vps-relay-port').value=String(d.relay_port);if(d.transport_port)$('vps-transport-port').value=String(d.transport_port);
      operationStatus('vps-preflight-status','');renderVpsPreflight(d);
      setHidden('vps-install-button',false);$('vps-install-button').disabled=false;
      $('vps-install-button').textContent=d.reconnect_available?t('vps.reconnect_relay','Reconnect Relay'):t('vps.install_relay','Install Relay');
    }catch(e){operationStatus('vps-preflight-status',e.message,'error');}finally{button.disabled=false;}
  }

  function renderVpsList(items){
    const list=$('vps-list'),empty=$('vps-empty');if(!list)return;vpsItems=items||[];if(empty)empty.hidden=vpsItems.length>0;
    list.innerHTML=vpsItems.map(item=>{
      const endpoint=item.endpoint_domain?`${item.endpoint_domain}:${item.relay_port}`:`${item.host}:${item.relay_port}`;
      const installed=item.status==='installed';
      const status=installed?t('vps.status_installed','Relay connected'):t('vps.status_candidate','Ready for installation');
      const meta=[item.os_name||item.os_id||'—',item.architecture||'—',endpoint];
      if(installed&&item.published_interface){
        const transport=item.transport_interface?` · ${item.transport_interface}`:'';
        meta.push(`${item.published_interface}${transport} → ${item.home_transport_ip||'—'} ↔ ${item.relay_transport_ip||'—'}`);
      }
      const side=installed
        ? `<span class="subtle">${esc(t('vps.tenant','Tenant'))}: <span class="mono">${esc((item.tenant_id||'').slice(0,10))}</span></span><button class="btn small" type="button" data-vps-health="${esc(item.id)}">${esc(t('vps.check_link','Check link'))}</button><button class="btn small danger" type="button" data-vps-remove="${esc(item.id)}">${esc(t('vps.delete_installed','Remove VPS'))}</button>`
        : `<span class="subtle">${esc(t('vps.ready_help','SSH credentials are requested again only for installation.'))}</span><button class="btn small primary" type="button" data-vps-install="${esc(item.id)}">${esc(t('vps.install_relay','Install Relay'))}</button><button class="btn small danger" type="button" data-vps-delete="${esc(item.id)}">${esc(t('vps.delete_candidate','Remove'))}</button>`;
      return `<div class="vps-row"><span class="status-dot ${installed?'online':'unknown'}"></span><div class="vps-row-main"><div class="vps-row-title"><b>${esc(item.name)}</b><span class="badge ${installed?'ok':''}">${esc(status)}</span></div><div class="vps-row-meta">${meta.map(x=>`<span>${esc(x)}</span>`).join('')}</div></div><div class="vps-row-side">${side}</div></div>`;
    }).join('');
  }

  async function loadVpsList(){
    if(page!=='server'||!$('vps-list'))return;try{const r=await fetch('/api/vps',{cache:'no-store'});const d=await r.json();if(!r.ok)throw new Error(d.error||'VPS list failed');renderVpsList(d.items||[]);}catch(e){$('vps-list').innerHTML=`<div class="empty">${esc(e.message)}</div>`;}
  }

  async function saveVpsCandidate(event){
    event.preventDefault();if(vpsModalMode==='install')return;if(!vpsPreflight)return;const button=$('vps-save-button');button.disabled=true;
    try{const payload={...vpsPayload(),preflight:vpsPreflight};const r=await fetch('/api/vps/candidates',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const d=await r.json();if(!r.ok)throw new Error(d.error||'Save failed');modalShow('vps-modal',false);toast(t('vps.saved','VPS candidate saved'));await loadVpsList();}catch(e){operationStatus('vps-preflight-status',e.message,'error');}finally{button.disabled=false;}
  }

  async function installVpsRelay(){
    if(!vpsPreflight)return;const button=$('vps-install-button');if(!button)return;button.disabled=true;$('vps-check-button').disabled=true;
    operationStatus('vps-preflight-status',t('vps.installing','Installing Relay Agent and establishing the protected transport tunnel…'),'working');
    let createdCandidate=false;
    try{
      if(!vpsEditingId){
        const savePayload={...vpsPayload(),preflight:vpsPreflight};
        const sr=await fetch('/api/vps/candidates',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(savePayload)});const sd=await sr.json();if(!sr.ok)throw new Error(sd.error||'Could not prepare VPS installation');
        vpsEditingId=sd.item?.id||'';createdCandidate=Boolean(vpsEditingId)&&!Boolean(vpsPreflight?.reconnect_available);if(!vpsEditingId)throw new Error('WGTools did not return a VPS installation id');
      }
      const r=await fetch(`/api/vps/${encodeURIComponent(vpsEditingId)}/install`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(vpsCredentialPayload())});const d=await r.json();if(!r.ok)throw new Error(d.error||'Relay installation failed');
      modalShow('vps-modal',false);toast(d.reconnected?t('vps.reconnect_ok','Existing Relay reconnected successfully'):t('vps.install_ok','Relay installed and management tunnel verified'));await loadVpsList();
    }catch(e){
      if(createdCandidate&&vpsEditingId){try{await fetch(`/api/vps/candidates/${encodeURIComponent(vpsEditingId)}`,{method:'DELETE'});}catch{}vpsEditingId='';}
      operationStatus('vps-preflight-status',e.message,'error');button.disabled=false;
    }finally{$('vps-check-button').disabled=false;}
  }

  async function deleteVpsCandidate(id){
    if(!confirm(t('vps.remove_confirm','Remove this VPS candidate? No remote changes have been made.')))return;try{const r=await fetch(`/api/vps/candidates/${encodeURIComponent(id)}`,{method:'DELETE'});const d=await r.json();if(!r.ok)throw new Error(d.error||'Delete failed');await loadVpsList();}catch(e){toast(e.message);}
  }

  async function removeInstalledVps(id){
    const item=vpsItems.find(x=>x.id===id);
    const message=t('vps.delete_installed_confirm','Remove “{name}” from WGTools? The local Relay transport will be disconnected, but the Relay Agent and tenant on the VPS will be preserved so a WGTools backup can reconnect to it later. Clients using this Relay will stop connecting through it until the state is restored or they are reconfigured.').replace('{name}',item?.name||'VPS');
    if(!confirm(message))return;
    try{
      const r=await fetch(`/api/vps/${encodeURIComponent(id)}`,{method:'DELETE'});const d=await r.json();if(!r.ok)throw new Error(d.error||t('vps.delete_installed_failed','Could not remove VPS from WGTools'));
      toast(t('vps.delete_installed_ok','VPS removed from WGTools. The Relay on the remote VPS was preserved.'),5000);
      await loadVpsList();
    }catch(e){toast(e.message,5000);}
  }

  function bindVps(){
    if(page!=='server')return;
    $('vps-add-button')?.addEventListener('click',()=>openVpsModal());$('vps-auth-method')?.addEventListener('change',syncVpsAuthFields);$('vps-check-button')?.addEventListener('click',checkVps);$('vps-form')?.addEventListener('submit',e=>e.preventDefault());$('vps-install-button')?.addEventListener('click',installVpsRelay);
    $('vps-list')?.addEventListener('click',e=>{
      const del=e.target.closest('[data-vps-delete]');if(del){deleteVpsCandidate(del.dataset.vpsDelete);return;}
      const remove=e.target.closest('[data-vps-remove]');if(remove){removeInstalledVps(remove.dataset.vpsRemove);return;}
      const install=e.target.closest('[data-vps-install]');if(install){const item=vpsItems.find(x=>x.id===install.dataset.vpsInstall);if(item)openVpsModal(item,'install');return;}
      const health=e.target.closest('[data-vps-health]');if(health){checkVpsHealth(health.dataset.vpsHealth);}
    });
    ['vps-name','vps-host','vps-ssh-port','vps-ssh-user','vps-password','vps-private-key','vps-key-passphrase','vps-endpoint-domain','vps-relay-port','vps-transport-port'].forEach(id=>$(id)?.addEventListener('input',resetVpsVerification));
  }

  function renderServer(d){
    const installed=Boolean(d.wireguard?.installed);
    const configured=Boolean(d.wireguard?.config_exists);
    const configuredInterfaces=(interfacesData.interfaces||[]).filter(item=>item.configured);
    setHidden('edit-server-button', !configured);
    setHidden('add-interface-button', !installed || configuredInterfaces.length===0);
    setHidden('interface-manager-card', !installed || configuredInterfaces.length===0);
    setHidden('wireguard-install-card', installed);
    setHidden('create-server-card', !installed || configured || configuredInterfaces.length>0);
    setHidden('configured-server', !configured);
    renderInterfaceManager();

    if(installed && !configured && configuredInterfaces.length===0){
      const uplink=$('setup-uplink'), gateway=$('setup-gateway'), local=$('setup-local-network');
      if(uplink && !uplink.dataset.touched) uplink.value=d.system?.default_uplink||'';
      if(gateway && !gateway.dataset.touched) gateway.value=d.system?.default_gateway||'';
      if(local && !local.dataset.touched) local.value=d.system?.local_network||'';
    }

    if(configured){
      const i=d.config?.interface||{}, x=d.config?.detected||{};
      $('interface-kv').innerHTML=[['Interface',d.interface], [t('server.address','Address'),i.address], [t('server.listen_port','Listen port'),i.listen_port||d.listen_port], [t('server.private_key','Private key'),i.private_key_set?t('server.private_hidden','Configured (hidden)'):t('server.not_set','Not set')], [t('server.save_config','SaveConfig'),i.save_config||'false']].map(([a,b])=>`<div><dt>${esc(a)}</dt><dd>${esc(b||'—')}</dd></div>`).join('');
      $('routing-kv').innerHTML=[[t('server.vpn_network','VPN network'),x.vpn_network],[t('server.policy_table','Policy table'),x.policy_table],[t('server.uplink','Uplink interface'),x.uplink_interface||d.system?.default_uplink],[t('server.gateway','Gateway'),x.gateway||d.system?.default_gateway],[t('server.local_network','Local network'),x.local_network||d.system?.local_network],[t('server.ip_forwarding','IPv4 forwarding'),d.system?.ip_forwarding?t('common.enabled','Enabled'):t('common.disabled','Disabled')]].map(([a,b])=>`<div><dt>${esc(a)}</dt><dd>${esc(b||'—')}</dd></div>`).join('');
      renderRoutes(d);
      renderFirewall(d);
    }
    renderDiagnostics(d.diagnostics||[]);
    updateServerTabActions();
  }


  function routeTypeText(category){
    if(category==='server')return t('server.route_managed_server','Server setting');
    if(category==='site_to_site')return t('server.route_managed_peer','Site-to-site peer');
    return t('server.route_custom','Custom');
  }

  function routeViaText(r){
    const parts=[]; if(r.via)parts.push(`${t('server.via_word','via')} ${r.via}`); if(r.device)parts.push(`${t('server.dev_word','dev')} ${r.device}`); return parts.join(' · ')||'—';
  }

  function renderRoutes(d){
    const body=$('route-body'); if(!body)return;
    const routes=d.route_items||[];
    if(!routes.length){body.innerHTML=`<tr><td colspan="5" class="empty">${esc(t('server.no_routes','No routes detected'))}</td></tr>`;return;}
    body.innerHTML=routes.map((r,index)=>`<tr>
      <td class="mono">${esc(r.network||'default')}</td>
      <td class="mono wrap">${esc(routeViaText(r))}</td>
      <td class="mono">${esc(r.table||'main')}</td>
      <td><span class="tag">${esc(routeTypeText(r.category))}</span></td>
      <td>${r.editable?`<div class="action-row"><button class="btn small" data-route-action="edit" data-route-index="${index}">${esc(t('common.edit','Edit'))}</button><button class="btn small danger" data-route-action="delete" data-route-index="${index}">${esc(t('common.delete','Delete'))}</button></div>`:`<span class="subtle">${esc(t('server.managed_automatically','Managed automatically'))}</span>`}</td>
    </tr>`).join('');
  }

  function firewallTypeText(item){
    if(item.category==='server')return t('server.rule_managed_server','Server setting');
    if(item.category==='access'&&item.access?.managed_tag&&item.access?.action==='ACCEPT')return t('server.rule_client_exception','Client exception');
    if(item.category==='access'&&item.access?.managed_tag)return t('server.rule_client_policy','Client policy');
    if(item.category==='access')return t('server.rule_access','Access rule');
    return t('server.rule_advanced','Advanced');
  }

  function commandAction(command){
    const c=String(command||''); if(c.includes('MASQUERADE'))return 'MASQUERADE'; const m=c.match(/\s-j\s+(ACCEPT|REJECT|DROP)\b/); return m?m[1]:'—';
  }

  function renderFirewall(d){
    const body=$('firewall-body'); if(!body)return;
    const rules=d.firewall_items||[];
    if(!rules.length){body.innerHTML=`<tr><td colspan="6" class="empty">${esc(t('server.no_firewall','No firewall rules detected'))}</td></tr>`;return;}
    body.innerHTML=rules.map((r,index)=>{
      const a=r.access||{}; const simple=r.category==='access';
      const source=simple?(a.source||t('server.any','Any')):'—';
      const destination=simple?(a.destination||t('server.any','Any')):'—';
      const action=simple?(a.action||'—'):commandAction(r.command);
      const details=simple?[a.protocol&&a.protocol!=='any'?String(a.protocol).toUpperCase():'',a.destination_port?`${t('server.port_word','port')} ${a.destination_port}`:''].filter(Boolean).join(' · ')||'—':r.command;
      return `<tr>
        <td><span class="tag">${esc(firewallTypeText(r))}</span></td>
        <td class="mono">${esc(source)}</td><td class="mono">${esc(destination)}</td><td class="mono">${esc(action)}</td>
        <td class="${simple?'':'mono wrap'}">${esc(details)}</td>
        <td>${r.editable?`<div class="action-row"><button class="btn small" data-firewall-action="edit" data-firewall-index="${index}">${esc(t('common.edit','Edit'))}</button><button class="btn small danger" data-firewall-action="delete" data-firewall-index="${index}">${esc(t('common.delete','Delete'))}</button></div>`:`<span class="subtle">${esc(r.category==='advanced'?t('server.use_raw_editor','Use raw editor'):t('server.managed_automatically','Managed automatically'))}</span>`}</td>
      </tr>`;
    }).join('');
  }

  function openRouteEditor(item=null){
    const form=$('route-edit-form'); if(!form)return;
    form.dataset.mode=item?'edit':'create'; form.dataset.originalCommand=item?.command||'';
    $('route-edit-title').textContent=item?t('server.edit_route','Edit route'):t('server.add_route','Add route');
    $('route-network').value=item?.network||''; $('route-gateway').value=item?.via||''; $('route-device').value=item?.device||''; $('route-table').value=item?.table||'main';
    operationStatus('route-edit-status',''); modalShow('route-edit-modal',true); setTimeout(()=>$('route-network')?.focus(),30);
  }

  function routePayload(){
    return {network:$('route-network').value.trim(),gateway:$('route-gateway').value.trim(),device:$('route-device').value.trim(),table:$('route-table').value.trim()||'main'};
  }

  async function saveRoute(event){
    event.preventDefault(); const form=$('route-edit-form'), button=$('route-edit-save'); if(!form||!button)return;
    const editing=form.dataset.mode==='edit'; const payload=routePayload(); if(editing)payload.original_command=form.dataset.originalCommand;
    if(!confirm(t('server.route_apply_confirm','Save this route and apply it now? WireGuard will be restarted briefly and a backup will be created.')))return;
    button.disabled=true; operationStatus('route-edit-status',t('server.applying_rule','Creating backup and applying…'),'working');
    try{
      const r=await fetch(editing?'/api/server/routes/update':'/api/server/routes/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}); const d=await r.json(); if(!r.ok)throw new Error(d.error||'Operation failed');
      await fetchSnapshot(false); modalShow('route-edit-modal',false); toast(t('server.route_saved','Route saved and applied.'));
    }catch(e){operationStatus('route-edit-status',e.message,'error');toast(e.message);}finally{button.disabled=false;}
  }

  async function deleteRoute(item){
    if(!item?.editable)return; if(!confirm(t('server.delete_route_confirm','Delete this custom route and apply the change?')))return;
    try{const r=await fetch('/api/server/routes/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({original_command:item.command})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Delete failed');toast(t('server.route_deleted','Route deleted.'));await fetchSnapshot(false);}catch(e){toast(e.message);}
  }

  function openAccessRuleEditor(item=null){
    const form=$('access-rule-form'); if(!form)return; const a=item?.access||{};
    form.dataset.mode=item?'edit':'create'; form.dataset.originalCommand=item?.command||'';
    $('access-rule-title').textContent=item?t('server.edit_access_rule','Edit access rule'):t('server.add_access_rule','Add access rule');
    $('access-source').value=a.source||''; $('access-destination').value=a.destination||''; $('access-action').value=a.action||'REJECT'; $('access-protocol').value=a.protocol||'any'; $('access-dport').value=a.destination_port||'';
    operationStatus('access-rule-status',''); modalShow('access-rule-modal',true); setTimeout(()=>$('access-source')?.focus(),30);
  }

  function accessPayload(){
    return {source:$('access-source').value.trim(),destination:$('access-destination').value.trim(),action:$('access-action').value,protocol:$('access-protocol').value,destination_port:$('access-dport').value.trim()};
  }

  async function saveAccessRule(event){
    event.preventDefault(); const form=$('access-rule-form'), button=$('access-rule-save'); if(!form||!button)return;
    const editing=form.dataset.mode==='edit'; const payload=accessPayload(); if(editing)payload.original_command=form.dataset.originalCommand;
    if(!confirm(t('server.access_apply_confirm','Save this firewall rule and apply it now? WireGuard will be restarted briefly and a backup will be created.')))return;
    button.disabled=true; operationStatus('access-rule-status',t('server.applying_rule','Creating backup and applying…'),'working');
    try{
      const r=await fetch(editing?'/api/server/access-rules/update':'/api/server/access-rules/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}); const d=await r.json(); if(!r.ok)throw new Error(d.error||'Operation failed');
      await fetchSnapshot(false); modalShow('access-rule-modal',false); toast(t('server.access_rule_saved','Access rule saved and applied.'));
    }catch(e){operationStatus('access-rule-status',e.message,'error');toast(e.message);}finally{button.disabled=false;}
  }

  async function deleteAccessRule(item){
    if(!item?.editable)return; if(!confirm(t('server.delete_access_confirm','Delete this access rule and apply the change?')))return;
    try{const r=await fetch('/api/server/access-rules/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({original_command:item.command})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Delete failed');toast(t('server.access_rule_deleted','Access rule deleted.'));await fetchSnapshot(false);}catch(e){toast(e.message);}
  }

  function bindServerRules(){
    $('add-route-button')?.addEventListener('click',()=>openRouteEditor()); $('route-edit-form')?.addEventListener('submit',saveRoute);
    $('route-body')?.addEventListener('click',e=>{const b=e.target.closest('[data-route-action]');if(!b)return;const item=snapshot?.route_items?.[Number(b.dataset.routeIndex)];if(!item)return;if(b.dataset.routeAction==='edit')openRouteEditor(item);else if(b.dataset.routeAction==='delete')deleteRoute(item);});
    $('add-access-rule-button')?.addEventListener('click',()=>openAccessRuleEditor()); $('access-rule-form')?.addEventListener('submit',saveAccessRule);
    $('firewall-body')?.addEventListener('click',e=>{const b=e.target.closest('[data-firewall-action]');if(!b)return;const item=snapshot?.firewall_items?.[Number(b.dataset.firewallIndex)];if(!item)return;if(b.dataset.firewallAction==='edit')openAccessRuleEditor(item);else if(b.dataset.firewallAction==='delete')deleteAccessRule(item);});
  }


  function setPolicyFieldsEnabled(enabled){
    ['server-edit-policy-table','server-edit-gateway'].forEach(id=>{const el=$(id);if(el)el.disabled=!enabled;});
    const box=$('server-policy-fields'); if(box)box.classList.toggle('disabled-fields',!enabled);
  }

  function openServerEditor(){
    if(!snapshot?.wireguard?.config_exists)return;
    const i=snapshot.config?.interface||{}, x=snapshot.config?.detected||{};
    $('server-edit-interface').value=snapshot.interface||'wg0';
    const activeItem=activeInterfaceItem();
    $('server-edit-display-name').value=(activeItem?.display_name&&activeItem.display_name!==snapshot.interface)?activeItem.display_name:'';
    $('server-edit-vpn-network').value=x.vpn_network||'';
    $('server-edit-address').value=i.address||'';
    $('server-edit-port').value=i.listen_port||snapshot.listen_port||51820;
    $('server-edit-uplink').value=x.uplink_interface||snapshot.system?.default_uplink||'';
    $('server-edit-local-network').value=x.local_network||snapshot.system?.local_network||'';
    const policy=Boolean(x.policy_table);
    $('server-edit-policy-enabled').checked=policy;
    $('server-edit-policy-table').value=x.policy_table||'200';
    $('server-edit-gateway').value=x.gateway||snapshot.system?.default_gateway||'';
    $('server-edit-ip-forwarding').checked=Boolean(snapshot.system?.ip_forwarding);
    $('server-edit-forward-from').checked=x.forward_from_vpn !== false;
    $('server-edit-forward-to').checked=x.forward_to_vpn !== false;
    $('server-edit-nat').checked=Boolean(x.nat_enabled);
    setPolicyFieldsEnabled(policy);
    operationStatus('server-edit-status','');
    modalShow('server-edit-modal',true);
  }

  async function applyServerSettings(event){
    event.preventDefault();
    const button=$('server-edit-save'); if(!button)return;
    const policy=$('server-edit-policy-enabled').checked;
    const payload={
      vpn_network:$('server-edit-vpn-network').value.trim(),
      server_address:$('server-edit-address').value.trim(),
      listen_port:Number($('server-edit-port').value),
      uplink_interface:$('server-edit-uplink').value.trim(),
      gateway:policy?$('server-edit-gateway').value.trim():'',
      local_network:$('server-edit-local-network').value.trim(),
      policy_table:policy?$('server-edit-policy-table').value.trim():'',
      nat_enabled:$('server-edit-nat').checked,
      ip_forwarding:$('server-edit-ip-forwarding').checked,
      forward_from_vpn:$('server-edit-forward-from').checked,
      forward_to_vpn:$('server-edit-forward-to').checked,
    };
    if(!confirm(t('server.apply_confirm','Save these server settings and apply them now? WireGuard will be restarted briefly. A backup is created first and WGTools will roll back automatically if the new configuration does not start.')))return;
    button.disabled=true;
    operationStatus('server-edit-status',t('server.applying_settings','Validating settings, creating backup and applying…'),'working');
    try{
      const r=await fetch('/api/server/settings/apply',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const d=await r.json(); if(!r.ok)throw new Error(d.error||t('server.settings_apply_failed','Server settings could not be applied'));
      const iface=snapshot?.interface||document.body.dataset.interface||'wg0';
      const displayName=$('server-edit-display-name').value.trim();
      const nr=await fetch('/api/interfaces/name',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({interface:iface,display_name:displayName})});
      const nd=await nr.json(); if(!nr.ok)throw new Error(nd.error||t('interfaces.rename_failed','Interface display name could not be saved'));
      operationStatus('server-edit-status',t('server.settings_applied','Server settings saved and applied successfully.'),'success');
      toast(t('server.settings_applied','Server settings saved and applied successfully.'));
      await fetchInterfaces(true);
      await fetchSnapshot(false);
      setTimeout(()=>modalShow('server-edit-modal',false),450);
    }catch(e){operationStatus('server-edit-status',e.message,'error');toast(e.message);}finally{button.disabled=false;}
  }

  function bindServerEditor(){
    $('edit-server-button')?.addEventListener('click',openServerEditor);
    $('server-edit-form')?.addEventListener('submit',applyServerSettings);
    $('server-edit-policy-enabled')?.addEventListener('change',e=>setPolicyFieldsEnabled(e.currentTarget.checked));
  }

  function renderDiagnostics(checks){ const el=$('diagnostics-list'); if(!el)return; el.innerHTML=checks.map(c=>`<div class="diag-row"><span class="${c.ok?'health-ok':'health-bad'}">${c.ok?'✓':'✕'}</span><b>${esc(c.label)}</b><span class="diag-detail">${esc(c.detail||'')}</span></div>`).join(''); }

  function clientGroups(){ return snapshot?.client_groups||[]; }
  function groupById(id){ return clientGroups().find(g=>String(g.id||'')===String(id||''))||null; }
  function accessWord(value){ return value==='block'?t('groups.blocked','Blocked'):t('groups.allowed','Allowed'); }
  function renderGroupSelect(select,selected='',includeNone=true){
    if(!select)return;
    const options=[];
    if(includeNone)options.push(`<option value="">${esc(t('groups.no_group','No group'))}</option>`);
    for(const g of clientGroups())options.push(`<option value="${esc(g.id)}">${esc(g.name||g.id)}</option>`);
    select.innerHTML=options.join(''); select.value=selected||'';
  }
  function clientQuickSearchValue(){ return String($('client-quick-search')?.value||'').trim().toLocaleLowerCase(); }
  function clientMatchesQuickSearch(peer){
    const query=clientQuickSearchValue();
    if(!query)return true;
    const statusBits=[];
    if(peer?.schedule_disabled)statusBits.push(t('clients.status_schedule_blocked','Blocked by schedule'),t('clients.schedule_blocked_short','Schedule · blocked'));
    else if(peer?.expired_disabled)statusBits.push(t('clients.status_expired_disabled','Expired · disabled'),t('clients.expired_disabled_short','Expired · disabled'));
    else statusBits.push(online(peer)?t('common.online','Online'):t('common.offline','Offline'));
    const haystack=[
      peer?.name, peer?.group_name, peer?.vpn_address, (peer?.remote_networks||[]).join(' '),
      peer?.persistent_keepalive, peer?.endpoint, peer?.client_endpoint, relayItems().find(item=>item.id===peer?.relay_vps_id)?.name, typeOf(peer), ...statusBits,
      peer?.preshared_key_enabled?t('clients.psk_short','PSK'):'',
      peer?.access_schedule_enabled?t('clients.schedule_short','Schedule'):'',
    ].map(value=>String(value||'').toLocaleLowerCase()).join(' ');
    return haystack.includes(query);
  }
  function syncClientQuickSearchClear(){
    const clear=$('client-quick-search-clear');
    if(clear)clear.hidden=!String($('client-quick-search')?.value||'').length;
  }
  function renderClients(d){
    const peers=d.peers||[]; const body=$('client-body'); const add=$('add-client-button'); const manage=$('manage-groups-button');
    if(add)add.disabled=!d.wireguard?.config_exists; if(manage)manage.disabled=!d.wireguard?.config_exists; syncClientQuickSearchClear();
    if(!peers.length){body.innerHTML=`<tr><td colspan="9" class="empty">${esc(t('clients.no_peers','No peers found'))}</td></tr>`;return;}
    const visible=peers.map((p,index)=>({p,index})).filter(item=>clientMatchesQuickSearch(item.p));
    if(!visible.length){body.innerHTML=`<tr><td colspan="9" class="empty">${esc(t('clients.quick_search_empty','No clients match the search'))}</td></tr>`;return;}
    body.innerHTML=visible.map(({p,index})=>{
      const grouped=Boolean(p.group_id&&p.group_name); const groupCell=grouped?`<span class="group-badge">${esc(p.group_name)}</span>${p.group_config_differs?`<span class="group-config-warning" data-tooltip="${esc(t('groups.config_differs_short','Client config differs from group defaults'))}">⚠</span>`:''}`:'—';
      const metaBits=[]; if(p.preshared_key_enabled)metaBits.push(t('clients.psk_short','PSK')); if(p.connection_mode==='relay'){const relay=relayItems().find(item=>item.id===p.relay_vps_id);metaBits.push(`${t('clients.relay_short','Relay')}: ${relay?.name||t('clients.relay_unknown','unavailable')}`);} if(p.expired_disabled)metaBits.push(t('clients.expired_disabled_short','Expired · disabled')); else if(Number(p.expires_at||0)>0)metaBits.push(expiryShort(Number(p.expires_at))); if(p.access_schedule_enabled)metaBits.push(p.schedule_disabled?t('clients.schedule_blocked_short','Schedule · blocked'):t('clients.schedule_short','Schedule'));
      const metaSuffix=metaBits.length?` · ${metaBits.map(esc).join(' · ')}`:'';
      return `<tr>
      <td><div class="peer-name">${esc(p.name||'Unnamed')}</div><div class="subtle">${esc(typeOf(p))} · ${p.managed?esc(t('clients.managed','WGTools managed')):esc(t('clients.existing','Existing peer'))}${metaSuffix}</div></td>
      <td>${(p.remote_networks||[]).length?'—':groupCell}</td>
      <td class="mono">${esc(p.vpn_address||'—')}</td>
      <td class="wrap">${(p.remote_networks||[]).length?(p.remote_networks||[]).map(n=>`<span class="tag mono">${esc(n)}</span>`).join(''):'—'}</td>
      <td>${esc(p.persistent_keepalive||'—')}</td><td>${statusHtml(p)}</td><td>${esc(ago(p.latest_handshake))}</td><td>${fmtBytes(p.rx_bytes)} / ${fmtBytes(p.tx_bytes)}</td>
      <td><div class="action-row"><button class="btn small icon-action-btn" data-client-action="duplicate" data-client-index="${index}" data-tooltip="${esc(t('clients.duplicate','Duplicate'))}" aria-label="${esc(t('clients.duplicate','Duplicate'))}">＋</button>${p.managed?`<button class="btn small" data-client-action="config" data-client-index="${index}">${esc(t('common.config','Config'))}</button>`:''}<button class="btn small" data-client-action="edit" data-client-index="${index}">${esc(t('common.edit','Edit'))}</button><button class="btn small danger icon-action-btn client-delete-compact" data-client-action="delete" data-client-index="${index}" data-tooltip="${esc(t('common.delete','Delete'))}" aria-label="${esc(t('common.delete','Delete'))}">−</button></div></td>
    </tr>`}).join('');
  }

  function splitList(value){ return String(value||'').split(/[\n,]+/).map(x=>x.trim()).filter(Boolean); }
  function sameList(a,b){ const x=[...(a||[])].sort(), y=[...(b||[])].sort(); return x.length===y.length && x.every((v,i)=>v===y[i]); }
  function modalShow(id,show=true){ const el=$(id); if(el)el.hidden=!show; document.body.style.overflow=show?'hidden':''; }
  const CLIENT_EDITOR_TABS=['basic','policy','config','security'];
  function activateClientTab(name,focusId=''){
    let target=CLIENT_EDITOR_TABS.includes(name)?name:'basic';
    const wanted=$(`client-tab-button-${target}`); if(!wanted||wanted.hidden||wanted.disabled)target='basic';
    document.querySelectorAll('[data-client-tab]').forEach(button=>{const active=button.dataset.clientTab===target;button.classList.toggle('active',active);button.setAttribute('aria-selected',active?'true':'false');button.tabIndex=active?0:-1;});
    document.querySelectorAll('[data-client-tab-panel]').forEach(panel=>{panel.hidden=panel.dataset.clientTabPanel!==target;});
    const body=document.querySelector('.client-editor-body'); if(body)body.scrollTop=0;
    if(focusId)setTimeout(()=>$(`${focusId}`)?.focus(),20);
  }
  function syncClientTabAvailability(){
    const form=$('client-editor-form'); const managed=form?.dataset.managed==='true'; const site=$('client-type')?.value==='site_to_site'; const grouped=Boolean($('client-group')?.value)&&managed&&!site;
    const visibility={basic:true,policy:grouped,config:managed,security:managed};
    for(const name of CLIENT_EDITOR_TABS){const button=$(`client-tab-button-${name}`);if(button)button.hidden=!visibility[name];}
    const active=document.querySelector('[data-client-tab].active')?.dataset.clientTab||'basic'; if(!visibility[active])activateClientTab('basic');
  }
  const ENDPOINT_HISTORY_KEY='wgtools.endpointHistory';
  function serverListenPort(){ return Number(snapshot?.listen_port||snapshot?.config?.interface?.listen_port||51820); }
  function relayItems(){ return (snapshot?.vps_relays||[]).filter(item=>item&&item.status==='installed'); }
  function relayEndpoint(item){
    if(!item)return {host:'',port:0,text:''};
    const host=String(item.endpoint_domain||item.host||'').trim(); const port=Number(item.relay_port||0);
    return {host,port,text:host&&port?`${host}:${port}`:''};
  }
  function renderClientRelaySelect(selected=''){
    const select=$('client-relay-vps'); if(!select)return; const items=relayItems();
    select.innerHTML=items.map(item=>`<option value="${esc(item.id)}">${esc(item.name||item.host||item.id)} · ${esc(relayEndpoint(item).text||'—')}</option>`).join('');
    if(selected&&items.some(item=>item.id===selected))select.value=selected; else if(items.length)select.value=items[0].id;
  }
  function selectedClientRelay(){ const id=$('client-relay-vps')?.value||''; return relayItems().find(item=>item.id===id)||null; }
  function syncClientConnectionFields(){
    const form=$('client-editor-form'); const managed=form?.dataset.managed==='true'; const items=relayItems(); const hasRelay=managed&&items.length>0;
    setHidden('client-relay-connection-section',!hasRelay);
    const mode=hasRelay?($('client-connection-mode')?.value||'direct'):'direct';
    if($('client-connection-mode')&&!hasRelay)$('client-connection-mode').value='direct';
    const relayMode=hasRelay&&mode==='relay'; setHidden('client-relay-vps-field',!relayMode); setHidden('client-relay-endpoint-note',!relayMode);
    const host=$('client-server-host'),port=$('client-server-port');
    if(!managed)return;
    if(relayMode){
      if(form&&form.dataset.connectionPrevious!=='relay'){form.dataset.directHost=host?.value||'';form.dataset.directPort=String(port?.value||serverListenPort());}
      const relay=selectedClientRelay(); const endpoint=relayEndpoint(relay);
      if(host){host.value=endpoint.host;host.readOnly=true;host.required=false;} if(port){port.value=String(endpoint.port||serverListenPort());port.readOnly=true;}
      const note=$('client-relay-endpoint-note'); if(note)note.textContent=t('clients.relay_endpoint_note','The generated client config will connect to {endpoint}. The WireGuard server itself remains on this WGTools host.').replace('{endpoint}',endpoint.text||'—');
    }else{
      if(host){host.readOnly=false;host.required=true;if(form?.dataset.connectionPrevious==='relay')host.value=form.dataset.directHost||'';}
      if(port){port.value=String(form?.dataset.directPort||serverListenPort());port.readOnly=true;}
    }
    if(form)form.dataset.connectionPrevious=relayMode?'relay':'direct';
  }
  function loadEndpointHistory(){
    try{ const value=JSON.parse(localStorage.getItem(ENDPOINT_HISTORY_KEY)||'[]'); return Array.isArray(value)?value.filter(x=>typeof x==='string'&&x.trim()).slice(0,12):[]; }
    catch{return [];}
  }
  function saveEndpointHistory(host){
    const value=String(host||'').trim(); if(!value)return;
    const next=[value,...loadEndpointHistory().filter(x=>x!==value)].slice(0,12);
    try{localStorage.setItem(ENDPOINT_HISTORY_KEY,JSON.stringify(next));}catch{}
    renderEndpointHistory();
  }
  function renderEndpointHistory(){ const list=$('client-endpoint-history'); if(list)list.innerHTML=loadEndpointHistory().map(host=>`<option value="${esc(host)}"></option>`).join(''); }
  function splitEndpoint(endpoint){
    const value=String(endpoint||'').trim(); const fallbackPort=serverListenPort();
    if(!value)return {host:'',port:fallbackPort};
    const bracket=value.match(/^\[([^\]]+)\](?::(\d+))?$/); if(bracket)return {host:`[${bracket[1]}]`,port:Number(bracket[2]||fallbackPort)};
    const m=value.match(/^(.*):(\d+)$/); if(m&&m[1])return {host:m[1],port:Number(m[2])};
    return {host:value,port:fallbackPort};
  }
  function joinEndpoint(host,port){ const h=String(host||'').trim(); return h?`${h}:${Number(port||serverListenPort())}`:''; }
  function siteToSiteNetworks(){
    const out=[]; const seen=new Set();
    for(const peer of (snapshot?.peers||[]))for(const raw of (peer?.remote_networks||[])){const value=String(raw||'').trim();if(!value||seen.has(value))continue;seen.add(value);out.push(value);}
    return out;
  }
  function localProtectedNetworks(){ const lan=snapshot?.config?.detected?.local_network||snapshot?.system?.local_network; return [lan,...siteToSiteNetworks()].filter(Boolean); }
  function presetRoutes(preset){
    const vpn=snapshot?.config?.detected?.vpn_network; const lan=snapshot?.config?.detected?.local_network||snapshot?.system?.local_network; const site=siteToSiteNetworks();
    if(preset==='full'||preset==='full_except_local')return ['0.0.0.0/0'];
    if(preset==='vpn')return vpn?[vpn]:[];
    if(preset==='vpn_lan')return [vpn,lan,...site].filter(Boolean);
    return [];
  }
  function routePresetFor(routes, protectLocal=false){
    const vpn=snapshot?.config?.detected?.vpn_network; const lan=snapshot?.config?.detected?.local_network||snapshot?.system?.local_network; const list=routes||[]; const site=siteToSiteNetworks();
    if(protectLocal&&list.includes('0.0.0.0/0'))return 'full_except_local';
    if(sameList(list,['0.0.0.0/0']))return 'full';
    if(vpn&&sameList(list,[vpn]))return 'vpn';
    if(vpn&&sameList(list,[vpn,lan,...site].filter(Boolean)))return 'vpn_lan';
    return 'custom';
  }
  function syncRoutePresetFields(){
    const preset=$('client-route-preset')?.value; const grouped=Boolean($('client-group')?.value); const protectLocal=preset==='full_except_local'&&!grouped;
    setHidden('client-local-access-exceptions-field',!protectLocal); setHidden('client-protected-networks-reference',!protectLocal);
    if(!protectLocal&&$('client-local-access-exceptions'))$('client-local-access-exceptions').value='';
    const list=$('client-protected-networks-list'); if(list)list.textContent=protectLocal?localProtectedNetworks().join('\n'):'';
  }
  function applyRoutePreset(clearCustom=false){
    const preset=$('client-route-preset')?.value; const field=$('client-allowed-ips'); if(!field)return; syncRoutePresetFields();
    if(preset==='custom'){if(clearCustom)field.value='';return;} field.value=presetRoutes(preset).join('\n');
  }
  function setClientEditorManaged(managed){
    setHidden('client-basic-managed-fields',!managed); setHidden('client-config-fields',!managed); setHidden('client-managed-options-section',!managed); setHidden('unmanaged-client-note',managed);
    const host=$('client-server-host'),allowed=$('client-allowed-ips'); if(host){host.required=managed;host.disabled=!managed;} if(allowed){allowed.required=managed;allowed.disabled=!managed;}
    syncClientTabAvailability(); syncClientConnectionFields();
  }
  function syncClientTypeFields(){
    const siteToSite=$('client-type')?.value==='site_to_site'; setHidden('client-remote-networks-field',!siteToSite);
    const remote=$('client-remote-networks');if(remote)remote.required=siteToSite;
    setHidden('client-group-field',siteToSite||$('client-editor-form')?.dataset.managed!=='true');
    if(siteToSite&&$('client-group'))$('client-group').value='';
    syncClientGroupFields(); syncClientExpiryFields(); syncClientScheduleFields();
  }
  function uniqueDuplicateName(base){
    const suffix=t('clients.duplicate_suffix','copy'); const stem=String(base||'Peer').trim()||'Peer';
    const used=new Set((snapshot?.peers||[]).map(p=>String(p.name||'').trim().toLocaleLowerCase())); let candidate=`${stem} ${suffix}`; let n=2; while(used.has(candidate.toLocaleLowerCase()))candidate=`${stem} ${suffix} ${n++}`; return candidate;
  }
  function policySelectOptions(select,mode,current,groupValue){
    if(!select)return; const items=[];
    if(mode==='inherit')items.push({v:'inherit',label:`${t('groups.inherit','Inherit')} (${accessWord(groupValue)})`});
    items.push({v:'allow',label:t('groups.allow','Allow')},{v:'block',label:t('groups.block','Block')});
    select.innerHTML=items.map(x=>`<option value="${x.v}">${esc(x.label)}</option>`).join('');
    select.value=items.some(x=>x.v===current)?current:(mode==='inherit'?'inherit':'allow');
  }
  function effectiveClientPolicy(){
    const group=groupById($('client-group')?.value); if(!group)return null; const gp=group.policy||{}; const mode=$('client-policy-mode')?.value||'inherit';
    const internetValue=$('client-internet-access')?.value||'inherit'; const localValue=$('client-local-access')?.value||'inherit';
    const internet=mode==='inherit'&&internetValue==='inherit'?(gp.internet_access||'allow'):internetValue;
    const local=mode==='inherit'&&localValue==='inherit'?(gp.local_access||'allow'):localValue;
    const groupAllow=mode==='inherit'?(gp.allow||[]):[]; const groupDeny=mode==='inherit'?(gp.deny||[]):[];
    return {internet,local,allow:[...groupAllow,...splitList($('client-policy-allow')?.value)],deny:[...groupDeny,...splitList($('client-policy-deny')?.value)]};
  }
  function renderClientPolicyPreview(){
    const el=$('client-policy-preview'); const policy=effectiveClientPolicy(); if(!el)return; if(!policy){el.innerHTML='';return;}
    const allow=policy.allow.length?policy.allow.join(', '):t('groups.none','None'); const deny=policy.deny.length?policy.deny.join(', '):t('groups.none','None');
    el.innerHTML=`<div><span>${esc(t('groups.internet_access','Internet access'))}</span><b class="${policy.internet==='allow'?'policy-ok':'policy-block'}">${esc(accessWord(policy.internet))}</b></div><div><span>${esc(t('groups.local_access','Local networks'))}</span><b class="${policy.local==='allow'?'policy-ok':'policy-block'}">${esc(accessWord(policy.local))}</b></div><div><span>${esc(t('groups.effective_allow','Allowed exceptions'))}</span><code>${esc(allow)}</code></div><div><span>${esc(t('groups.effective_deny','Blocked exceptions'))}</span><code>${esc(deny)}</code></div>`;
  }
  function syncClientGroupPolicyMode(){
    const group=groupById($('client-group')?.value); const mode=$('client-policy-mode')?.value||'inherit'; if(!group)return;
    const internet=$('client-internet-access')?.value||'inherit', local=$('client-local-access')?.value||'inherit';
    policySelectOptions($('client-internet-access'),mode,internet,group.policy?.internet_access||'allow'); policySelectOptions($('client-local-access'),mode,local,group.policy?.local_access||'allow');
    const allowLabel=$('client-policy-allow-label'),denyLabel=$('client-policy-deny-label');
    if(allowLabel)allowLabel.textContent=mode==='inherit'?t('groups.additional_allowed','Additional allowed addresses'):t('groups.allowed_addresses','Allowed addresses / networks');
    if(denyLabel)denyLabel.textContent=mode==='inherit'?t('groups.additional_blocked','Additional blocked addresses'):t('groups.blocked_addresses','Blocked addresses / networks');
    renderClientPolicyPreview();
  }
  function clientFormDiffersFromGroup(){
    const form=$('client-editor-form'),group=groupById($('client-group')?.value); if(form?.dataset.mode!=='edit'||!group||$('client-config-override')?.checked)return false;
    const d=group.resolved_defaults||group.defaults||{};
    return ($('client-route-preset')?.value||'')!==(d.route_preset||'full')
      || !sameList(splitList($('client-allowed-ips')?.value),(d.client_allowed_ips||presetRoutes(d.route_preset||'full')))
      || !sameList(splitList($('client-dns')?.value),(d.dns||[]))
      || Number($('client-keepalive')?.value||0)!==Number(d.persistent_keepalive??25);
  }
  function setClientConfigFieldsDisabled(disabled){
    for(const id of ['client-route-preset','client-dns','client-allowed-ips','client-keepalive']){const el=$(id);if(el)el.disabled=Boolean(disabled);}
  }
  function syncClientGroupConfigMode(){
    const form=$('client-editor-form'); const group=groupById($('client-group')?.value); const grouped=Boolean(group)&&form?.dataset.managed==='true'&&$('client-type')?.value!=='site_to_site';
    setHidden('client-group-defaults-wrap',!grouped);
    if(!grouped){setClientConfigFieldsDisabled(false);setHidden('client-group-config-warning',true);setHidden('apply-group-defaults-button',true);return;}
    const custom=Boolean($('client-config-override')?.checked); setClientConfigFieldsDisabled(!custom);
    const differs=!custom&&clientFormDiffersFromGroup(); setHidden('client-group-config-warning',!differs); setHidden('apply-group-defaults-button',!differs);
  }
  function syncClientGroupConfigWarning(){syncClientGroupConfigMode();}
  function syncClientGroupFields(){
    const form=$('client-editor-form'); const managed=form?.dataset.managed==='true'; const site=$('client-type')?.value==='site_to_site'; const group=managed&&!site?groupById($('client-group')?.value):null;
    setHidden('client-group-policy-section',!group); syncClientTabAvailability();
    if(!group){syncRoutePresetFields();syncClientGroupConfigMode();return;}
    syncClientGroupPolicyMode(); syncRoutePresetFields(); syncClientGroupConfigMode();
  }
  function applySelectedGroupDefaults(showToast=true){
    const group=groupById($('client-group')?.value); if(!group)return; const d=group.resolved_defaults||group.defaults||{};
    $('client-keepalive').value=d.persistent_keepalive??25; $('client-dns').value=(d.dns||[]).join(', '); $('client-route-preset').value=d.route_preset||'full'; $('client-allowed-ips').value=(d.client_allowed_ips||presetRoutes(d.route_preset||'full')).join('\n'); syncRoutePresetFields();
    syncClientGroupConfigMode();
    if(showToast)toast(t('groups.defaults_applied','Group client defaults applied. Save the client to use the updated template.'));
  }
  function toLocalDateTimeValue(timestamp){
    if(!timestamp)return ''; const d=new Date(Number(timestamp)*1000); if(Number.isNaN(d.getTime()))return ''; const local=new Date(d.getTime()-d.getTimezoneOffset()*60000); return local.toISOString().slice(0,16);
  }
  function syncClientExpiryFields(){
    const preset=$('client-expiry-preset')?.value||'never';
    const siteToSite=$('client-type')?.value==='site_to_site';
    setHidden('client-expiry-custom-field',preset!=='custom');
    setHidden('client-expiry-action-field',preset==='never'||siteToSite);
    if(preset==='custom')ensureExpiryDateTimeValue();
    if(siteToSite&&$('client-expiry-delete'))$('client-expiry-delete').checked=true;
  }
  function expiryFromForm(){
    const preset=$('client-expiry-preset')?.value||'never'; const now=Math.floor(Date.now()/1000); const seconds={"1h":3600,"3h":10800,"6h":21600,"1d":86400}[preset];
    if(seconds)return now+seconds; if(preset!=='custom')return 0; const raw=$('client-expiry-custom')?.value||''; const ms=Date.parse(raw); return Number.isFinite(ms)?Math.floor(ms/1000):0;
  }
  function ensureExpiryDateTimeValue(){
    const field=$('client-expiry-custom'); if(!field||field.value)return; field.value=toLocalDateTimeValue(Math.floor(Date.now()/1000));
  }
  function selectedScheduleDays(){return [...document.querySelectorAll('[data-schedule-day]')].filter(el=>el.checked).map(el=>Number(el.dataset.scheduleDay)).filter(n=>Number.isInteger(n)&&n>=0&&n<=6);}
  function setScheduleDays(days){const chosen=new Set((days||[]).map(Number));document.querySelectorAll('[data-schedule-day]').forEach(el=>{el.checked=chosen.has(Number(el.dataset.scheduleDay));});}
  function syncClientScheduleFields(){
    const siteToSite=$('client-type')?.value==='site_to_site'; const enabled=Boolean($('client-schedule-enabled')?.checked)&&!siteToSite;
    setHidden('client-schedule-title',siteToSite); setHidden('client-schedule-section',siteToSite); setHidden('client-schedule-editor',!enabled);
    if(siteToSite&&$('client-schedule-enabled'))$('client-schedule-enabled').checked=false;
  }
  function expiryShort(timestamp){
    const seconds=Math.max(0,Number(timestamp||0)-Math.floor(Date.now()/1000)); if(seconds<=0)return t('clients.expired','Expired');
    if(seconds<3600)return t('clients.expires_minutes','Expires in {n}m').replace('{n}',String(Math.max(1,Math.ceil(seconds/60))));
    if(seconds<86400)return t('clients.expires_hours','Expires in {n}h').replace('{n}',String(Math.max(1,Math.ceil(seconds/3600))));
    return t('clients.expires_days','Expires in {n}d').replace('{n}',String(Math.max(1,Math.ceil(seconds/86400))));
  }
  function syncClientPskFields(){
    const form=$('client-editor-form'); const editing=form?.dataset.mode==='edit'; const managed=form?.dataset.managed==='true'; const enabled=Boolean($('client-use-psk')?.checked); const had=form?.dataset.hadPsk==='true';
    setHidden('client-rotate-psk-wrap',!(editing&&managed&&enabled&&had));
  }
  async function rotateClientPsk(){
    const form=$('client-editor-form'),button=$('rotate-psk-button'); const publicKey=form?.dataset.publicKey||''; if(!publicKey||!button)return;
    if(!confirm(t('clients.psk_rotate_confirm','Rotate this client PSK now? The currently installed client configuration will stop connecting until you send the new config or QR.')))return;
    button.disabled=true; operationStatus('client-editor-status',t('clients.psk_rotating','Rotating PSK…'),'working');
    try{const r=await fetch('/api/clients/psk/rotate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({public_key:publicKey})});const d=await r.json();if(!r.ok)throw new Error(d.error||'PSK rotation failed');form.dataset.hadPsk='true';$('client-use-psk').checked=true;await fetchSnapshot();syncClientPskFields();operationStatus('client-editor-status',t('clients.psk_rotated','PSK rotated. Send the new config or QR to the client before reconnecting.'),'success');toast(t('clients.psk_rotated_short','PSK rotated — new client config required'));}catch(e){operationStatus('client-editor-status',e.message,'error');}finally{button.disabled=false;}
  }
  function openClientEditor(peer=null,options={}){
    const duplicate=Boolean(options.duplicate&&peer); const editing=Boolean(peer)&&!duplicate; const source=peer; const form=$('client-editor-form'); if(!form)return;
    form.dataset.mode=editing?'edit':'create'; form.dataset.duplicate=String(duplicate); form.dataset.publicKey=editing?(source?.public_key||''):''; form.dataset.managed=editing?String(Boolean(source?.managed)):'true'; form.dataset.hadPsk=String(Boolean(editing&&source?.preshared_key_enabled));
    $('client-editor-title').textContent=editing?t('clients.edit_title','Edit client'):t('clients.create_title','Create client'); $('client-editor-subtitle').textContent=editing?t('clients.edit_subtitle','Update the server-side peer. Changes are applied without restarting WireGuard.'):t('clients.create_subtitle','Create a WireGuard peer and generate its client configuration.');
    $('client-name').value=duplicate?uniqueDuplicateName(source?.name):source?.name||''; $('client-type').value=(source?.remote_networks||[]).length?'site_to_site':'client';
    $('client-vpn-address').value=duplicate?(snapshot?.next_free_address||''):(source?.vpn_address||snapshot?.next_free_address||''); $('client-keepalive').value=source?.persistent_keepalive??25; $('client-remote-networks').value=duplicate&&$('client-type').value==='site_to_site'?'':(source?.remote_networks||[]).join('\n');
    const managed=duplicate||!editing||Boolean(source?.managed); setClientEditorManaged(managed); form.dataset.managed=String(managed); renderGroupSelect($('client-group'),source?.group_id||'',true);
    if($('client-type').value==='site_to_site'||!managed)$('client-group').value='';
    $('client-policy-mode').value=source?.policy_mode||'inherit'; $('client-policy-allow').value=(source?.policy_allow||[]).join(', '); $('client-policy-deny').value=(source?.policy_deny||[]).join(', ');
    if(managed){
      const routes=source?.managed&&source?.client_allowed_ips?.length?source.client_allowed_ips:['0.0.0.0/0']; const endpoint=splitEndpoint(source?.managed?source?.client_endpoint:''); $('client-server-host').value=endpoint.host; $('client-server-port').value=serverListenPort(); $('client-dns').value=source?.managed?(source?.client_dns||[]).join(', '):''; $('client-allowed-ips').value=routes.join('\n'); $('client-local-access-exceptions').value=(source?.managed?source?.local_access_exceptions||[]:[]).join(', ');
      const wantedRelay=(editing||duplicate)?(source?.relay_vps_id||''):''; renderClientRelaySelect(wantedRelay); const sourceRelayAvailable=Boolean(wantedRelay&&relayItems().some(item=>item.id===wantedRelay)); $('client-connection-mode').value=(editing||duplicate)&&source?.connection_mode==='relay'&&sourceRelayAvailable?'relay':'direct'; form.dataset.directHost=$('client-connection-mode').value==='relay'?'':endpoint.host; form.dataset.directPort=String(serverListenPort()); form.dataset.connectionPrevious='';
      $('client-route-preset').value=source?.client_route_preset||routePresetFor(routes,Boolean(source?.managed&&source?.protect_local_networks));
      $('client-use-psk').checked=(editing||duplicate)?Boolean(source?.preshared_key_enabled):true; $('client-expiry-preset').value=(editing&&Number(source?.expires_at||0)>0)?'custom':'never'; $('client-expiry-custom').value=(editing&&Number(source?.expires_at||0)>0)?toLocalDateTimeValue(source.expires_at):''; $('client-expiry-delete').checked=(source?.expiration_action||'delete')!=='disable'; setHidden('client-expired-disabled-note',!Boolean(editing&&source?.expired_disabled));
      $('client-schedule-enabled').checked=Boolean((editing||duplicate)&&source?.access_schedule_enabled); setScheduleDays((editing||duplicate)&&source?.access_schedule_days?.length?source.access_schedule_days:[0,1,2,3,4]); $('client-schedule-start').value=(editing||duplicate)?(source?.access_schedule_start||'08:00'):'08:00'; $('client-schedule-end').value=(editing||duplicate)?(source?.access_schedule_end||'19:00'):'19:00'; setHidden('client-schedule-disabled-note',!Boolean(editing&&source?.schedule_disabled));
    }else{$('client-server-host').value='';$('client-server-port').value=serverListenPort();$('client-dns').value='';$('client-allowed-ips').value='';$('client-local-access-exceptions').value='';$('client-route-preset').value='custom';$('client-use-psk').checked=true;$('client-expiry-preset').value='never';$('client-expiry-custom').value='';$('client-expiry-delete').checked=true;setHidden('client-expired-disabled-note',true);$('client-schedule-enabled').checked=false;setScheduleDays([0,1,2,3,4]);$('client-schedule-start').value='08:00';$('client-schedule-end').value='19:00';setHidden('client-schedule-disabled-note',true);if($('client-connection-mode'))$('client-connection-mode').value='direct';renderClientRelaySelect();}
    syncClientTypeFields();
    const group=groupById($('client-group').value); policySelectOptions($('client-internet-access'),$('client-policy-mode').value,source?.internet_access||'inherit',group?.policy?.internet_access||'allow'); policySelectOptions($('client-local-access'),$('client-policy-mode').value,source?.local_access||'inherit',group?.policy?.local_access||'allow');
    if(group){const legacyCustom=editing&&!source?.config_mode&&Boolean(source?.group_config_differs);$('client-config-override').checked=duplicate?Boolean(source?.config_mode==='custom'):(editing?Boolean(source?.config_mode==='custom'||legacyCustom):false);if(!editing&&!duplicate)applySelectedGroupDefaults(false);}else $('client-config-override').checked=false;
    syncClientGroupFields(); syncClientGroupConfigWarning(); syncClientExpiryFields(); syncClientScheduleFields(); syncClientPskFields(); syncClientConnectionFields(); renderEndpointHistory(); activateClientTab('basic');
    operationStatus('client-editor-status',duplicate?(($('client-type').value==='site_to_site'?`${t('clients.duplicate_ready','A copy is ready.')}\n${t('clients.duplicate_site_hint','Remote networks were cleared to prevent duplicate routes.')}`:t('clients.duplicate_ready','A copy is ready.'))):'','info'); modalShow('client-editor-modal',true); setTimeout(()=>$('client-name')?.focus(),30);
  }
  function clientPayloadFromForm(){
    const managed=$('client-editor-form')?.dataset.managed==='true'; const siteToSite=$('client-type').value==='site_to_site'; const host=managed?$('client-server-host').value.trim():''; const port=managed?Number($('client-server-port').value||serverListenPort()):serverListenPort(); const groupId=managed&&!siteToSite?$('client-group')?.value||'':''; const protectLocal=managed&&!groupId&&$('client-route-preset')?.value==='full_except_local';
    const connectionMode=managed&&relayItems().length?($('client-connection-mode')?.value||'direct'):'direct';
    return {name:$('client-name').value.trim(),type:$('client-type').value,vpn_address:$('client-vpn-address').value.trim(),remote_networks:siteToSite?splitList($('client-remote-networks').value):[],persistent_keepalive:Number($('client-keepalive').value||0),endpoint:managed&&connectionMode==='direct'?joinEndpoint(host,port):'',client_allowed_ips:managed?splitList($('client-allowed-ips').value):[],route_preset:managed?$('client-route-preset').value:'',protect_local_networks:protectLocal,local_access_exceptions:protectLocal?splitList($('client-local-access-exceptions').value):[],dns:managed?splitList($('client-dns').value):[],group_id:groupId,policy_mode:groupId?$('client-policy-mode').value:'',internet_access:groupId?$('client-internet-access').value:'',local_access:groupId?$('client-local-access').value:'',policy_allow:groupId?splitList($('client-policy-allow').value):[],policy_deny:groupId?splitList($('client-policy-deny').value):[],config_mode:groupId?($('client-config-override')?.checked?'custom':'inherit'):'',use_preshared_key:managed?Boolean($('client-use-psk')?.checked):false,expires_at:managed?expiryFromForm():0,expiration_action:managed&&!siteToSite&&$('client-expiry-preset')?.value!=='never'&&!$('client-expiry-delete')?.checked?'disable':'delete',access_schedule_enabled:managed&&!siteToSite?Boolean($('client-schedule-enabled')?.checked):false,access_schedule_days:managed&&!siteToSite&&$('client-schedule-enabled')?.checked?selectedScheduleDays():[],access_schedule_start:managed?($('client-schedule-start')?.value||'08:00'):'08:00',access_schedule_end:managed?($('client-schedule-end')?.value||'19:00'):'19:00',connection_mode:connectionMode,relay_vps_id:connectionMode==='relay'?($('client-relay-vps')?.value||''):''};
  }
  async function saveClient(event){
    event.preventDefault(); const form=$('client-editor-form'),button=$('save-client-button');if(!form||!button)return;const editing=form.dataset.mode==='edit',managed=form.dataset.managed==='true',payload=clientPayloadFromForm();if(editing)payload.public_key=form.dataset.publicKey;
    if(!payload.name||!payload.vpn_address){operationStatus('client-editor-status',t('clients.required','Name and VPN address are required.'),'error');activateClientTab('basic',!payload.name?'client-name':'client-vpn-address');return;}
    if(managed&&payload.connection_mode==='direct'&&!$('client-server-host')?.value.trim()){operationStatus('client-editor-status',t('clients.server_host_required','Server address / domain is required for a generated client configuration.'),'error');activateClientTab('basic','client-server-host');return;}
    if(managed&&payload.connection_mode==='relay'&&!payload.relay_vps_id){operationStatus('client-editor-status',t('clients.relay_required','Choose a VPS Relay for this client.'),'error');activateClientTab('config','client-relay-vps');return;}
    if(managed&&!payload.client_allowed_ips.length){operationStatus('client-editor-status',t('clients.allowed_ips_required','Enter at least one AllowedIPs network for the client configuration.'),'error');activateClientTab('config','client-allowed-ips');return;}
    if(managed&&$('client-expiry-preset')?.value==='custom'&&(!payload.expires_at||payload.expires_at<=Math.floor(Date.now()/1000))){operationStatus('client-editor-status',t('clients.expiration_future_required','Choose a future expiration date and time.'),'error');activateClientTab('security','client-expiry-custom');return;}
    if(managed&&payload.access_schedule_enabled&&!payload.access_schedule_days.length){operationStatus('client-editor-status',t('clients.schedule_days_required','Choose at least one day for the access schedule.'),'error');activateClientTab('security');return;}
    if(managed&&payload.access_schedule_enabled&&(!payload.access_schedule_start||!payload.access_schedule_end)){operationStatus('client-editor-status',t('clients.schedule_time_required','Set both start and end times for the access schedule.'),'error');activateClientTab('security',!payload.access_schedule_start?'client-schedule-start':'client-schedule-end');return;}
    if(payload.type==='site_to_site'&&!payload.remote_networks.length){operationStatus('client-editor-status',t('clients.remote_required','Enter at least one remote network for a Site-to-site peer.'),'error');activateClientTab('basic','client-remote-networks');return;}
    const others=(snapshot?.peers||[]).filter(p=>!editing||p.public_key!==form.dataset.publicKey); if(others.some(p=>String(p.name||'').trim().toLocaleLowerCase()===payload.name.toLocaleLowerCase())){operationStatus('client-editor-status',t('clients.duplicate_name_error','A peer with this name already exists.'),'error');activateClientTab('basic','client-name');return;} const wantedIp=payload.vpn_address.split('/')[0]; if(others.some(p=>String(p.vpn_address||'').split('/')[0]===wantedIp)){operationStatus('client-editor-status',t('clients.duplicate_address_error','This VPN address is already used by another peer.'),'error');activateClientTab('basic','client-vpn-address');return;}
    button.disabled=true; operationStatus('client-editor-status',editing?t('clients.updating','Updating client…'):t('clients.creating','Creating keys and applying client…'),'working');
    try{const r=await fetch(editing?'/api/clients/update':'/api/clients/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const d=await r.json();if(!r.ok)throw new Error(d.error||'Operation failed');operationStatus('client-editor-status',d.message||t('clients.saved','Client saved'),'success');if(managed&&payload.connection_mode==='direct')saveEndpointHistory($('client-server-host')?.value);await fetchSnapshot();modalShow('client-editor-modal',false);toast(t('clients.saved','Client saved'));if(!editing&&managed&&d.public_key)await openClientConfig(d.public_key);}catch(e){operationStatus('client-editor-status',e.message,'error');}finally{button.disabled=false;}
  }
  async function deleteClient(peer){if(!peer)return;if(!confirm(`${t('clients.delete_confirm','Delete this client from WireGuard? A backup of the selected interface configuration will be created first.')}\n\n${peer.name||peer.vpn_address||''}`))return;try{const r=await fetch('/api/clients/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({public_key:peer.public_key})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Delete failed');toast(t('clients.deleted','Client deleted'));await fetchSnapshot();}catch(e){toast(e.message);}}

  function groupPolicySummary(group){const p=group.policy||{};return `${t('groups.internet_short','Internet')}: ${accessWord(p.internet_access||'allow')} · ${t('groups.local_short','Local')}: ${accessWord(p.local_access||'allow')}`;}
  function groupDefaultsSummary(group){const d=group.resolved_defaults||group.defaults||{};const routeKey={full:'clients.route_full',full_except_local:'clients.route_full_except_local',vpn_lan:'clients.route_vpn_lan',vpn:'clients.route_vpn',custom:'clients.route_custom'}[d.route_preset]||'clients.route_custom';return `${t('groups.new_clients_short','New clients')}: ${t(routeKey,d.route_preset||'Custom')} · DNS ${(d.dns||[]).join(', ')||'—'} · KA ${d.persistent_keepalive??25}`;}
  function renderGroups(){
    const list=$('groups-list');if(!list)return;const groups=clientGroups();if(!groups.length){list.innerHTML=`<div class="empty group-empty">${esc(t('groups.empty','No client groups yet. Create one to reuse access policies and client defaults.'))}</div>`;return;}
    list.innerHTML=groups.map((g,i)=>`<div class="group-row"><div class="group-row-main"><div class="group-row-title"><span class="group-badge">${esc(g.name||'')}</span><span class="subtle">${esc(t('groups.members_count','{count} clients').replace('{count}',String(g.member_count||0)))}</span></div>${g.description?`<div class="group-description">${esc(g.description)}</div>`:''}<div class="subtle">${esc(groupPolicySummary(g))}</div><div class="subtle">${esc(groupDefaultsSummary(g))}</div></div><div class="action-row"><button class="btn small" data-group-action="edit" data-group-index="${i}">${esc(t('common.edit','Edit'))}</button><button class="btn small danger" data-group-action="delete" data-group-index="${i}">${esc(t('common.delete','Delete'))}</button></div></div>`).join('');
  }
  function openGroups(){renderGroups();modalShow('groups-modal',true);}
  function applyGroupRoutePreset(clearCustom=false){const preset=$('group-route-preset')?.value,field=$('group-allowed-ips');if(!field)return;if(preset==='custom'){if(clearCustom)field.value='';return;}field.value=presetRoutes(preset).join('\n');}
  function openGroupEditor(group=null){
    const form=$('group-editor-form');if(!form)return;form.dataset.mode=group?'edit':'create';form.dataset.groupId=group?.id||'';$('group-editor-title').textContent=group?t('groups.edit_title','Edit group'):t('groups.create_title','Create group');$('group-name').value=group?.name||'';$('group-description').value=group?.description||'';$('group-internet-access').value=group?.policy?.internet_access||'allow';$('group-local-access').value=group?.policy?.local_access||'allow';$('group-policy-allow').value=(group?.policy?.allow||[]).join(', ');$('group-policy-deny').value=(group?.policy?.deny||[]).join(', ');const d=group?.resolved_defaults||group?.defaults||{};$('group-route-preset').value=d.route_preset||'full';$('group-allowed-ips').value=(d.client_allowed_ips||presetRoutes(d.route_preset||'full')).join('\n');$('group-dns').value=(d.dns||[]).join(', ');$('group-keepalive').value=d.persistent_keepalive??25;operationStatus('group-editor-status','');modalShow('group-editor-modal',true);setTimeout(()=>$('group-name')?.focus(),30);
  }
  function groupPayload(){return {name:$('group-name').value.trim(),description:$('group-description').value.trim(),internet_access:$('group-internet-access').value,local_access:$('group-local-access').value,policy_allow:splitList($('group-policy-allow').value),policy_deny:splitList($('group-policy-deny').value),route_preset:$('group-route-preset').value,client_allowed_ips:splitList($('group-allowed-ips').value),dns:splitList($('group-dns').value),persistent_keepalive:Number($('group-keepalive').value||0)};}
  async function saveGroup(event){event.preventDefault();const form=$('group-editor-form'),button=$('save-group-button');if(!form||!button)return;const editing=form.dataset.mode==='edit',payload=groupPayload();if(editing)payload.group_id=form.dataset.groupId;if(!payload.name){operationStatus('group-editor-status',t('groups.name_required','Group name is required.'),'error');$('group-name')?.focus();return;}if(!payload.client_allowed_ips.length){operationStatus('group-editor-status',t('groups.routes_required','Client routes cannot be empty.'),'error');return;}button.disabled=true;operationStatus('group-editor-status',editing?t('groups.updating','Updating group policy…'):t('groups.creating','Creating group…'),'working');try{const r=await fetch(editing?'/api/client-groups/update':'/api/client-groups/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const d=await r.json();if(!r.ok)throw new Error(d.error||'Operation failed');await fetchSnapshot();renderGroups();modalShow('group-editor-modal',false);toast(editing?t('groups.updated','Group updated'):t('groups.created','Group created'));}catch(e){operationStatus('group-editor-status',e.message,'error');}finally{button.disabled=false;}}
  let deletingGroupId='';
  function openGroupDelete(group){deletingGroupId=group?.id||'';if(!deletingGroupId)return;$('group-delete-text').textContent=t('groups.delete_message','Delete “{name}”? Client configurations are never deleted with a group.').replace('{name}',group.name||'');const targets=clientGroups().filter(g=>g.id!==deletingGroupId),target=$('group-delete-target');if(target){target.innerHTML=targets.map(g=>`<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('');target.value=targets[0]?.id||'';target.disabled=true;}const moveRadio=document.querySelector('input[name="group-delete-mode"][value="move"]');if(moveRadio)moveRadio.disabled=!targets.length;const unassignRadio=document.querySelector('input[name="group-delete-mode"][value="unassign"]');if(unassignRadio)unassignRadio.checked=true;operationStatus('group-delete-status','');modalShow('group-delete-modal',true);}
  async function confirmDeleteGroup(){const button=$('confirm-delete-group-button');if(!button||!deletingGroupId)return;const mode=document.querySelector('input[name="group-delete-mode"]:checked')?.value||'unassign';const moveTo=mode==='move'?$('group-delete-target').value:'';button.disabled=true;operationStatus('group-delete-status',t('groups.deleting','Updating clients and deleting group…'),'working');try{const r=await fetch('/api/client-groups/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({group_id:deletingGroupId,move_to_group_id:moveTo})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Delete failed');await fetchSnapshot();renderGroups();modalShow('group-delete-modal',false);toast(t('groups.deleted','Group deleted'));}catch(e){operationStatus('group-delete-status',e.message,'error');}finally{button.disabled=false;}}

  let currentConfigKey=''; let qrObjectUrl=''; let configFilename='wireguard-client.conf';
  async function openClientConfig(publicKey){currentConfigKey=publicKey;modalShow('client-config-modal',true);$('client-config-text').value='';$('client-qr-image').hidden=true;$('client-qr-loading').hidden=false;$('client-qr-loading').textContent=t('clients.qr_loading','Generating QR…');try{const r=await fetch('/api/clients/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({public_key:publicKey})});const d=await r.json();if(!r.ok)throw new Error(d.error||t('clients.config_unavailable','Configuration unavailable'));$('client-config-text').value=d.config||'';configFilename=d.filename||'wireguard-client.conf';$('client-config-title').textContent=d.name||t('clients.config_title','Client configuration');const qr=await fetch('/api/clients/qr',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({public_key:publicKey})});if(!qr.ok){const err=await qr.json().catch(()=>({}));throw new Error(err.error||'QR failed');}const blob=await qr.blob();if(qrObjectUrl)URL.revokeObjectURL(qrObjectUrl);qrObjectUrl=URL.createObjectURL(blob);$('client-qr-image').src=qrObjectUrl;$('client-qr-image').hidden=false;$('client-qr-loading').hidden=true;}catch(e){$('client-qr-loading').textContent=e.message;toast(e.message);}}
  async function downloadClientConfig(){if(!currentConfigKey)return;try{const r=await fetch('/api/clients/config/download',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({public_key:currentConfigKey})});if(!r.ok){const d=await r.json().catch(()=>({}));throw new Error(d.error||'Download failed');}const blob=await r.blob();const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=configFilename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){toast(e.message);}}
  async function copyClientConfig(){const text=$('client-config-text')?.value||'';if(!text)return;try{await navigator.clipboard.writeText(text);toast(t('clients.copy_done','Configuration copied'));}catch{toast('Clipboard unavailable');}}
  function bindClientManagement(){
    document.querySelectorAll('[data-client-tab]').forEach(button=>{button.addEventListener('click',()=>activateClientTab(button.dataset.clientTab));button.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight'].includes(event.key))return;const visible=CLIENT_EDITOR_TABS.map(name=>$(`client-tab-button-${name}`)).filter(item=>item&&!item.hidden&&!item.disabled);const index=visible.indexOf(button);if(index<0||!visible.length)return;event.preventDefault();const step=event.key==='ArrowRight'?1:-1;const next=visible[(index+step+visible.length)%visible.length];activateClientTab(next.dataset.clientTab);next.focus();});});
    const clientSearch=$('client-quick-search'), clientSearchClear=$('client-quick-search-clear');
    clientSearch?.addEventListener('input',()=>{syncClientQuickSearchClear();if(snapshot)renderClients(snapshot);});
    clientSearchClear?.addEventListener('click',()=>{if(!clientSearch)return;clientSearch.value='';syncClientQuickSearchClear();clientSearch.focus();if(snapshot)renderClients(snapshot);});
    syncClientQuickSearchClear();
    $('client-expiry-custom')?.addEventListener('pointerdown',ensureExpiryDateTimeValue);$('client-expiry-custom')?.addEventListener('focus',ensureExpiryDateTimeValue);
    $('client-schedule-enabled')?.addEventListener('change',syncClientScheduleFields);
    $('add-client-button')?.addEventListener('click',()=>openClientEditor());$('manage-groups-button')?.addEventListener('click',openGroups);$('client-editor-form')?.addEventListener('submit',saveClient);$('client-type')?.addEventListener('change',syncClientTypeFields);$('client-route-preset')?.addEventListener('change',()=>{applyRoutePreset(true);syncClientGroupConfigWarning();});$('client-allowed-ips')?.addEventListener('input',()=>{if($('client-route-preset')){$('client-route-preset').value='custom';syncRoutePresetFields();syncClientGroupConfigWarning();}});$('client-group')?.addEventListener('change',()=>{const form=$('client-editor-form');$('client-policy-mode').value='inherit';$('client-internet-access').value='inherit';$('client-local-access').value='inherit';$('client-policy-allow').value='';$('client-policy-deny').value='';$('client-config-override').checked=false;if($('client-group').value)applySelectedGroupDefaults(false);syncClientGroupFields();});$('client-policy-mode')?.addEventListener('change',syncClientGroupPolicyMode);$('client-internet-access')?.addEventListener('change',renderClientPolicyPreview);$('client-local-access')?.addEventListener('change',renderClientPolicyPreview);$('client-policy-allow')?.addEventListener('input',renderClientPolicyPreview);$('client-policy-deny')?.addEventListener('input',renderClientPolicyPreview);$('apply-group-defaults-button')?.addEventListener('click',()=>applySelectedGroupDefaults(true));$('client-config-override')?.addEventListener('change',syncClientGroupConfigMode);$('client-dns')?.addEventListener('input',syncClientGroupConfigWarning);$('client-keepalive')?.addEventListener('input',syncClientGroupConfigWarning);$('client-expiry-preset')?.addEventListener('change',syncClientExpiryFields);$('client-use-psk')?.addEventListener('change',syncClientPskFields);$('client-connection-mode')?.addEventListener('change',syncClientConnectionFields);$('client-relay-vps')?.addEventListener('change',syncClientConnectionFields);$('rotate-psk-button')?.addEventListener('click',rotateClientPsk);renderEndpointHistory();
    $('client-body')?.addEventListener('click',e=>{const b=e.target.closest('[data-client-action]');if(!b||!snapshot)return;const peer=(snapshot.peers||[])[Number(b.dataset.clientIndex)];if(!peer)return;if(b.dataset.clientAction==='duplicate')openClientEditor(peer,{duplicate:true});else if(b.dataset.clientAction==='edit')openClientEditor(peer);else if(b.dataset.clientAction==='delete')deleteClient(peer);else if(b.dataset.clientAction==='config')openClientConfig(peer.public_key);});
    $('create-group-button')?.addEventListener('click',()=>openGroupEditor());$('group-editor-form')?.addEventListener('submit',saveGroup);$('group-route-preset')?.addEventListener('change',()=>applyGroupRoutePreset(true));$('group-allowed-ips')?.addEventListener('input',()=>{if($('group-route-preset'))$('group-route-preset').value='custom';});$('groups-list')?.addEventListener('click',e=>{const b=e.target.closest('[data-group-action]');if(!b)return;const g=clientGroups()[Number(b.dataset.groupIndex)];if(!g)return;if(b.dataset.groupAction==='edit')openGroupEditor(g);else if(b.dataset.groupAction==='delete')openGroupDelete(g);});document.querySelectorAll('input[name="group-delete-mode"]').forEach(r=>r.addEventListener('change',()=>{$('group-delete-target').disabled=document.querySelector('input[name="group-delete-mode"]:checked')?.value!=='move';}));$('confirm-delete-group-button')?.addEventListener('click',confirmDeleteGroup);
    document.querySelectorAll('[data-modal-close]').forEach(b=>b.addEventListener('click',()=>modalShow(b.dataset.modalClose,false)));document.querySelectorAll('.modal-backdrop').forEach(m=>m.addEventListener('click',e=>{if(e.target===m)modalShow(m.id,false);}));document.addEventListener('keydown',e=>{if(e.key==='Escape')document.querySelectorAll('.modal-backdrop:not([hidden])').forEach(m=>modalShow(m.id,false));});$('download-config-button')?.addEventListener('click',downloadClientConfig);$('copy-config-button')?.addEventListener('click',copyClientConfig);
  }

  async function diagnostics(){
    const b=$('diagnostics-button'); if(b)b.disabled=true;
    try{const r=await fetch('/api/diagnostics',{cache:'no-store'});const d=await r.json();if(!r.ok)throw new Error(d.error||'Failed');renderDiagnostics(d.diagnostics||[]);toast(t('server.diagnostics_done','Diagnostics completed'));}
    catch(e){toast(e.message);}finally{if(b)b.disabled=false;}
  }

  async function installWireGuard(){
    const b=$('install-wireguard-button'); if(!b)return;
    b.disabled=true; operationStatus('install-status',t('server.installing','Installing WireGuard… This may take a minute.'),'working');
    try{
      const r=await fetch('/api/server/install',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
      const d=await r.json(); if(!r.ok) throw new Error(d.error||'Installation failed');
      operationStatus('install-status',d.message||t('server.install_success','WireGuard installed successfully.'),'success');
      toast(t('server.install_success','WireGuard installed successfully.'));
      await fetchSnapshot();
    }catch(e){ operationStatus('install-status',e.message,'error'); toast(e.message); }
    finally{ b.disabled=false; }
  }

  function ipToInt(ip){
    const parts=String(ip).split('.').map(Number); if(parts.length!==4||parts.some(x=>!Number.isInteger(x)||x<0||x>255)) return null;
    return (((parts[0]<<24)>>>0)+((parts[1]<<16)>>>0)+((parts[2]<<8)>>>0)+parts[3])>>>0;
  }
  function intToIp(n){ return [n>>>24,(n>>>16)&255,(n>>>8)&255,n&255].join('.'); }
  function firstHostFromCidr(cidr){
    const [ip,prefixRaw]=String(cidr).trim().split('/'); const prefix=Number(prefixRaw); const n=ipToInt(ip);
    if(n===null||!Number.isInteger(prefix)||prefix<0||prefix>30)return null;
    const mask=prefix===0?0:((0xffffffff << (32-prefix))>>>0); const network=(n&mask)>>>0; return `${intToIp((network+1)>>>0)}/${prefix}`;
  }
  function syncServerAddress(){ const net=$('setup-vpn-network'),addr=$('setup-server-address'); if(!net||!addr||addr.dataset.touched)return; const first=firstHostFromCidr(net.value); if(first)addr.value=first; }

  async function createServer(event){
    event.preventDefault();
    const b=$('create-server-button'); if(!b)return;
    const payload={
      display_name:$('setup-display-name').value.trim(),
      vpn_network:$('setup-vpn-network').value.trim(),
      server_address:$('setup-server-address').value.trim(),
      listen_port:Number($('setup-port').value),
      uplink_interface:$('setup-uplink').value.trim(),
      gateway:$('setup-gateway').value.trim(),
      local_network:$('setup-local-network').value.trim(),
      policy_table:$('setup-policy-table').value.trim(),
      nat_enabled:$('setup-nat').checked,
      ip_forwarding:$('setup-forwarding').checked,
    };
    const ok=confirm(t('server.create_confirm','Create and start the WireGuard server with these settings?'));
    if(!ok)return;
    b.disabled=true; operationStatus('create-status',t('server.creating','Generating keys, writing configuration and starting WireGuard…'),'working');
    try{
      const r=await fetch('/api/server/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const d=await r.json(); if(!r.ok)throw new Error(d.error||'Server creation failed');
      operationStatus('create-status',d.message||t('server.create_success','WireGuard server created successfully.'),'success');
      toast(t('server.create_success','WireGuard server created successfully.'));
      await fetchInterfaces(true);
      await fetchSnapshot();
    }catch(e){ operationStatus('create-status',e.message,'error'); toast(e.message); }
    finally{ b.disabled=false; }
  }

  function renderSettings(d){
    const button=$('raw-config-button');
    if(button) button.disabled=!d.wireguard?.config_exists;
    if($('settings-backup-count')) $('settings-backup-count').textContent=String(d.backups?.count??0);
    if($('settings-last-backup')) $('settings-last-backup').textContent=d.backups?.latest_modified_at?formatDate(d.backups.latest_modified_at):t('settings.no_backups','No backups yet');
  }

  function highlightWireGuardConfig(text){
    return String(text||'').split('\n').map(line=>{
      if(/^\s*[#;]/.test(line)) return `<span class="wg-syn-comment">${esc(line)}</span>`;
      if(/^\s*\[[^\]]+\]\s*$/.test(line)) return `<span class="wg-syn-section">${esc(line)}</span>`;
      const match=line.match(/^(\s*)([A-Za-z][A-Za-z0-9]*)(\s*=\s*)(.*)$/);
      if(match){
        return `${esc(match[1])}<span class="wg-syn-key">${esc(match[2])}</span><span class="wg-syn-eq">${esc(match[3])}</span><span class="wg-syn-value">${esc(match[4])}</span>`;
      }
      return esc(line);
    }).join('\n')+'\n';
  }

  function updateRawConfigHighlight(){
    const textarea=$('raw-config-text'), pre=$('raw-config-highlight'); if(!textarea||!pre)return;
    pre.innerHTML=highlightWireGuardConfig(textarea.value);
    pre.scrollTop=textarea.scrollTop; pre.scrollLeft=textarea.scrollLeft;
  }

  async function loadRawConfig(){
    const button=$('raw-config-button'); if(button)button.disabled=true;
    operationStatus('raw-config-status',t('settings.loading_config','Loading configuration…'),'working');
    try{
      const r=await fetch('/api/server/config/raw',{cache:'no-store'}); const d=await r.json(); if(!r.ok)throw new Error(d.error||t('settings.config_load_failed','Could not load configuration'));
      $('raw-config-text').value=d.content||''; $('raw-config-path').textContent=d.path||`/etc/wireguard/${snapshot?.interface||'wg0'}.conf`;
      updateRawConfigHighlight(); operationStatus('raw-config-status',''); modalShow('raw-config-modal',true); setTimeout(()=>$('raw-config-text')?.focus(),30);
    }catch(e){operationStatus('raw-config-status',e.message,'error');toast(e.message);}finally{if(button)button.disabled=!snapshot?.wireguard?.config_exists;}
  }

  async function applyRawConfig(){
    const textarea=$('raw-config-text'), button=$('apply-raw-config-button'); if(!textarea||!button)return;
    const ok=confirm(t('settings.raw_config_confirm','Save this WireGuard configuration and apply it now? The selected interface will be restarted. A backup is created first and WGTools will roll back automatically if the new configuration does not start.'));
    if(!ok)return;
    button.disabled=true; operationStatus('raw-config-status',t('settings.applying_config','Validating configuration, creating backup and applying…'),'working');
    try{
      const r=await fetch('/api/server/config/apply',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:textarea.value})}); const d=await r.json(); if(!r.ok)throw new Error(d.error||t('settings.config_apply_failed','Configuration could not be applied'));
      await fetchSnapshot(false);
      const message=d.restarted?t('settings.config_applied_restarted','Configuration applied and WireGuard restarted.'):t('settings.config_applied_stopped','Configuration saved. WireGuard remains stopped.');
      operationStatus('raw-config-status',''); modalShow('raw-config-modal',false); toast(message,4200);
    }catch(e){operationStatus('raw-config-status',e.message,'error');toast(e.message);}finally{button.disabled=false;}
  }

  function bindRawConfigEditor(){
    $('raw-config-button')?.addEventListener('click',loadRawConfig);
    $('reload-raw-config-button')?.addEventListener('click',loadRawConfig);
    $('apply-raw-config-button')?.addEventListener('click',applyRawConfig);
    const textarea=$('raw-config-text');
    if(textarea){
      textarea.addEventListener('input',updateRawConfigHighlight);
      textarea.addEventListener('scroll',updateRawConfigHighlight);
      textarea.addEventListener('keydown',e=>{
        if(e.key==='Tab'){
          e.preventDefault(); const start=textarea.selectionStart, end=textarea.selectionEnd; textarea.setRangeText('    ',start,end,'end'); updateRawConfigHighlight();
        }
      });
    }
  }

  function formatDate(ts){
    const n=Number(ts||0); if(!n)return t('settings.never_logged_in','Never');
    try{return new Intl.DateTimeFormat(window.WGToolsI18n?.getLanguage?.()==='ru'?'ru-RU':'en-GB',{dateStyle:'medium',timeStyle:'short'}).format(new Date(n*1000));}
    catch(_){return new Date(n*1000).toLocaleString();}
  }

  async function loadUsers(){
    const body=$('users-table-body'); if(!body)return;
    try{
      const r=await fetch('/api/users',{cache:'no-store'}); const d=await r.json(); if(!r.ok)throw new Error(d.error||'Failed');
      const users=d.users||[]; const current=Number(d.current_user_id||0);
      body.innerHTML=users.map(u=>`<tr><td><div class="peer-name">${esc(u.username)}</div>${Number(u.id)===current?`<div class="subtle">${esc(t('settings.current_user','Current user'))}</div>`:''}</td><td>${esc(formatDate(u.created_at))}</td><td>${esc(formatDate(u.last_login))}</td><td><div class="action-row"><button class="btn small" data-user-action="password" data-user-id="${Number(u.id)}" data-user-name="${esc(u.username)}">${esc(t('settings.change_password','Change password'))}</button><button class="btn small danger" data-user-action="delete" data-user-id="${Number(u.id)}" data-user-name="${esc(u.username)}" ${Number(u.id)===current?'disabled':''}>${esc(t('settings.delete_user','Delete'))}</button></div></td></tr>`).join('') || `<tr><td colspan="4" class="empty">—</td></tr>`;
    }catch(e){body.innerHTML=`<tr><td colspan="4" class="empty">${esc(e.message)}</td></tr>`;}
  }

  function openAddUser(){
    $('user-form')?.reset(); operationStatus('user-form-status',''); modalShow('user-modal',true); setTimeout(()=>$('new-user-name')?.focus(),30);
  }

  async function createUser(event){
    event.preventDefault(); const password=$('new-user-password').value; const repeat=$('new-user-password-repeat').value;
    if(password!==repeat){operationStatus('user-form-status',t('settings.passwords_mismatch','Passwords do not match.'),'error');return;}
    const button=event.currentTarget.querySelector('button[type="submit"]'); button.disabled=true;
    try{
      const r=await fetch('/api/users',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:$('new-user-name').value.trim(),password})}); const d=await r.json(); if(!r.ok)throw new Error(d.error||'Failed');
      modalShow('user-modal',false); toast(t('settings.user_created_ok','User created.')); await loadUsers();
    }catch(e){operationStatus('user-form-status',e.message,'error');}finally{button.disabled=false;}
  }

  function openPasswordUser(id,name){
    $('password-form')?.reset(); $('password-user-id').value=String(id); $('password-user-name').textContent=name; operationStatus('password-form-status',''); modalShow('password-modal',true); setTimeout(()=>$('password-new')?.focus(),30);
  }

  async function saveUserPassword(event){
    event.preventDefault(); const password=$('password-new').value; const repeat=$('password-repeat').value;
    if(password!==repeat){operationStatus('password-form-status',t('settings.passwords_mismatch','Passwords do not match.'),'error');return;}
    const id=Number($('password-user-id').value); const button=event.currentTarget.querySelector('button[type="submit"]'); button.disabled=true;
    try{
      const r=await fetch(`/api/users/${id}/password`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})}); const d=await r.json(); if(!r.ok)throw new Error(d.error||'Failed');
      modalShow('password-modal',false); toast(t('settings.password_changed','Password changed.'));
    }catch(e){operationStatus('password-form-status',e.message,'error');}finally{button.disabled=false;}
  }

  async function deleteUser(id,name){
    const template=t('settings.delete_user_confirm','Delete user {name}?'); if(!confirm(template.replace('{name}',name)))return;
    try{const r=await fetch(`/api/users/${id}`,{method:'DELETE'});const d=await r.json();if(!r.ok)throw new Error(d.error||'Failed');toast(t('settings.user_deleted','User deleted.'));await loadUsers();}catch(e){toast(e.message);}
  }

  async function logout(){
    try{await fetch('/api/auth/logout',{method:'POST'});}finally{location.replace('/login');}
  }

  function bindUserManagement(){
    $('add-user-button')?.addEventListener('click',openAddUser); $('user-form')?.addEventListener('submit',createUser); $('password-form')?.addEventListener('submit',saveUserPassword); $('logout-button')?.addEventListener('click',logout);
    $('users-table-body')?.addEventListener('click',e=>{const b=e.target.closest('[data-user-action]');if(!b||b.disabled)return;const id=Number(b.dataset.userId),name=b.dataset.userName||'';if(b.dataset.userAction==='password')openPasswordUser(id,name);else if(b.dataset.userAction==='delete')deleteUser(id,name);});
    if(page==='settings')loadUsers();
  }

  function auditActionLabel(action){
    const key=`audit.action.${String(action||'').replace(/[^a-z0-9_.-]/gi,'_')}`;
    return t(key,String(action||'—').replace(/[._-]+/g,' '));
  }

  function auditResultLabel(result){
    const value=String(result||'—');
    const lower=value.toLocaleLowerCase();
    if(lower.startsWith('endpoint '))return `${t('audit.result.endpoint','Endpoint')} ${value.slice(9)}`;
    if(lower.startsWith('error:'))return `${t('audit.result.error','Error')}: ${value.slice(value.indexOf(':')+1).trim()}`;
    const key=`audit.result.${value.replace(/[^a-z0-9_.-]/gi,'_')}`;
    return t(key,value);
  }

  let auditItems=[];

  function auditTone(item){
    const action=String(item?.action||'').toLocaleLowerCase(), result=String(item?.result||'').toLocaleLowerCase();
    if(action==='wireguard.client_connected')return 'connection';
    if(/failed|deleted|stopped|detached/.test(action)||/failed|error|invalid|denied/.test(result))return 'danger';
    if(/created|started|installed|restored|auth\.login$/.test(action))return 'success';
    if(/updated|applied|changed|rotated|scheduled|restarted/.test(action))return 'warning';
    return 'info';
  }

  function syncAuditSearchClear(){
    const clear=$('audit-quick-search-clear');
    if(clear)clear.hidden=!String($('audit-quick-search')?.value||'').length;
  }

  function renderAudit(){
    const body=$('audit-table-body'); if(!body)return;
    const query=String($('audit-quick-search')?.value||'').trim().toLocaleLowerCase();
    const items=query?auditItems.filter(item=>{
      const haystack=[formatDate(item.created_at),item.username,auditActionLabel(item.action),item.action,item.object,auditResultLabel(item.result),item.result].map(value=>String(value||'').toLocaleLowerCase()).join(' ');
      return haystack.includes(query);
    }):auditItems;
    syncAuditSearchClear();
    if(!auditItems.length){body.innerHTML=`<tr><td colspan="5" class="empty">${esc(t('settings.audit_empty','No audit events yet'))}</td></tr>`;return;}
    if(!items.length){body.innerHTML=`<tr><td colspan="5" class="empty">${esc(t('settings.audit_search_empty','No audit events match the search'))}</td></tr>`;return;}
    body.innerHTML=items.map(item=>{
      const tone=auditTone(item), username=item.username||'system', userClass=username==='system'?'system':'user';
      return `<tr class="audit-row audit-tone-${tone}"><td>${esc(formatDate(item.created_at))}</td><td><span class="audit-user-badge audit-user-${userClass}">${esc(username)}</span></td><td><span class="audit-action-badge">${esc(auditActionLabel(item.action))}</span></td><td>${esc(item.object||'—')}</td><td><span class="audit-result-badge">${esc(auditResultLabel(item.result))}</span></td></tr>`;
    }).join('');
  }

  async function loadAudit(){
    const body=$('audit-table-body'); if(page!=='settings'||!body)return;
    body.innerHTML=`<tr><td colspan="5" class="empty">${esc(t('common.loading','Loading…'))}</td></tr>`;
    try{
      const r=await fetch('/api/audit?limit=1000',{cache:'no-store'});const d=await r.json();if(!r.ok)throw new Error(d.error||'Failed');
      auditItems=d.items||[]; renderAudit();
    }catch(e){body.innerHTML=`<tr><td colspan="5" class="empty">${esc(e.message)}</td></tr>`;}
  }

  function bindAudit(){
    const search=$('audit-quick-search'), clear=$('audit-quick-search-clear');
    $('audit-log-button')?.addEventListener('click',()=>{modalShow('audit-modal');loadAudit();});
    $('audit-refresh-button')?.addEventListener('click',loadAudit);
    search?.addEventListener('input',renderAudit);
    clear?.addEventListener('click',()=>{if(!search)return;search.value='';syncAuditSearchClear();search.focus();renderAudit();});
    syncAuditSearchClear();
  }

  let telegramState = null;

  function parseNumericLines(value){
    const items=String(value||'').split(/[\s,;]+/).map(x=>x.trim()).filter(Boolean);
    const result=[];
    for(const item of items){
      if(!/^\d+$/.test(item) || Number(item)<=0) throw new Error(`${t('settings.telegram_allowed_ids','Allowed Telegram user IDs')}: ${item}`);
      const n=Number(item); if(!result.includes(n))result.push(n);
    }
    return result;
  }

  function parseTextList(value){ return String(value||'').split(/[\s,;]+/).map(x=>x.trim()).filter(Boolean); }

  function renderTelegramSettings(data){
    telegramState=data||{};
    const enabled=$('telegram-enabled'); if(enabled)enabled.checked=Boolean(data?.enabled);
    const token=$('telegram-token'); if(token){token.value='';token.placeholder=data?.token_masked||t('settings.telegram_not_configured','Not configured');}
    const ids=$('telegram-allowed-ids'); if(ids)ids.value=(data?.allowed_user_ids||[]).join('\n');
    const endpoint=$('telegram-endpoint'); if(endpoint)endpoint.value=data?.default_endpoint||'';
    const dns=$('telegram-dns'); if(dns)dns.value=(data?.default_dns||[]).join(', ');
    const language=$('telegram-language'); if(language)language.value=data?.language||'auto';
    const remove=$('telegram-remove-token-button'); if(remove)remove.disabled=!data?.token_configured;
    const botName=$('telegram-bot-name'); if(botName)botName.textContent=data?.bot_username?`@${data.bot_username}`:t('settings.telegram_not_configured','Not configured');
    const last=$('telegram-last-poll'); if(last)last.textContent=`${t('settings.telegram_last_poll','Last Telegram contact')}: ${data?.last_poll_at?formatDate(data.last_poll_at):'—'}`;
    const badge=$('telegram-status-badge');
    if(badge){
      let label=t('settings.telegram_not_configured','Not configured'), cls='badge';
      if(!data?.enabled){label=data?.token_configured?t('settings.telegram_disabled','Disabled'):t('settings.telegram_not_configured','Not configured');cls='badge';}
      else if(data?.last_error){label=t('common.error','Error');cls='badge warn';}
      else if(data?.last_poll_at && (Date.now()/1000-Number(data.last_poll_at)<90)){label=t('settings.telegram_connected','Connected');cls='badge managed';}
      else if(data?.token_configured){label=t('settings.telegram_waiting','Configured, waiting for bot service');cls='badge warn';}
      badge.textContent=label;badge.className=cls;
    }
    if(data?.last_error)operationStatus('telegram-settings-status',data.last_error,'error');
    else operationStatus('telegram-settings-status','');
  }

  async function loadTelegramSettings(){
    if(page!=='settings'||!$('telegram-settings-form'))return;
    try{
      const r=await fetch('/api/telegram/settings',{cache:'no-store'});const d=await r.json();if(!r.ok)throw new Error(d.error||'Failed');renderTelegramSettings(d.settings||{});
    }catch(e){operationStatus('telegram-settings-status',e.message,'error');}
  }

  async function saveTelegramSettings(event){
    event.preventDefault();
    const button=event.currentTarget.querySelector('button[type="submit"]');if(button)button.disabled=true;
    operationStatus('telegram-settings-status',t('settings.saving','Saving settings…'),'working');
    try{
      const payload={
        enabled:Boolean($('telegram-enabled')?.checked),
        bot_token:$('telegram-token')?.value.trim()||'',
        clear_token:false,
        allowed_user_ids:parseNumericLines($('telegram-allowed-ids')?.value||''),
        default_endpoint:$('telegram-endpoint')?.value.trim()||'',
        default_dns:parseTextList($('telegram-dns')?.value||''),
        language:$('telegram-language')?.value||'auto',
      };
      const r=await fetch('/api/telegram/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const d=await r.json();if(!r.ok)throw new Error(d.error||'Failed');
      renderTelegramSettings(d.settings||{});operationStatus('telegram-settings-status',t('settings.telegram_saved','Telegram settings saved.'),'success');toast(t('settings.telegram_saved','Telegram settings saved.'));
      setTimeout(loadTelegramSettings,1800);
    }catch(e){operationStatus('telegram-settings-status',e.message,'error');}finally{if(button)button.disabled=false;}
  }

  async function testTelegram(){
    const button=$('telegram-test-button');if(button)button.disabled=true;operationStatus('telegram-settings-status',t('common.checking','Checking…'),'working');
    try{
      const r=await fetch('/api/telegram/test',{method:'POST'});const d=await r.json();if(!r.ok)throw new Error(d.error||'Failed');
      const text=d.verified_by_last_poll
        ? t('settings.telegram_test_recent_ok','Telegram bot is working. The direct check timed out, but the bot contacted Telegram recently.')
        : t('settings.telegram_test_ok','Telegram connection is working: @{username}').replace('{username}',d.username||'bot');
      operationStatus('telegram-settings-status',text,'success');toast(text);await loadTelegramSettings();
    }catch(e){operationStatus('telegram-settings-status',e.message,'error');}finally{if(button)button.disabled=false;}
  }

  async function removeTelegramToken(){
    if(!confirm(t('settings.telegram_remove_token_confirm','Remove the saved Telegram bot token and disable the bot?')))return;
    const button=$('telegram-remove-token-button');if(button)button.disabled=true;
    try{
      const current=telegramState||{};
      const payload={enabled:false,bot_token:'',clear_token:true,allowed_user_ids:current.allowed_user_ids||[],default_endpoint:current.default_endpoint||'',default_dns:current.default_dns||[],language:current.language||'auto'};
      const r=await fetch('/api/telegram/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const d=await r.json();if(!r.ok)throw new Error(d.error||'Failed');renderTelegramSettings(d.settings||{});toast(t('settings.telegram_saved','Telegram settings saved.'));
    }catch(e){operationStatus('telegram-settings-status',e.message,'error');}finally{if(button)button.disabled=false;}
  }

  function bindTelegramSettings(){
    $('telegram-settings-form')?.addEventListener('submit',saveTelegramSettings);
    $('telegram-test-button')?.addEventListener('click',testTelegram);
    $('telegram-remove-token-button')?.addEventListener('click',removeTelegramToken);
    if(page==='settings')loadTelegramSettings();
  }

  async function saveAppSettings(event){
    event.preventDefault();
    const payload={
      refresh_seconds:Number($('settings-refresh-seconds')?.value||5),
      online_threshold_seconds:Number($('settings-online-threshold')?.value||180),
      backup_retention:Number($('settings-backup-retention')?.value||20),
    };
    const button=event.currentTarget.querySelector('button[type="submit"]'); if(button)button.disabled=true;
    operationStatus('app-settings-status',t('settings.saving','Saving settings…'),'working');
    try{
      const r=await fetch('/api/app-settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}); const d=await r.json(); if(!r.ok)throw new Error(d.error||'Failed');
      operationStatus('app-settings-status',t('settings.saved_reload','Settings saved. Reloading…'),'success'); toast(t('settings.saved','Settings saved.')); setTimeout(()=>location.reload(),450);
    }catch(e){operationStatus('app-settings-status',e.message,'error'); if(button)button.disabled=false;}
  }

  function bindHelp(){
    const button=$('help-button');
    if(!button)return;
    const selectSection=id=>{
      document.querySelectorAll('[data-help-target]').forEach(b=>b.classList.toggle('active',b.dataset.helpTarget===id));
      document.querySelectorAll('[data-help-section]').forEach(section=>section.hidden=section.dataset.helpSection!==id);
      const content=document.querySelector('#help-modal .help-content'); if(content)content.scrollTop=0;
    };
    button.addEventListener('click',()=>{
      const current={dashboard:'dashboard',server:'server',clients:'clients',settings:'settings'}[page]||'dashboard';
      selectSection(current);
      modalShow('help-modal',true);
    });
    document.querySelectorAll('[data-help-target]').forEach(b=>b.addEventListener('click',()=>selectSection(b.dataset.helpTarget)));
  }


  function migrationFilenameFromDisposition(value){
    const text=String(value||'');
    const utf=text.match(/filename\*=UTF-8''([^;]+)/i);
    if(utf){try{return decodeURIComponent(utf[1].replace(/^"|"$/g,''));}catch(_){}}
    const plain=text.match(/filename="?([^";]+)"?/i);
    return plain?plain[1]:'WGTools-backup.wgtbackup';
  }

  async function downloadMigrationBackup(){
    const button=$('migration-backup-download-button'); if(!button)return;
    button.disabled=true; operationStatus('migration-backup-status',t('settings.full_backup_creating','Creating a complete backup…'),'working');
    try{
      const r=await fetch('/api/migration/backup',{cache:'no-store'});
      if(!r.ok){const d=await r.json().catch(()=>({}));throw new Error(d.error||t('settings.full_backup_create_failed','Could not create the full backup'));}
      const blob=await r.blob();
      const name=migrationFilenameFromDisposition(r.headers.get('content-disposition'));
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a'); a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),2000);
      operationStatus('migration-backup-status',t('settings.full_backup_downloaded','Backup created and downloaded. Store it securely.'),'success');
      toast(t('settings.full_backup_downloaded_short','Full backup downloaded.'));
    }catch(e){operationStatus('migration-backup-status',e.message,'error');toast(e.message);}
    finally{button.disabled=false;}
  }

  function migrationFileChanged(){
    const input=$('migration-backup-file'), label=$('migration-selected-file'), restore=$('migration-backup-restore-button');
    const file=input?.files?.[0]||null;
    if(label) label.textContent=file?`${file.name} · ${fmtBytes(file.size)}`:t('settings.full_backup_no_file','No backup selected');
    if(restore) restore.disabled=!file;
    operationStatus('migration-backup-status','');
  }

  async function restoreMigrationBackup(){
    const input=$('migration-backup-file'), file=input?.files?.[0], button=$('migration-backup-restore-button');
    if(!file||!button)return;
    if(!confirm(t('settings.full_backup_restore_confirm','Restore this full WGTools backup? Current users, settings, managed client data and WireGuard configuration will be replaced. WireGuard may restart.')))return;
    button.disabled=true;
    const download=$('migration-backup-download-button'), select=$('migration-backup-select-button'); if(download)download.disabled=true;if(select)select.disabled=true;
    operationStatus('migration-backup-status',t('settings.full_backup_restoring','Validating backup, creating a safety copy and restoring…'),'working');
    try{
      const r=await fetch('/api/migration/restore',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-WGTools-Backup-Name':file.name},body:file});
      const d=await r.json(); if(!r.ok)throw new Error(d.error||t('settings.full_backup_restore_failed','Restore failed'));
      operationStatus('migration-backup-status',t('settings.full_backup_restored','Backup restored successfully. Sign in with an account from the restored backup.'),'success');
      toast(t('settings.full_backup_restored_short','Backup restored.'));
      setTimeout(()=>{location.href='/login';},1200);
    }catch(e){
      operationStatus('migration-backup-status',e.message,'error'); toast(e.message);
      button.disabled=false; if(download)download.disabled=false;if(select)select.disabled=false;
    }
  }

  function bindMigrationBackup(){
    const input=$('migration-backup-file');
    $('migration-backup-download-button')?.addEventListener('click',downloadMigrationBackup);
    $('migration-backup-select-button')?.addEventListener('click',()=>input?.click());
    input?.addEventListener('change',migrationFileChanged);
    $('migration-backup-restore-button')?.addEventListener('click',restoreMigrationBackup);
  }

  let updateRelease=null;
  let updatePollTimer=null;
  let updateNoticeTimer=null;
  const updateNoticeStorageKey='wgtools.updateNotice';

  function rememberUpdateNotice(data){
    try{
      if(data?.update_available&&data?.latest_version)localStorage.setItem(updateNoticeStorageKey,JSON.stringify({update_available:true,latest_version:data.latest_version,current_version:data.current_version||'',tag_name:data.tag_name||'',checked_at:data.checked_at||Math.floor(Date.now()/1000)}));
      else if(data&&data.update_available===false)localStorage.removeItem(updateNoticeStorageKey);
    }catch(_){}
  }

  function restoreUpdateNotice(){
    try{
      const raw=localStorage.getItem(updateNoticeStorageKey); if(!raw)return;
      const data=JSON.parse(raw); if(data?.update_available&&data?.latest_version)renderSidebarUpdateNotice(data);
    }catch(_){}
  }

  function renderSidebarUpdateNotice(data){
    const notice=$('sidebar-update-notice'); if(!notice)return;
    const available=Boolean(data?.update_available&&data?.latest_version);
    notice.hidden=!available;
    if(!available)return;
    const version=$('sidebar-update-version'); if(version)version.textContent=`v${data.latest_version}`;
    const label=`${t('settings.update_sidebar','Update available')} · v${data.latest_version}`;
    notice.setAttribute('aria-label',label);
  }

  async function refreshUpdateNotice(){
    try{
      const r=await fetch('/api/update/notice',{cache:'no-store'});const d=await r.json();if(!r.ok)return;
      rememberUpdateNotice(d);
      renderSidebarUpdateNotice(d);
      if(page==='settings'&&$('check-updates-button')&&d?.latest_version)renderUpdateRelease(d);
    }catch(_){}
  }

  function setUpdateBadge(text,kind=''){
    const badge=$('update-status-badge'); if(!badge)return;
    badge.textContent=text; badge.className=`badge ${kind}`.trim();
  }

  function renderUpdateRelease(data){
    updateRelease=data||null;
    rememberUpdateNotice(data);
    renderSidebarUpdateNotice(data);
    const latest=$('update-latest-version'); if(latest)latest.textContent=data?.latest_version?`v${data.latest_version}`:'—';
    const current=$('update-current-version'); if(current&&data?.current_version)current.textContent=data.current_version;
    const notesWrap=$('update-release-notes-wrap'), notes=$('update-release-notes'), link=$('update-release-link');
    if(notesWrap)notesWrap.hidden=!data?.release_notes;
    if(notes)notes.textContent=data?.release_notes||'';
    if(link&&data?.release_url)link.href=data.release_url;
    const apply=$('apply-update-button');
    if(data?.update_available){
      setUpdateBadge(t('settings.update_available','Update available'),'warn');
      if(apply){apply.hidden=false;apply.disabled=false;apply.textContent=`${t('settings.update_wgtools','Update WGTools')} · v${data.latest_version}`;}
      operationStatus('update-operation-status',`${t('settings.update_available','Update available')}: v${data.current_version} → v${data.latest_version}`,'working');
    }else{
      setUpdateBadge(t('settings.update_current','Up to date'),'managed');
      if(apply){apply.hidden=true;apply.disabled=true;}
      operationStatus('update-operation-status',t('settings.update_no_update','WGTools is already up to date.'),'success');
    }
  }

  async function checkUpdates(){
    const check=$('check-updates-button'), apply=$('apply-update-button');
    if(check)check.disabled=true;if(apply)apply.disabled=true;
    setUpdateBadge(t('common.checking','Checking…'),'warn');
    operationStatus('update-operation-status',t('settings.update_checking','Checking the latest published GitHub Release…'),'working');
    try{
      const r=await fetch('/api/update/check',{cache:'no-store'});const d=await r.json();if(!r.ok)throw new Error(d.error||t('settings.update_check_failed','Could not check for updates'));
      renderUpdateRelease(d);
    }catch(e){
      setUpdateBadge(t('settings.update_check_failed','Check failed'),'');
      operationStatus('update-operation-status',e.message,'error');toast(e.message);
    }finally{
      if(check)check.disabled=false;
      if(apply&&updateRelease?.update_available)apply.disabled=false;
    }
  }

  function updateProgressText(data){
    if(data?.state==='queued')return t('settings.update_queued','Update queued. Waiting for the updater service…');
    if(data?.state==='rolling_back')return t('settings.update_rolling_back','Update failed. Restoring the previous WGTools application…');
    if(data?.state==='running'){
      if(data.phase==='backup')return t('settings.update_backup_running','Creating the automatic full backup before update…');
      if(data.phase==='download')return t('settings.update_downloading','Downloading and validating the GitHub release…');
      if(data.phase==='install')return t('settings.update_installing','Installing the update. The web interface may be unavailable briefly…');
      return t('settings.update_running','Creating safety backups…');
    }
    return data?.message||t('settings.update_status_unknown','Update status is unavailable. Retrying…');
  }

  async function pollUpdateStatus(deadline=Date.now()+12*60*1000){
    if(updatePollTimer){clearTimeout(updatePollTimer);updatePollTimer=null;}
    if(Date.now()>deadline){operationStatus('update-operation-status',t('settings.update_status_unknown','Update status is unavailable. Retrying…'),'error');return;}
    try{
      const r=await fetch('/api/update/status',{cache:'no-store'});const d=await r.json();if(!r.ok)throw new Error(d.error||'Status unavailable');
      if(d.state==='success'){
        const version=d.target_version||d.current_version||'';
        rememberUpdateNotice({update_available:false});
        setUpdateBadge(t('settings.update_current','Up to date'),'managed');
        operationStatus('update-operation-status',t('settings.update_success','WGTools was updated successfully to v{version}. Reloading…').replace('{version}',version),'success');
        setTimeout(()=>location.reload(),1400);return;
      }
      if(d.state==='error'){
        setUpdateBadge(t('settings.update_failed','Update failed'),'');
        let message=d.error||d.message||t('settings.update_failed','WGTools update failed.');
        if(d.rollback_ok)message+=`\n${t('settings.update_rollback_ok','The previous WGTools application was restored automatically.')}`;
        operationStatus('update-operation-status',message,'error');
        const check=$('check-updates-button'), apply=$('apply-update-button');if(check)check.disabled=false;if(apply)apply.disabled=false;
        return;
      }
      setUpdateBadge(d.state==='rolling_back'?t('settings.update_failed','Update failed'):t('settings.update_available','Updating…'),'warn');
      operationStatus('update-operation-status',updateProgressText(d),'working');
    }catch(_){
      operationStatus('update-operation-status',t('settings.update_installing','Installing the update. The web interface may be unavailable briefly…'),'working');
    }
    updatePollTimer=setTimeout(()=>pollUpdateStatus(deadline),2000);
  }

  async function applyUpdate(){
    if(!updateRelease?.update_available||!updateRelease?.tag_name)return;
    const current=updateRelease.current_version||$('update-current-version')?.textContent||'';
    const latest=updateRelease.latest_version||'';
    const question=t('settings.update_confirm','Update WGTools from v{current} to v{latest}? A full backup and application rollback copy will be created first. The web interface will restart briefly.').replace('{current}',current).replace('{latest}',latest);
    if(!confirm(question))return;
    const check=$('check-updates-button'), apply=$('apply-update-button');if(check)check.disabled=true;if(apply)apply.disabled=true;
    setUpdateBadge(t('settings.update_available','Updating…'),'warn');
    operationStatus('update-operation-status',t('settings.update_starting','Starting the update…'),'working');
    try{
      const r=await fetch('/api/update/apply',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tag:updateRelease.tag_name})});
      const d=await r.json();if(!r.ok)throw new Error(d.error||t('settings.update_failed','WGTools update failed.'));
      if(!d.scheduled){operationStatus('update-operation-status',d.message||t('settings.update_no_update','WGTools is already up to date.'),'success');if(check)check.disabled=false;return;}
      operationStatus('update-operation-status',t('settings.update_backup_queued','Update queued. WGTools will create an automatic full backup before installing it…'),'working');
      setTimeout(()=>pollUpdateStatus(),1200);
    }catch(e){operationStatus('update-operation-status',e.message,'error');setUpdateBadge(t('settings.update_failed','Update failed'),'');if(check)check.disabled=false;if(apply)apply.disabled=false;}
  }

  async function resumeUpdateStatus(){
    if(page!=='settings'||!$('check-updates-button'))return;
    try{
      const r=await fetch('/api/update/status',{cache:'no-store'});const d=await r.json();if(!r.ok)return;
      const age=Date.now()/1000-Number(d.updated_at||0);
      if(['queued','running','rolling_back'].includes(d.state)){const check=$('check-updates-button'),apply=$('apply-update-button');if(check)check.disabled=true;if(apply)apply.disabled=true;pollUpdateStatus();}
      else if(d.state==='success'&&age<300){operationStatus('update-operation-status',String(d.message||''),'success');}
      else if(d.state==='error'&&age<300){let msg=d.error||d.message||t('settings.update_failed','WGTools update failed.');if(d.rollback_ok)msg+=`\n${t('settings.update_rollback_ok','The previous WGTools application was restored automatically.')}`;operationStatus('update-operation-status',msg,'error');}
    }catch(_){}
  }

  function bindUpdates(){
    $('check-updates-button')?.addEventListener('click',checkUpdates);
    $('apply-update-button')?.addEventListener('click',applyUpdate);
    resumeUpdateStatus();
  }

  function bindAppSettings(){ $('app-settings-form')?.addEventListener('submit',saveAppSettings); $('save-backup-settings-button')?.addEventListener('click',()=>$('app-settings-form')?.requestSubmit()); }

  function setTheme(value){ localStorage.setItem('wgtools.theme',value); let actual=value; if(value==='system')actual=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'; document.documentElement.dataset.theme=actual; }
  function initSettings(){ const theme=localStorage.getItem('wgtools.theme')||'dark'; setTheme(theme); const s=$('theme-select'); if(s){s.value=theme;s.addEventListener('change',()=>setTheme(s.value));} const l=$('language-select'); if(l){l.value=window.WGToolsI18n.getLanguage();l.addEventListener('change',()=>window.WGToolsI18n.setLanguage(l.value));} }

  function fillCreateInterfaceForm(){
    const x=interfacesData.suggested||{};
    if($('new-interface-name'))$('new-interface-name').value=x.interface||'wg1';
    if($('new-interface-display-name'))$('new-interface-display-name').value=x.display_name||'';
    if($('new-interface-vpn-network'))$('new-interface-vpn-network').value=x.vpn_network||'10.0.1.0/24';
    if($('new-interface-server-address'))$('new-interface-server-address').value=x.server_address||firstHostFromCidr(x.vpn_network||'10.0.1.0/24')||'';
    if($('new-interface-port'))$('new-interface-port').value=x.listen_port||51821;
    if($('new-interface-uplink'))$('new-interface-uplink').value=x.uplink_interface||snapshot?.system?.default_uplink||'';
    if($('new-interface-gateway'))$('new-interface-gateway').value=x.gateway||snapshot?.system?.default_gateway||'';
    if($('new-interface-local-network'))$('new-interface-local-network').value=x.local_network||snapshot?.system?.local_network||'';
    if($('new-interface-policy-table'))$('new-interface-policy-table').value=x.policy_table||'';
    if($('new-interface-forwarding'))$('new-interface-forwarding').checked=x.ip_forwarding!==false;
    if($('new-interface-nat'))$('new-interface-nat').checked=x.nat_enabled!==false;
    const addr=$('new-interface-server-address');if(addr)delete addr.dataset.touched;
    operationStatus('interface-create-status','');
  }
  async function openCreateInterface(){
    await fetchInterfaces(true);fillCreateInterfaceForm();modalShow('interface-create-modal',true);setTimeout(()=>$('new-interface-display-name')?.focus(),30);
  }
  function syncNewInterfaceAddress(){const net=$('new-interface-vpn-network'),addr=$('new-interface-server-address');if(!net||!addr||addr.dataset.touched)return;const first=firstHostFromCidr(net.value);if(first)addr.value=first;}
  async function createInterface(event){
    event.preventDefault();const button=$('interface-create-save');if(!button)return;
    const payload={
      interface:$('new-interface-name').value.trim(),display_name:$('new-interface-display-name').value.trim(),
      vpn_network:$('new-interface-vpn-network').value.trim(),server_address:$('new-interface-server-address').value.trim(),listen_port:Number($('new-interface-port').value),
      uplink_interface:$('new-interface-uplink').value.trim(),gateway:$('new-interface-gateway').value.trim(),local_network:$('new-interface-local-network').value.trim(),policy_table:$('new-interface-policy-table').value.trim(),
      nat_enabled:$('new-interface-nat').checked,ip_forwarding:$('new-interface-forwarding').checked,
    };
    const label=payload.display_name?`${payload.interface} · ${payload.display_name}`:payload.interface;
    if(!confirm(t('interfaces.create_confirm','Create and start interface {name}?').replace('{name}',label)))return;
    button.disabled=true;operationStatus('interface-create-status',t('interfaces.creating','Generating keys, writing the new configuration and starting WireGuard…'),'working');
    try{
      const r=await fetch('/api/interfaces/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const d=await r.json();if(!r.ok)throw new Error(d.error||t('interfaces.create_failed','Interface could not be created'));
      operationStatus('interface-create-status',t('interfaces.created','Interface created successfully.'),'success');toast(t('interfaces.created','Interface created successfully.'));
      setInterfaceCookie(payload.interface);setTimeout(()=>{location.href='/server';},500);
    }catch(e){operationStatus('interface-create-status',e.message,'error');toast(e.message);}finally{button.disabled=false;}
  }
  async function deleteInterface(name){
    const item=(interfacesData.interfaces||[]).find(x=>x.name===name);if(!item)return;
    const configured=(interfacesData.interfaces||[]).filter(x=>x.configured);
    if(configured.length<=1){toast(t('interfaces.delete_last','The last configured WireGuard interface cannot be deleted here.'));return;}
    const label=interfaceDisplay(item);
    const message=t('interfaces.delete_confirm','Delete interface {name}? This removes its WireGuard configuration and all peers on this interface. A configuration backup is created first.').replace('{name}',label);
    if(!confirm(message))return;
    const button=document.querySelector(`[data-interface-delete="${CSS.escape(name)}"]`);if(button)button.disabled=true;
    toast(t('interfaces.deleting','Stopping WireGuard and deleting the interface…'),5000);
    try{
      const r=await fetch('/api/interfaces/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({interface:name})});const d=await r.json();if(!r.ok)throw new Error(d.error||t('interfaces.delete_failed','Interface could not be deleted'));
      const backupName=String(d.backup||'').split('/').pop()||'—';
      toast(t('interfaces.deleted','Interface deleted. Backup: {backup}').replace('{backup}',backupName),5000);
      if(d.next_interface)setInterfaceCookie(d.next_interface);
      setTimeout(()=>{location.href='/server';},600);
    }catch(e){toast(e.message,5000);if(button)button.disabled=false;}
  }

  function bindInterfaceManager(){
    $('add-interface-button')?.addEventListener('click',openCreateInterface);$('interface-create-form')?.addEventListener('submit',createInterface);
    $('new-interface-vpn-network')?.addEventListener('input',syncNewInterfaceAddress);$('new-interface-server-address')?.addEventListener('input',e=>e.currentTarget.dataset.touched='1');
  }

  function bindProvisioning(){
    $('install-wireguard-button')?.addEventListener('click',installWireGuard);
    $('create-server-form')?.addEventListener('submit',createServer);
    $('setup-vpn-network')?.addEventListener('input',syncServerAddress);
    $('setup-server-address')?.addEventListener('input',e=>e.currentTarget.dataset.touched='1');
    ['setup-uplink','setup-gateway','setup-local-network'].forEach(id=>$(id)?.addEventListener('input',e=>e.currentTarget.dataset.touched='1'));
  }

  async function boot(){
    setTheme(localStorage.getItem('wgtools.theme')||'dark'); initSettings(); bindDelayedTooltips(); bindHelp(); bindInterfaceSwitcher(); bindInterfaceManager(); bindServerTabs(); bindVps(); bindAppSettings(); bindUpdates(); bindMigrationBackup(); bindTelegramSettings(); bindWireGuardControls(); bindProvisioning(); bindServerEditor(); bindServerRules(); bindClientManagement(); bindRawConfigEditor(); bindUserManagement(); bindAudit();
    restoreUpdateNotice();
    $('refresh-button')?.addEventListener('click',()=>fetchSnapshot(true));
    const dashboardSearch=$('dashboard-peer-search'), dashboardSearchClear=$('dashboard-peer-search-clear');
    const syncDashboardSearchClear=()=>{if(dashboardSearchClear) dashboardSearchClear.hidden=!String(dashboardSearch?.value||'').length;};
    dashboardSearch?.addEventListener('input',()=>{syncDashboardSearchClear();if(snapshot)renderDashboard(snapshot);});
    dashboardSearchClear?.addEventListener('click',()=>{if(!dashboardSearch)return;dashboardSearch.value='';syncDashboardSearchClear();dashboardSearch.focus();if(snapshot)renderDashboard(snapshot);});
    syncDashboardSearchClear();
    $('diagnostics-button')?.addEventListener('click',diagnostics);
    await fetchInterfaces(true);
    await fetchSnapshot();
    refreshUpdateNotice();
    updateNoticeTimer=setInterval(refreshUpdateNotice,10*60*1000);
    if(page==='dashboard'){await loadMetricsHistory();historyTimer=setInterval(loadMetricsHistory,60*1000);}
    if(page!=='settings') timer=setInterval(()=>fetchSnapshot(false),Math.max(2,refreshSeconds)*1000);
  }
  boot();
})();
