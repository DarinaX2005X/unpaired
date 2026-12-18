import {useEffect, useId, useRef} from 'react'

// Each stroke follows a section through a twisting, pleated ribbon. Light and
// shade are baked once at device resolution and redrawn only after a resize.
export function Field({tone='sky'}:{tone?:'sky'|'sun'}){
  const ref=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const el=ref.current!, g=el.getContext('2d')
    if(!g) return
    function render(c:CanvasRenderingContext2D){
      const w=el.clientWidth,h=el.clientHeight,k=Math.min(devicePixelRatio||1,2)
      if(!w||!h) return
      el.width=w*k;el.height=h*k;c.setTransform(k,0,0,k,0,0)
      const mobile=w<700
      function silk(top:boolean,gold:boolean){
        c.save()
        if(top){c.translate(w,h);c.rotate(Math.PI)}
        const depth=mobile?Math.min(175,h*.21):Math.min(350,h*.38)
        c.translate(0,h);c.scale(w/1350,depth/300)
        const steps=mobile?82:175
        const indigo=top?'63,97,220':'48,85,208'
        const color=(col:string,a:number)=>'rgba('+col+','+a+')'
        for(let j=0;j<steps;j++){
          const t=j/steps
          const phase=t*5.9+(top?1.5:0)
          const shine=Math.sin(phase*1.2)*.5+.5
          const grad=c.createLinearGradient(0,0,1350,0)
          grad.addColorStop(0,color(indigo,top?.32:.62))
          grad.addColorStop(.18,color('99,150,251',.33))
          grad.addColorStop(.38,color('146,175,250',.07))
          grad.addColorStop(.57,color('96,132,225',.1))
          grad.addColorStop(.78,color(gold?'239,170,48':'122,145,249',.34))
          grad.addColorStop(1,color(gold?'225,146,13':indigo,.48))
          const curve=new Path2D()
          for(let p=-10;p<1372;p+=4){
            const u=p/1350
            const envelope=1-Math.pow(Math.sin(Math.PI*u),2)
            const edge=top?122+95*Math.cos(6*u+.54):136+73*Math.cos(6*u)
            const y=(top?108:36)-edge*envelope+(t-.5)*(145+83*Math.cos(u*11+1))
              +(52*Math.sin(8*u+phase*.68)+26*Math.sin(16*u-phase*.5))*envelope
              +24*Math.sin(u*18+phase)+19*Math.sin(u*6-phase)
            curve.lineTo(p,y)
          }
          c.globalAlpha=top?.28:.89
          c.strokeStyle=grad;c.lineWidth=1.55;c.stroke(curve)
          c.translate(0,-.94);c.strokeStyle='rgba(255,255,255,'+(.43+shine*.53)+')';c.lineWidth=.88;c.stroke(curve);c.translate(0,.94)
        }
        c.restore()
      }
      c.clearRect(0,0,w,h)
      silk(true,false);silk(false,true)
      const n=document.createElement('canvas');n.width=n.height=160
      const ctx=n.getContext('2d')!,pix=ctx.createImageData(160,160)
      let seed=34
      for(let i=0;i<pix.data.length;i+=4){
        seed=(1664525*seed+1013904223)>>>0
        pix.data[i+3]=seed>>>28
        if(seed&1)pix.data[i]=pix.data[i+1]=pix.data[i+2]=255
      }
      ctx.putImageData(pix,0,0);c.globalAlpha=.35;c.fillStyle=c.createPattern(n,'repeat')!;c.fillRect(0,0,w,h)
    }
    let timer=0, width=el.clientWidth
    const size=()=>{
      // Mobile browsers resize the viewport while the toolbar slides away. Redraw only for a new width.
      if(el.clientWidth===width) return
      width=el.clientWidth
      clearTimeout(timer);timer=window.setTimeout(()=>render(g),110)
    }
    render(g);window.addEventListener('resize',size)
    const still=matchMedia('(prefers-reduced-motion:reduce)')
    const move=(e:PointerEvent)=>{
      if(e.pointerType==='mouse'&&!still.matches)
        el.style.transform='translate3d('+((e.clientX/window.innerWidth-.5)*14)+'px,'+((e.clientY/window.innerHeight-.5)*18)+'px,0)'
    }
    window.addEventListener('pointermove',move,{passive:true})
    return ()=>{window.removeEventListener('resize',size);window.removeEventListener('pointermove',move);clearTimeout(timer)}
  },[])
  return <div className={'ui-world ui-world-'+tone} aria-hidden="true"><canvas ref={ref}/></div>
}

