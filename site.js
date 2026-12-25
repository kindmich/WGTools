(()=>{
const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)]
const menu=$('#menu'),nav=$('#nav'),lang=$('#language')
function toggle(on){nav.classList.toggle('open',on);menu.setAttribute('aria-expanded',on)}
menu.onclick=()=>toggle(!nav.classList.contains('open'))
document.addEventListener('click',e=>{if(!lang.contains(e.target))lang.open=false;if(!menu.contains(e.target))toggle(false)})
const shots=all('.viewer img'),tabs=all('[data-slide]'),modal=$('dialog'),big=$('dialog img')
let current=0
function show(i){
 current=(i+shots.length)%shots.length
 tabs.forEach((b,j)=>{b.setAttribute('aria-pressed',j===current);shots[j].hidden=j!==current})
 if(modal.open)update()
}
function update(){modal.classList.remove('full');big.src=shots[current].src;big.alt=shots[current].alt}
tabs.forEach((b,i)=>b.onclick=()=>show(i))
$('.viewer').onclick=()=>{update();modal.showModal()}
modal.onclick=e=>{if(e.target===big){modal.classList.toggle('full');return}modal.close()}
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'){toggle(false);lang.open=false}
 if((modal.open||e.target.closest('.gallery'))&&['ArrowLeft','ArrowRight'].includes(e.key)){
 show(current+(e.key==='ArrowLeft'?-1:1));if(!modal.open)tabs[current].focus()
 }
})
const cmd=$('pre code'),base=cmd.textContent,copy=$('.copy'),label=$('.copy span'),original=label.textContent
let timer
all('[data-mode]').forEach(b=>b.onclick=()=>{
 all('[data-mode]').forEach(c=>c.setAttribute('aria-pressed',c===b))
 cmd.textContent=b.dataset.mode==='sudo'?base.replace('| bash','| sudo bash'):base
 label.textContent=original
})
copy.onclick=async()=>{
 let ok=false
 try{await navigator.clipboard.writeText(cmd.textContent);ok=true}catch{
 const selection=window.getSelection(),range=document.createRange()
 range.selectNodeContents(cmd);selection.removeAllRanges();selection.addRange(range)
 try{ok=document.execCommand('copy')}catch{}
 if(ok)selection.removeAllRanges()
 }
 label.textContent=ok?copy.dataset.done:copy.dataset.fail
 clearTimeout(timer);timer=setTimeout(()=>label.textContent=original,2500)
}
const canvas=$('canvas'),ctx=canvas.getContext('2d')
function draw(){
 const w=canvas.clientWidth,H=$('.gallery').offsetTop,h=H+230,r=Math.min(devicePixelRatio,2),small=w<700
 canvas.style.height=h+'px';canvas.width=w*r;canvas.height=h*r;ctx.scale(r,r)
 const glow=ctx.createRadialGradient(w/2,H+100,0,w/2,H+100,w*.62)
 glow.addColorStop(0,'#a1162260');glow.addColorStop(.8,'#9b121925');glow.addColorStop(1,'#650a1300')
 ctx.fillStyle=glow;ctx.fillRect(0,0,w,h)
 for(let side=0;side<2;side++){
 ctx.save();if(side){ctx.translate(w,0);ctx.scale(-1,1)}
 const area=w*(small?.39:.49),phase=side?0.34:-0.22
 function y(t,v){
   const f=t*5.8+phase
   return H*(small?.83:.63)+t*H*.46+Math.sin(f+v*1.35-1.42)*H*(small?.115:.23)+v*(small?88:148)*(.68+.5*Math.cos(t*7+phase)) + Math.sin(v*2.7+t*6+phase)*26
 }
 ctx.globalCompositeOperation='lighter'
 for(let k=0;k<62;k++){
  const v=k/61
  const g=ctx.createLinearGradient(0,0,area,0)
  g.addColorStop(0,'rgba(249,36,49,'+((small?.38:.86)*(.24+.76*(1-v)))+')')
  g.addColorStop(.56,'rgba(223,30,45,'+(.34*(1-v)+.04)+')');g.addColorStop(1,'rgba(136,8,21,0)')
  ctx.strokeStyle=g;ctx.lineWidth=k%8===0?.85:.52;ctx.beginPath()
  for(let x=0;x<=area;x+=2)ctx.lineTo(x,y(x/area,v))
  ctx.stroke()
  if(k%2===0)for(let x=0;x<area*.85;x+=6){
   let t=x/area
   ctx.fillStyle='rgba(254,63,70,'+(1-t)*.48+')';ctx.beginPath();ctx.arc(x,y(t,v),.74,0,7);ctx.fill()
  }
 }
 for(let n=0;n<125;n++){
  let t=(n*.618)%1,x=t*area,Y=y(t,(n*.31)%1)-Math.pow((n*.779)%1,2)*205
  ctx.fillStyle='rgba(255,73,71,'+(.72*(1-t))+')';ctx.beginPath();ctx.arc(x,Y,n%15===0?1.7:.85,0,7);ctx.fill()
 }
 ctx.restore()
 }
}
draw();document.fonts.ready.then(draw);new ResizeObserver(draw).observe($('.pitch'))
})()

// Let README links open the relevant steps even on a direct visit.
;(()=>{
  function openSection(){
    const section=document.getElementById(location.hash.slice(1))
    if(section?.matches('details#first-client,details#telegram,details#en-first-client,details#en-telegram')){
      section.open=true
      section.scrollIntoView({block:'start',behavior:'instant'})
    }
  }
  window.addEventListener('hashchange',openSection)
  openSection()
})()
