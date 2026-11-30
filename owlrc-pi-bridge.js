/* OwlRC Pi Camera Bridge: rear-camera live view + guide-compatible answer LEDs. */
(() => {
  'use strict';
  const CONFIG_KEY = 'owlrc_pi_live_v2';
  let cfg = { url:'', token:'', enabled:false };
  try { cfg = { ...cfg, ...JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}') }; } catch (_) {}
  let socket = null, ready = false, retry = null, lastFrame = 0, encoding = false;
  const FRAME_INTERVAL = 250; // ~4 fps maximum, conservative for Pi Zero 2 W
  const canvas = document.createElement('canvas');
  canvas.width = 320; canvas.height = 240;
  const ctx = canvas.getContext('2d', { alpha:false });
  const status = document.createElement('div');
  status.id = 'owlrc-pi-status';
  status.setAttribute('role','status');
  status.style.cssText = 'position:fixed;top:74px;right:8px;z-index:8;background:#111b27e8;color:white;border-radius:8px;padding:6px 9px;font:12px system-ui;pointer-events:none';
  status.textContent = 'Pi bridge: disabled';
  document.body.appendChild(status);
  const controls = document.createElement('div');
  controls.style.cssText='display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:2px 0 12px';
  const btn=document.createElement('button');
  btn.type='button'; btn.className='chip'; btn.textContent='Pi Live View Settings';
  controls.appendChild(btn);
  const hint=document.createElement('span');
  hint.textContent='iPhone camera → 2-inch Pi display + A–E LEDs';
  hint.style.cssText='font:12px system-ui;color:var(--muted,#777)';
  controls.appendChild(hint);
  (document.getElementById('sheet') || document.body).prepend(controls);
  const label = message => { status.textContent='Pi bridge: '+message; };
  function save(){ localStorage.setItem(CONFIG_KEY,JSON.stringify(cfg)); }
  function cancelRetry(){ if (retry) clearTimeout(retry); retry=null; }
  function disconnect(){ cancelRetry(); ready=false; const old=socket; socket=null; if(old){try{old.close()}catch(_){}} }
  function reconnectLater(){ cancelRetry(); if (cfg.enabled) retry=setTimeout(connect, 3500); }
  function connect(){
    if (!cfg.enabled) { label('disabled'); return; }
    if (!/^wss:\/\/[a-z\d.-]+(?::\d+)?\/ws$/i.test(cfg.url)) { label('invalid WSS URL');return; }
    if (!cfg.token || cfg.token.length<32) { label('missing token');return; }
    disconnect();
    try{
      const ws=new WebSocket(cfg.url);
      socket=ws; ws.binaryType='arraybuffer'; label('connecting');
      ws.onopen=()=>{ if(socket===ws)ws.send(JSON.stringify({type:'auth',token:cfg.token})); };
      ws.onmessage=e=>{try{const m=JSON.parse(e.data);if(socket===ws&&m.type==='ready'){ready=true;label('connected • LIVE');}}catch(_){}};
      ws.onerror=()=>{if(socket===ws)label('connection error');};
      ws.onclose=()=>{if(socket!==ws)return;ready=false;socket=null;label('offline, retrying');reconnectLater();};
    }catch(_){label('cannot connect');reconnectLater();}
  }
  function send(type, extras={}) {
    if (ready && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({type,...extras}));
  }
  function configure(){
    const url=prompt('Pi secure WebSocket URL (wss://your-pi-name/ws)',cfg.url);
    if(url===null)return;
    const token=prompt('Pi bridge secret from the Pi .env file',cfg.token);
    if(token===null)return;
    const enabled=confirm('Enable the live camera preview to the Pi? OK = enable, Cancel = disable.');
    cfg={url:url.trim(),token:token.trim(),enabled};save();disconnect();connect();
  }
  btn.addEventListener('click',configure);
  async function sendFrame(video){
    if(encoding || !ready || socket?.readyState!==WebSocket.OPEN || socket.bufferedAmount>85000)return;
    encoding=true;
    try{
      // The app exports its region() crop so this matches its actual Claude camera view.
      const crop=window.owlrcPiCropRegion?.();
      if(crop && crop.sw>0 && crop.sh>0)
        ctx.drawImage(video,crop.sx,crop.sy,crop.sw,crop.sh,0,0,canvas.width,canvas.height);
      else ctx.drawImage(video,0,0,video.videoWidth,video.videoHeight,0,0,canvas.width,canvas.height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.50));
      if(!blob || blob.size>100000 || !ready || socket?.readyState!==WebSocket.OPEN || socket.bufferedAmount>85000)return;
      const bytes=await blob.arrayBuffer();
      if(ready && socket?.readyState===WebSocket.OPEN && socket.bufferedAmount<85000)socket.send(bytes);
    }catch(e){console.warn('Pi preview frame',e);}finally{encoding=false;}
  }
  function loop(){
    const video=document.getElementById('video');
    const now=performance.now();
    if(!document.hidden && ready && video?.readyState>=2 && video.videoWidth>0 && now-lastFrame>=FRAME_INTERVAL){
      lastFrame=now;void sendFrame(video);
    }
    setTimeout(loop,75);
  }
  function letterFrom(answer){
    // Strict: no guessing a multiple-choice answer from arbitrary prose.
    const s=String(answer||'').trim();
    const m=s.match(/^(?:answer\s*[:\-]\s*)?([A-E])(?:\s*[.):-]\s*|\s+)(?=\S)/i)
           ||s.match(/^([A-E])$/i);
    return m ? m[1].toUpperCase() : '';
  }
  window.owlrcPiBridge={
    clear(){send('clear');},
    result(result){
      const letter=result?.confidence==='low'?'':letterFrom(result?.answer);
      send('answer',{letter});
    },
    stop(){send('clear');},
    connectionStatus(){return ready;}
  };
  window.addEventListener('pagehide',()=>{send('clear');disconnect()});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)send('clear');else if(cfg.enabled && !socket)connect();});
  connect();loop();
})();