// Turned enamel, with a separately lit groove on each facet of the rim.
export function Crest({gold=false}:{gold?:boolean}){
  const id=useId().replaceAll(':','')
  const url=(s:string)=>'url(#'+id+s+')'
  return <svg className="crest" aria-hidden="true" viewBox="-110 -110 220 220">
    <defs>
      <linearGradient id={id+'rim'} x2=".35" y2="1"><stop stopColor="#fff"/><stop offset=".24" stopColor={gold?'#fff295':'#c6deff'}/><stop offset=".76" stopColor={gold?'#ffcb2f':'#84a6ff'}/><stop offset="1" stopColor={gold?'#ae5c07':'#3756ab'}/></linearGradient>
      <radialGradient id={id+'core'} cx=".67" cy=".87" r=".88"><stop stopColor={gold?'#244380':'#6389ff'}/><stop offset=".67" stopColor={gold?'#102048':'#173db2'}/><stop offset="1" stopColor="#091739"/></radialGradient>
    </defs>
    <circle r="103" fill={url('rim')}/>
    {Array.from({length:128},(_,i)=><path key={i} d="M0-102l5 22" stroke={i%2?'#ffffff':'#24135e'} strokeWidth="1.7" opacity={i%2?.6:.22} transform={'rotate('+i*360/128+')'}/>)}
    <circle r="85" fill={url('core')} stroke={url('rim')} strokeWidth="4"/>
    {Array.from({length:44},(_,i)=><ellipse key={i} rx="73" ry="42" transform={'rotate('+i*180/44+')'} fill="none" stroke={gold?'#ffe38e':'#d8eeff'} strokeWidth=".55" opacity=".5"/>)}
    {gold?<path fill={url('rim')} d="M-8-46H8V-35H34V-22L-10 19H34V35H8V46H-8V35H-34V22L10-19H-34V-35H-8Z"/>:
      <g fill={url('rim')}><path d="M-48 0a48 39 0 1 1 28 35l-26 11 8-22A46 40 0 0 1-48 0"/>{[-21,0,21].map(x=><circle key={x} cx={x} r="6.5" fill="#163992"/>)}</g>}
  </svg>
}

// The double quotation mark from the follow-up kit, engraved in blue foil.
export function Quotation(){
  const tag=useId().replaceAll(':','')
  return <svg className="ui-quote" aria-hidden="true" viewBox="0 0 194 136">
    <defs>
      <linearGradient id={tag+'foil'} x1=".1" x2=".7" y1=".15" y2="1">
        <stop stopColor="#6588ff"/><stop offset=".42" stopColor="#1b48d0"/>
        <stop offset=".86" stopColor="#132d87"/><stop offset="1" stopColor="#0a1d66"/>
      </linearGradient>
      <path id={tag+'stroke'} d="M77 5C27 15 4 56 4 87a40 40 0 1 0 47-39c4-12 17-24 34-30Z"/>
      <clipPath id={tag+'clip'}><use href={'#'+tag+'stroke'}/></clipPath>
      <g id={tag+'q'}>
        <use href={'#'+tag+'stroke'} y="3" fill="#101f5a"/>
        <use href={'#'+tag+'stroke'} fill={'url(#'+tag+'foil)'} stroke="#cfdeff"/>
        <g clipPath={'url(#'+tag+'clip)'} strokeWidth=".95" stroke="#e0ebff" fill="none">
          {Array.from({length:54},(_,i)=><path key={i} opacity={.22+.33*Math.sin(i/11)**2}
            d={'M93 '+(-25+i*1.2)+' C -50 '+(13+i*1.4)+' '+(99-2*i)+' 150 95 '+(60+1.9*i)}/>)}
        </g>
      </g>
    </defs>
    <use href={'#'+tag+'q'}/><use href={'#'+tag+'q'} x="96"/>
  </svg>
}
