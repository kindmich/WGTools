(() => {
  const page = document.body.dataset.page;
  const refreshSeconds = Number(document.body.dataset.refresh || '5');
  const threshold = Number(document.body.dataset.onlineThreshold || '180');
  let snapshot = null;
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
  function online(peer){ const ts=Number(peer.latest_handshake||0); return ts>0 && Date.now()/1000-ts <= threshold; }
  function statusHtml(peer){ const is=online(peer); return `<span class="status-cell ${is?'online':'offline'}"><span class="status-dot peer-status-dot ${is?'online':'offline'}"></span>${is?t('common.online','Online'):t('common.offline','Offline')}</span>`; }
  function typeOf(peer){ return (peer.remote_networks||[]).length ? t('clients.site_to_site','Site-to-site') : t('clients.client','Client'); }
  function toast(msg,duration=3200){ const el=$('toast'); if(!el)return; el.textContent=msg; el.classList.add('show'); setTimeout(()=>el.classList.remove('show'),duration); }
  function healthClass(ok){ return ok ? 'health-ok' : 'health-bad'; }
  function setHidden(id, hidden){ const el=$(id); if(el) el.hidden=hidden; }
  function operationStatus(id, text, kind='info'){
    const el=$(id); if(!el)return;
    if(!text){ el.hidden=true; el.textContent=''; el.className='operation-status'; return; }
    el.hidden=false; el.textContent=text; el.className=`operation-status ${kind}`;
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
    status.textContent=`${data.interface || 'wg0'} · ${serverStateText(data)}`;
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
    if(!peers.length){body.innerHTML=`<tr><td colspan="7" class="empty">${esc(t('clients.no_peers','No peers found'))}</td></tr>`;} else body.innerHTML=peers.map(p=>`<tr><td><div class="peer-name">${esc(p.name||'Unnamed')}</div>${online(p)&&p.endpoint?`<div class="subtle mono">Endpoint: ${esc(p.endpoint)}</div>`:''}</td><td class="mono">${esc(p.vpn_address||'—')}</td><td>${esc(typeOf(p))}</td><td>${statusHtml(p)}</td><td>${esc(ago(p.latest_handshake))}</td><td>${fmtBytes(p.rx_bytes)}</td><td>${fmtBytes(p.tx_bytes)}</td></tr>`).join('');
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

  function renderServer(d){
    const installed=Boolean(d.wireguard?.installed);
    const configured=Boolean(d.wireguard?.config_exists);
    setHidden('edit-server-button', !configured);
    setHidden('wireguard-install-card', installed);
    setHidden('create-server-card', !installed || configured);
    setHidden('configured-server', !configured);

    if(installed && !configured){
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
      operationStatus('server-edit-status',t('server.settings_applied','Server settings saved and applied successfully.'),'success');
      toast(t('server.settings_applied','Server settings saved and applied successfully.'));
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

  function renderClients(d){
    const peers=d.peers||[]; const body=$('client-body'); const add=$('add-client-button');
    if(add) add.disabled=!d.wireguard?.config_exists;
    if(!peers.length){body.innerHTML=`<tr><td colspan="8" class="empty">${esc(t('clients.no_peers','No peers found'))}</td></tr>`;return;}
    body.innerHTML=peers.map((p,index)=>`<tr>
      <td><div class="peer-name">${esc(p.name||'Unnamed')}</div><div class="subtle">${esc(typeOf(p))} · ${p.managed?esc(t('clients.managed','WGTools managed')):esc(t('clients.existing','Existing peer'))}</div></td>
      <td class="mono">${esc(p.vpn_address||'—')}</td>
      <td class="wrap">${(p.remote_networks||[]).length?(p.remote_networks||[]).map(n=>`<span class="tag mono">${esc(n)}</span>`).join(''):'—'}</td>
      <td>${esc(p.persistent_keepalive||'—')}</td><td>${statusHtml(p)}</td><td>${esc(ago(p.latest_handshake))}</td><td>${fmtBytes(p.rx_bytes)} / ${fmtBytes(p.tx_bytes)}</td>
      <td><div class="action-row"><button class="btn small icon-action-btn" data-client-action="duplicate" data-client-index="${index}" data-tooltip="${esc(t('clients.duplicate','Duplicate'))}" aria-label="${esc(t('clients.duplicate','Duplicate'))}">＋</button>${p.managed?`<button class="btn small" data-client-action="config" data-client-index="${index}">${esc(t('common.config','Config'))}</button>`:''}<button class="btn small" data-client-action="edit" data-client-index="${index}">${esc(t('common.edit','Edit'))}</button><button class="btn small danger" data-client-action="delete" data-client-index="${index}">${esc(t('common.delete','Delete'))}</button></div></td>
    </tr>`).join('');
  }

  function splitList(value){ return String(value||'').split(/[\n,]+/).map(x=>x.trim()).filter(Boolean); }
  function sameList(a,b){ const x=[...(a||[])].sort(), y=[...(b||[])].sort(); return x.length===y.length && x.every((v,i)=>v===y[i]); }
  function modalShow(id,show=true){ const el=$(id); if(el)el.hidden=!show; document.body.style.overflow=show?'hidden':''; }
  const ENDPOINT_HISTORY_KEY='wgtools.endpointHistory';
  function serverListenPort(){ return Number(snapshot?.listen_port||snapshot?.config?.interface?.listen_port||51820); }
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
  function renderEndpointHistory(){
    const list=$('client-endpoint-history'); if(!list)return;
    list.innerHTML=loadEndpointHistory().map(host=>`<option value="${esc(host)}"></option>`).join('');
  }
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
    for(const peer of (snapshot?.peers||[])){
      for(const raw of (peer?.remote_networks||[])){
        const value=String(raw||'').trim(); if(!value||seen.has(value))continue; seen.add(value); out.push(value);
      }
    }
    return out;
  }
  function localProtectedNetworks(){
    const lan=snapshot?.config?.detected?.local_network||snapshot?.system?.local_network;
    return [lan,...siteToSiteNetworks()].filter(Boolean);
  }
  function routePresetFor(routes, protectLocal=false){
    const vpn=snapshot?.config?.detected?.vpn_network; const lan=snapshot?.config?.detected?.local_network||snapshot?.system?.local_network; const list=routes||[];
    const site=siteToSiteNetworks();
    if(protectLocal&&list.includes('0.0.0.0/0'))return 'full_except_local';
    if(sameList(list,['0.0.0.0/0']))return 'full';
    if(vpn&&sameList(list,[vpn]))return 'vpn';
    if(vpn&&sameList(list,[vpn,lan,...site].filter(Boolean)))return 'vpn_lan';
    return 'custom';
  }
  function syncRoutePresetFields(){
    const preset=$('client-route-preset')?.value;
    const protectLocal=preset==='full_except_local';
    setHidden('client-local-access-exceptions-field',!protectLocal);
    setHidden('client-protected-networks-reference',!protectLocal);
    if(!protectLocal&&$('client-local-access-exceptions'))$('client-local-access-exceptions').value='';
    const list=$('client-protected-networks-list');
    if(list)list.textContent=protectLocal?localProtectedNetworks().join('\n'):'';
  }
  function applyRoutePreset(clearCustom=false){
    const preset=$('client-route-preset')?.value; const field=$('client-allowed-ips'); if(!field)return;
    syncRoutePresetFields();
    if(preset==='custom'){if(clearCustom)field.value='';return;}
    const vpn=snapshot?.config?.detected?.vpn_network; const lan=snapshot?.config?.detected?.local_network||snapshot?.system?.local_network; const site=siteToSiteNetworks();
    if(preset==='full')field.value='0.0.0.0/0';
    else if(preset==='full_except_local')field.value='0.0.0.0/0';
    else if(preset==='vpn')field.value=vpn||'';
    else if(preset==='vpn_lan')field.value=[vpn,lan,...site].filter(Boolean).join('\n');
  }
  function setClientEditorManaged(managed){
    setHidden('client-config-fields', !managed); setHidden('unmanaged-client-note', managed);
  }
  function syncClientTypeFields(){
    const siteToSite=$('client-type')?.value==='site_to_site';
    setHidden('client-remote-networks-field', !siteToSite);
  }
  function uniqueDuplicateName(base){
    const suffix=t('clients.duplicate_suffix','copy'); const stem=String(base||'Peer').trim()||'Peer';
    const used=new Set((snapshot?.peers||[]).map(p=>String(p.name||'').trim().toLocaleLowerCase()));
    let candidate=`${stem} ${suffix}`; let n=2; while(used.has(candidate.toLocaleLowerCase()))candidate=`${stem} ${suffix} ${n++}`; return candidate;
  }
  function openClientEditor(peer=null,options={}){
    const duplicate=Boolean(options.duplicate&&peer); const editing=Boolean(peer)&&!duplicate; const source=peer; const form=$('client-editor-form'); if(!form)return;
    form.dataset.mode=editing?'edit':'create'; form.dataset.publicKey=editing?(source?.public_key||''):''; form.dataset.managed=editing?String(Boolean(source?.managed)):'true';
    $('client-editor-title').textContent=editing?t('clients.edit_title','Edit client'):t('clients.create_title','Create client');
    $('client-editor-subtitle').textContent=editing?t('clients.edit_subtitle','Update the server-side peer. Changes are applied without restarting WireGuard.'):t('clients.create_subtitle','Create a WireGuard peer and generate its client configuration.');
    $('client-name').value=duplicate?uniqueDuplicateName(source?.name):source?.name||''; $('client-type').value=(source?.remote_networks||[]).length?'site_to_site':'client'; syncClientTypeFields();
    $('client-vpn-address').value=duplicate?(snapshot?.next_free_address||''):(source?.vpn_address||snapshot?.next_free_address||''); $('client-keepalive').value=source?.persistent_keepalive ?? 25;
    $('client-remote-networks').value=duplicate&&$('client-type').value==='site_to_site'?'':(source?.remote_networks||[]).join('\n');
    const managed=duplicate||!editing||Boolean(source?.managed); setClientEditorManaged(managed); form.dataset.managed=String(managed);
    if(managed){
      const routes=source?.managed&&source?.client_allowed_ips?.length?source.client_allowed_ips:['0.0.0.0/0'];
      const endpoint=splitEndpoint(source?.managed?source?.client_endpoint:'');
      $('client-server-host').value=endpoint.host;
      $('client-server-port').value=serverListenPort();
      $('client-dns').value=source?.managed?(source?.client_dns||[]).join(', '):'';
      $('client-allowed-ips').value=routes.join('\n');
      $('client-local-access-exceptions').value=(source?.managed?source?.local_access_exceptions||[]:[]).join(', ');
      $('client-route-preset').value=routePresetFor(routes,Boolean(source?.managed&&source?.protect_local_networks)); applyRoutePreset(false); renderEndpointHistory();
    } else {
      $('client-server-host').value=''; $('client-server-port').value=serverListenPort(); $('client-dns').value=''; $('client-allowed-ips').value=''; $('client-local-access-exceptions').value=''; $('client-route-preset').value='custom'; syncRoutePresetFields(); renderEndpointHistory();
    }
    operationStatus('client-editor-status',duplicate?(($('client-type').value==='site_to_site'?`${t('clients.duplicate_ready','A copy is ready.')}\n${t('clients.duplicate_site_hint','Remote networks were cleared to prevent duplicate routes.')}`:t('clients.duplicate_ready','A copy is ready.'))):'','info');
    modalShow('client-editor-modal',true); setTimeout(()=>$('client-name')?.focus(),30);
  }
  function clientPayloadFromForm(){
    const managed=$('client-editor-form')?.dataset.managed==='true';
    const siteToSite=$('client-type').value==='site_to_site';
    const host=managed?$('client-server-host').value.trim():'';
    const port=managed?Number($('client-server-port').value||serverListenPort()):serverListenPort();
    const protectLocal=managed&&$('client-route-preset')?.value==='full_except_local';
    return {name:$('client-name').value.trim(),type:$('client-type').value,vpn_address:$('client-vpn-address').value.trim(),remote_networks:siteToSite?splitList($('client-remote-networks').value):[],persistent_keepalive:Number($('client-keepalive').value||0),endpoint:managed?joinEndpoint(host,port):'',client_allowed_ips:managed?splitList($('client-allowed-ips').value):[],protect_local_networks:protectLocal,local_access_exceptions:protectLocal?splitList($('client-local-access-exceptions').value):[],dns:managed?splitList($('client-dns').value):[]};
  }
  async function saveClient(event){
    event.preventDefault(); const form=$('client-editor-form'), button=$('save-client-button'); if(!form||!button)return;
    const editing=form.dataset.mode==='edit'; const payload=clientPayloadFromForm(); if(editing)payload.public_key=form.dataset.publicKey;
    if(!payload.name||!payload.vpn_address){operationStatus('client-editor-status',t('clients.required','Name and VPN address are required.'),'error');return;}
    if(payload.type==='site_to_site'&&!payload.remote_networks.length){operationStatus('client-editor-status',t('clients.remote_required','Enter at least one remote network for a Site-to-site peer.'),'error');return;}
    const others=(snapshot?.peers||[]).filter(p=>!editing||p.public_key!==form.dataset.publicKey);
    if(others.some(p=>String(p.name||'').trim().toLocaleLowerCase()===payload.name.toLocaleLowerCase())){operationStatus('client-editor-status',t('clients.duplicate_name_error','A peer with this name already exists.'),'error');return;}
    const wantedIp=String(payload.vpn_address||'').split('/')[0];
    if(others.some(p=>String(p.vpn_address||'').split('/')[0]===wantedIp)){operationStatus('client-editor-status',t('clients.duplicate_address_error','This VPN address is already used by another peer.'),'error');return;}
    button.disabled=true; operationStatus('client-editor-status',editing?t('clients.updating','Updating client…'):t('clients.creating','Creating keys and applying client…'),'working');
    try{
      const r=await fetch(editing?'/api/clients/update':'/api/clients/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}); const d=await r.json(); if(!r.ok)throw new Error(d.error||'Operation failed');
      operationStatus('client-editor-status',d.message||t('clients.saved','Client saved'),'success'); if(form.dataset.managed==='true')saveEndpointHistory($('client-server-host')?.value); await fetchSnapshot(); modalShow('client-editor-modal',false); toast(t('clients.saved','Client saved'));
      if(!editing&&d.public_key&&payload.endpoint) await openClientConfig(d.public_key);
    }catch(e){operationStatus('client-editor-status',e.message,'error');}finally{button.disabled=false;}
  }
  async function deleteClient(peer){
    if(!peer)return; if(!confirm(`${t('clients.delete_confirm','Delete this client from WireGuard? A backup of wg0.conf will be created first.')}\n\n${peer.name||peer.vpn_address||''}`))return;
    try{const r=await fetch('/api/clients/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({public_key:peer.public_key})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Delete failed');toast(t('clients.deleted','Client deleted'));await fetchSnapshot();}catch(e){toast(e.message);}
  }
  let currentConfigKey=''; let qrObjectUrl=''; let configFilename='wireguard-client.conf';
  async function openClientConfig(publicKey){
    currentConfigKey=publicKey; modalShow('client-config-modal',true); $('client-config-text').value=''; $('client-qr-image').hidden=true; $('client-qr-loading').hidden=false;
    try{
      const r=await fetch('/api/clients/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({public_key:publicKey})}); const d=await r.json(); if(!r.ok)throw new Error(d.error||t('clients.config_unavailable','Configuration unavailable'));
      $('client-config-text').value=d.config||''; configFilename=d.filename||'wireguard-client.conf'; $('client-config-title').textContent=d.name||t('clients.config_title','Client configuration');
      const qr=await fetch('/api/clients/qr',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({public_key:publicKey})}); if(!qr.ok){const err=await qr.json().catch(()=>({}));throw new Error(err.error||'QR failed');}
      const blob=await qr.blob(); if(qrObjectUrl)URL.revokeObjectURL(qrObjectUrl); qrObjectUrl=URL.createObjectURL(blob); $('client-qr-image').src=qrObjectUrl; $('client-qr-image').hidden=false; $('client-qr-loading').hidden=true;
    }catch(e){$('client-qr-loading').textContent=e.message;toast(e.message);}
  }
  async function downloadClientConfig(){
    if(!currentConfigKey)return; try{const r=await fetch('/api/clients/config/download',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({public_key:currentConfigKey})});if(!r.ok){const d=await r.json().catch(()=>({}));throw new Error(d.error||'Download failed');}const blob=await r.blob();const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=configFilename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){toast(e.message);}
  }
  async function copyClientConfig(){
    const text=$('client-config-text')?.value||''; if(!text)return; try{await navigator.clipboard.writeText(text);toast(t('clients.copy_done','Configuration copied'));}catch{toast('Clipboard unavailable');}
  }
  function bindClientManagement(){
    $('add-client-button')?.addEventListener('click',()=>openClientEditor()); $('client-editor-form')?.addEventListener('submit',saveClient); $('client-type')?.addEventListener('change',syncClientTypeFields); $('client-route-preset')?.addEventListener('change',()=>applyRoutePreset(true)); $('client-allowed-ips')?.addEventListener('input',()=>{if($('client-route-preset')){$('client-route-preset').value='custom';syncRoutePresetFields();}}); renderEndpointHistory();
    $('client-body')?.addEventListener('click',e=>{const b=e.target.closest('[data-client-action]');if(!b||!snapshot)return;const peer=(snapshot.peers||[])[Number(b.dataset.clientIndex)];if(!peer)return;if(b.dataset.clientAction==='duplicate')openClientEditor(peer,{duplicate:true});else if(b.dataset.clientAction==='edit')openClientEditor(peer);else if(b.dataset.clientAction==='delete')deleteClient(peer);else if(b.dataset.clientAction==='config')openClientConfig(peer.public_key);});
    document.querySelectorAll('[data-modal-close]').forEach(b=>b.addEventListener('click',()=>modalShow(b.dataset.modalClose,false))); document.querySelectorAll('.modal-backdrop').forEach(m=>m.addEventListener('click',e=>{if(e.target===m)modalShow(m.id,false);}));
    document.addEventListener('keydown',e=>{if(e.key==='Escape'){document.querySelectorAll('.modal-backdrop:not([hidden])').forEach(m=>modalShow(m.id,false));}}); $('download-config-button')?.addEventListener('click',downloadClientConfig); $('copy-config-button')?.addEventListener('click',copyClientConfig);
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
    const ok=confirm(t('settings.raw_config_confirm','Save this wg0.conf and apply it now? The WireGuard interface will be restarted. A backup is created first and WGTools will roll back automatically if the new configuration does not start.'));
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
      const text=t('settings.telegram_test_ok','Telegram connection is working: @{username}').replace('{username}',d.username||'bot');operationStatus('telegram-settings-status',text,'success');toast(text);await loadTelegramSettings();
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

  function setUpdateBadge(text,kind=''){
    const badge=$('update-status-badge'); if(!badge)return;
    badge.textContent=text; badge.className=`badge ${kind}`.trim();
  }

  function renderUpdateRelease(data){
    updateRelease=data||null;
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
      operationStatus('update-operation-status',t('settings.update_queued','Update queued. Waiting for the updater service…'),'working');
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

  function bindProvisioning(){
    $('install-wireguard-button')?.addEventListener('click',installWireGuard);
    $('create-server-form')?.addEventListener('submit',createServer);
    $('setup-vpn-network')?.addEventListener('input',syncServerAddress);
    $('setup-server-address')?.addEventListener('input',e=>e.currentTarget.dataset.touched='1');
    ['setup-uplink','setup-gateway','setup-local-network'].forEach(id=>$(id)?.addEventListener('input',e=>e.currentTarget.dataset.touched='1'));
  }

  async function boot(){
    setTheme(localStorage.getItem('wgtools.theme')||'dark'); initSettings(); bindDelayedTooltips(); bindHelp(); bindAppSettings(); bindUpdates(); bindMigrationBackup(); bindTelegramSettings(); bindWireGuardControls(); bindProvisioning(); bindServerEditor(); bindServerRules(); bindClientManagement(); bindRawConfigEditor(); bindUserManagement();
    $('refresh-button')?.addEventListener('click',()=>fetchSnapshot(true)); $('diagnostics-button')?.addEventListener('click',diagnostics);
    await fetchSnapshot();
    if(page==='dashboard'){await loadMetricsHistory();historyTimer=setInterval(loadMetricsHistory,60*1000);}
    if(page!=='settings') timer=setInterval(()=>fetchSnapshot(false),Math.max(2,refreshSeconds)*1000);
  }
  boot();
})();
