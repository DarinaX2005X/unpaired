// Vector plates for the landing page, drawn from the Design-Study source.
// All light falls from upper left. Every SVG id is prefixed so plates can share a document.
const seq=(n:number,fn:(i:number)=>string)=>Array.from({length:n},(_,i)=>fn(i)).join('')

const bubble='M150 75C213 75 259 112 259 166C259 221 208 257 148 257Q132 257 117 254L79 274Q68 279 71 265L78 236C55 221 41 195 41 166C41 112 87 75 150 75Z'
const coin='M254 173A104 104 0 1 1 46 173A104 104 0 1 1 254 173Z'
const zed='M139 107H161V124H200V143L137 201H201V222H161V239H139V222H100V203L163 145H99V124H139Z'
function engraving(id:string,gold=false){
 const cut=gold?coin:bubble
 const ink=gold?'#764410':'#162f7c', frost=gold?'#fffce3':'#f4f7ff'
 const foil=gold?'#ffdf49':'#bdd0ff'
 const glyph=gold?`<path d="${zed}"/>`:seq(3,i=>`<circle cx="${103+47*i}" cy="165" r="14.5"/>`)
 const net=seq(2,f=>seq(23,n=>{
   const y=92+n*7.1
   const bend=f?87:-87
   return `<path d="M-10 ${y}C60 ${y+bend} 90 ${y-bend} 146 ${y}S247 ${y+bend} 310 ${y}"/>`
 }))
 // Two intersecting fields of indexed lathe curves around a recessed aperture.
 const waves=seq(31,j=>{
   const n=14,c=116+j*1.93,h=6+j*.48,phase=j*.096
   return `<path d="${seq(197,i=>{
      const a=i/196*Math.PI*2,r=c+h*Math.cos(n*a+phase)
      return (i?'L':'M')+(150+Math.cos(a)*r).toFixed(1)+' '+(173+Math.sin(a)*r*.917).toFixed(1)
   })}Z"/>`
 })
 return `<svg class="engraving" viewBox="0 0 300 334" aria-hidden="true" preserveAspectRatio="xMidYMid meet">
  <defs>
   <linearGradient id="${id}h" x2=".4" y2="1">
    <stop stop-color="#091436"/><stop offset=".58" stop-color="#253768"/><stop offset="1" stop-color="#101c44"/>
   </linearGradient>
   <linearGradient id="${id}l" x2=".2" y2="1">
     <stop stop-color="${frost}"/><stop offset=".45" stop-color="${foil}"/><stop offset="1" stop-color="${gold?'#ffa91a':'#85a4ec'}"/>
   </linearGradient>
   <clipPath id="${id}c"><path d="${cut}"/></clipPath>
   <filter id="${id}f" x="-.3" y="-.3" width="1.6" height="1.6"><feGaussianBlur stdDeviation="3.4"/></filter>
   <g id="${id}r">${waves}</g>
   <g id="${id}g">${glyph}</g>
  </defs>
  <g fill="none" stroke-width="1">
    <use href="#${id}r" stroke="${ink}" opacity=".52"/>
    <use href="#${id}r" transform="rotate(2.6 150 173)" stroke="${frost}" opacity=".7"/>
    <path d="${cut}" stroke="${frost}" transform="translate(0 2.6)" stroke-width="7"/>
    <path d="${cut}" stroke="${ink}" stroke-width="5"/>
  </g>
  <g clip-path="url(#${id}c)">
    <path d="${cut}" fill="url(#${id}h)"/>
    <g class="intaglio">
      <g fill="none" stroke="${foil}" opacity=".28" stroke-width=".75">${net}</g>
      <path d="${cut}" fill="none" transform="translate(150 171) scale(.885) translate(-150 -171)" stroke="${foil}" stroke-width="2" opacity=".74"/>
      ${gold?`<g stroke="${foil}" stroke-width="1.6" opacity=".9">${seq(96,i=>`<path transform="rotate(${i*3.75} 150 173)" d="M150 77v${i%4?5:8}"/>`)}</g>`:''}
      <use href="#${id}g" y="5" fill="#0a1032" opacity=".72"/>
      <use href="#${id}g" y="2.6" fill="${gold?'#b17113':'#6076b2'}"/>
      <use href="#${id}g" y="-1.35" fill="${frost}"/>
      <use href="#${id}g" fill="url(#${id}l)"/>
    </g>
    <path d="${cut}" transform="translate(1 5)" filter="url(#${id}f)" fill="none" stroke="#060d22" stroke-width="12" opacity=".92"/>
  </g>
 </svg>`
}

// Original vector plates. All light falls from upper left.
function fillRamp(id:string,colors:string[],angle='x1="0" y1="0" x2=".65" y2="1"'){
 return `<linearGradient id="${id}" ${angle}>${colors.map((c,i)=>`<stop offset="${(i/(colors.length-1)).toFixed(4)}" stop-color="${c}"/>`).join('')}</linearGradient>`
}
function orbitRamp(id:string,stops:[string,string][],coords='cx="50%" cy="50%" r="50%"'){
 return `<radialGradient id="${id}" ${coords}>${stops.map(([o,c])=>`<stop offset="${o}" stop-color="${c}"/>`).join('')}</radialGradient>`
}
function cutShadow(id:string,dy:number,blur:number,color='#152149',opacity=.25,x=dy*.3){
 return `<filter id="${id}" x="-.6" y="-.55" width="2.2" height="2.2" color-interpolation-filters="sRGB"><feDropShadow dx="${x}" dy="${dy}" stdDeviation="${blur}" flood-color="${color}" flood-opacity="${opacity}"/></filter>`
}
function grain(id:string,intensity=.13){
 return `<filter id="${id}" x="-.1" y="-.1" width="1.2" height="1.2" color-interpolation-filters="sRGB">
   <feTurbulence type="fractalNoise" baseFrequency=".78" numOctaves="3" seed="15"/>
   <feColorMatrix values="0 0 0 0 .13 0 0 0 0 .09 0 0 0 0 .04 1.25 0 0 0 -.39"/>
   <feComposite operator="in" in2="SourceAlpha"/>
   <feComponentTransfer><feFuncA type="linear" slope="${intensity}"/></feComponentTransfer>
   <feBlend mode="multiply" in2="SourceGraphic"/>
  </filter>`
}
function dish(kind:'milk'|'black'){
 const latte=kind==='milk'
 const rim=latte?'#244682':'#ae5f0a'
 const bowl=latte?'#b1caff':'#ffdf60'
 const ring=latte?'#f8f8fc':'#fff4b3'
 const colors=latte?['#f0f4ff','#b7d3ff','#749bef','#4168be']:['#fff6bd','#ffeb7c','#f9c02f','#bf5f0f']
 const lip=latte?['#3e67b6','#9fb9ff','#e6f1ff']:['#b46713','#ffdb59','#ffed8f']
 const crema:[string,string][]=latte?[['0%','#a65a28'],['76%','#bd6831'],['91%','#cc7f39'],['97%','#eeae6c'],['100%','#663810']]:[['0%','#291518'],['73%','#321414'],['90%','#4c1d0d'],['95%','#b95b19'],['100%','#f0a740']]
 return `<defs>
 ${fillRamp(kind+'outer',colors)}${fillRamp(kind+'inner',lip)}
 ${orbitRamp(kind+'coffee',crema)}
 ${fillRamp(kind+'shade',['#1d0d1288','#1d0d120a','#fff0d712'])}
 ${fillRamp(kind+'milk',['#fffaec','#fff1c3','#f7d9a4'])}
 <clipPath id="${kind}circle"><circle r="91"/></clipPath>
 </defs>
 <g>
  <circle cy="5.5" r="166" fill="${rim}"/>
  <circle cy="1" r="166" fill="url(#${kind}outer)" stroke="${ring}" stroke-width="2"/>
  <circle r="160" fill="url(#${kind}inner)" stroke="${rim}" stroke-width="1.2"/>
  <circle r="155" fill="${bowl}"/>
  <g fill="none" stroke="${rim}" stroke-width="1.1" opacity=".77">
   <circle r="151"/><circle r="146"/><circle r="121"/>
   ${seq(96,i=>`<path d="M0 -144Q-7 -136 -3 -126" transform="rotate(${i*3.75})"/>`)}
  </g>
  <circle r="117" stroke="${ring}" stroke-width="2" fill="url(#${kind}inner)" />
  <circle cy="8" r="102" fill="${rim}" opacity=".23"/>
  <g filter="url(#cupcontact)">
    <path d="M94 -31Q168 -40 171 -3Q175 37 95 30L99 14Q145 23 147 0Q148 -20 98 -13Z" fill="${rim}" transform="translate(1 5)"/>
    <path d="M94 -31Q168 -40 171 -3Q175 37 95 30L99 14Q145 23 147 0Q148 -20 98 -13Z" fill="url(#${kind}outer)" stroke="${ring}" stroke-width="2.8"/>
    <path d="M107 -23Q152 -25 161 -10" fill="none" stroke="#ffffeb" stroke-linecap="round" stroke-width="3.7"/>
    <circle cy="4" r="107" fill="${rim}"/>
    <circle r="107" fill="url(#${kind}outer)"/>
    <circle r="103" fill="#fffcf2"/>
    <circle r="98" fill="url(#cafe-cream)"/>
    <circle r="91" fill="url(#${kind}coffee)"/>
    <g clip-path="url(#${kind}circle)">
      ${seq(58,i=>{
       const a=i*2.4+Math.cos(i*.4)*.75
       const r=88-9*Math.pow(Math.cos(i*3.67),10)-i%4
       return `<circle cx="${Math.cos(a)*r}" cy="${Math.sin(a)*r}" r="${(i%5)*.43+.55}" stroke="#ffdc9e" fill="#813716" stroke-width=".65" opacity=".78"/>`
      })}
      <circle r="91" fill="url(#${kind}shade)"/>
      ${latte?`<g transform="rotate(-31)" fill="url(#${kind}milk)">
        <path d="M0 -41 C-19 -67 -56 -29 0 -13 C56 -29 19 -67 0 -41Z"/>
        ${seq(2,k=>`<g transform="scale(${k?-1:1} 1)">
          ${seq(5,j=>{
            let radius=32+8*j
            let x=j*2-3,y=j*11
            return `<path d="M${x+5} ${y-11}Q${radius-6} ${y-17} ${radius} ${-36+j*4}C${radius+6} ${-17+j*2} ${radius-8} ${y-4} ${x+5} ${y-2}Q${x} ${y-3} ${x+5} ${y-11}"/>`
          })}
          <path d="M2 45 Q48 46 67 13 Q59 54 5 61Z"/>
        </g>`)}
        <path d="M0 -50Q-8 39 -1 74Q8 41 0 -50"/>
       </g>`:`<path d="M-70 -9A70 70 0 0 1 9 -72" fill="none" stroke="#ffe4b1" stroke-width="5.5" opacity=".76" stroke-linecap="round"/>
        <path d="M-60 -14A63 63 0 0 1 -25 -57" fill="none" stroke="#ffe4b1" stroke-width="2.4" opacity=".8" stroke-linecap="round"/>`}
    </g>
    <circle r="96" stroke="white" fill="none" stroke-width="1.5" opacity=".68"/>
  </g>
 </g>`
}
function coffeePlate(){
 return `<svg class="scene cafe" viewBox="0 0 700 565" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
 <defs>
  ${grain('cafe-paper',.23)}
  ${cutShadow('cups',14,14,'#122453',.31)}
  ${cutShadow('cupcontact',9,6,'#141723',.38)}
  ${cutShadow('linen',8,8,'#1f3375',.18)}
  ${fillRamp('cafe-cream',['#a99588','#e1d6cd','#fffcf4'])}
  ${fillRamp('cafe-metal',['#737687','#fffef5','#b4b6ba','#f2f7ff','#7b859d','#eceff4','#fffefa'],'x1="0" x2="1" y1=".4" y2=".61"')}
  <pattern id="gingham" width="48" height="48" patternUnits="userSpaceOnUse">
    <rect width="48" height="48" fill="#fffdf8"/>
    <path d="M12 0V48M0 12H48" stroke-width="24" stroke="#749cfc" fill="none" opacity=".67"/>
    <rect width="24" height="24" fill="#5c83dc"/>
    ${seq(12,i=>`<path d="M${i*4} 0V48M0 ${i*4}H48" stroke="#f9fbff" stroke-width="1" opacity=".27"/>`)}
  </pattern>
 </defs>
 <g filter="url(#cafe-paper)">
  <g transform="rotate(-13 334 280)" filter="url(#linen)">
   <rect x="98" y="89" width="472" height="397" rx="13" fill="#738ed1"/>
   <rect x="98" y="85" width="472" height="397" rx="13" fill="url(#gingham)"/>
   <rect x="105" y="92" width="458" height="383" rx="9" stroke="#162c69" fill="none" stroke-dasharray="4 4" stroke-width="1.4" opacity=".74"/>
  </g>
  <g filter="url(#cups)"><g transform="translate(458 178) scale(.83) rotate(-21)">${dish('black')}</g></g>
  <g filter="url(#cups)"><g transform="translate(226 337) rotate(163)">${dish('milk')}</g></g>
  <g transform="translate(565 355) rotate(63)" filter="url(#linen)">
   <path d="M-10 20Q-44 -19 -25 -49Q0 -83 25 -49Q44 -19 10 20Q6 24 7 55L13 185Q14 210 0 210Q-14 210 -13 185L-7 55Q-6 24 -10 20Z" fill="url(#cafe-metal)" stroke="#75829f" stroke-width="1.2"/>
   <ellipse cy="-25" rx="24" ry="35" fill="url(#cafe-metal)" transform="rotate(174 0 -25)"/>
   <path d="M-19 -12Q-33 -38 -5 -55M-7 165V195" stroke="#fffdf9" fill="none" stroke-width="2" stroke-linecap="round"/>
  </g>
 </g></svg>`
}

function borderLoops(x:number,y:number,count:number,size:number,shade='#26417c',stroke=1){
 return `<g fill="none" stroke="${shade}" stroke-width="${stroke}" transform="translate(${x} ${y})">
 ${seq(count,i=>`<ellipse rx="${size*.29}" ry="${size*.65}" cy="${-size*.36}" transform="rotate(${i*360/count})"/>`)}
 </g>`
}
function writingPlate(){
 return `<svg class="scene writing" viewBox="0 0 594 492" aria-hidden="true">
 <defs>
   ${cutShadow('letters',11,11,'#163267',.26)}
   ${cutShadow('nib',6,5,'#1c336f',.34,6)}
   ${grain('penpress',.21)}
   ${fillRamp('silver',['#55668d','#e4eeff','#fffeff','#93a7bd','#f9fdff','#adbfdb','#324368'],'x1="0" x2="1" y1="0" y2="0"')}
   ${fillRamp('barrel',['#0d1c3c','#4f6eb7','#294880','#122756','#0f2047','#162953','#061329'],'x1="0" x2="1" y1="0" y2="0"')}
   ${fillRamp('inkstamp',['#506db9','#364d91','#1c336e','#1c346d'])}
   ${fillRamp('writing-sheet',['#fffef8','#fffff3','#fcf5e5'])}
   <pattern id="stationery" width="82" height="24" patternUnits="userSpaceOnUse">
    ${seq(8,i=>`<path d="M-41 ${i*3-8}q20.5 -14 41 0t41 0t41 0t41 0M-41 ${i*3+16}q20.5 -14 41 0t41 0t41 0t41 0M-41 ${i*3-32}q20.5 -14 41 0t41 0t41 0t41 0" fill="none" stroke="#7d8ab0" stroke-width=".72"/>`)}
   </pattern>
   <path id="question-mark" d="M-86 -42C-89 -107 -41 -154 21 -143C73 -135 93 -99 88 -59C82 -17 52 -9 31 13C20 25 19 40 19 56H-28C-32 16 -23 -6 12 -34C44 -58 44 -100 7 -101Q-35 -102 -34 -42Z M24 104A28 28 0 1 1 -32 104A28 28 0 1 1 24 104" />
 </defs>
 <g filter="url(#penpress)">
   <g filter="url(#letters)">
    <g transform="rotate(8 252 258)">
      <rect x="87" y="66" width="324" height="378" rx="20" fill="#778dc3"/>
      <rect x="87" y="61" width="324" height="378" rx="20" fill="#dce8ff"/>
      <rect x="90" y="60" width="318" height="368" rx="17" fill="none" stroke="white" opacity=".86" stroke-width="4"/>
    </g>
    <g filter="url(#letters)" transform="rotate(-9 248 241)">
      <rect x="86" y="49" width="324" height="392" rx="19" fill="#a29d98"/>
      <rect x="86" y="45" width="324" height="392" rx="19" fill="url(#writing-sheet)" stroke="#fff" stroke-width="2"/>
      <rect x="86" y="45" width="324" height="392" rx="19" fill="url(#stationery)" opacity=".35"/>
      <g opacity=".47">${borderLoops(247,240,78,154,'#718dce',.87)}</g>
      <circle cx="247" cy="240" r="137" fill="#fffbeb" fill-opacity=".68" stroke="#d0ddf9" stroke-width="2"/>
      <g transform="translate(247 238) scale(.85)">
       <use href="#question-mark" y="5" fill="#94a7d8"/>
       <use href="#question-mark" fill="url(#inkstamp)"/>
      </g>
    </g>
   </g>
   <g filter="url(#nib)">
    <g transform="translate(429 214) rotate(29)">
     <path d="M-29 -160Q-29 -179 0 -179Q29 -179 29 -160L26 74Q25 98 16 125H-16Q-25 98 -26 74Z" fill="url(#barrel)"/>
     <rect x="-29" y="-159" width="58" height="9" rx="2" fill="url(#silver)"/>
     <g fill="none" stroke="#a8c9ff" opacity=".4" stroke-width=".9">
       ${seq(55,i=>`<path d="M-26 ${-139+3.43*i}q13 -12 27 0t26 0"/>`)}
     </g>
     <path d="M-20 -156Q-16 -159 -10 -156L-13 -65Q-14 -55 -21 -60Z" fill="url(#silver)"/>
     <rect x="-27" y="57" width="54" height="13" rx="2" fill="url(#silver)"/>
     <rect x="-24" y="77" width="48" height="4" rx="1.8" fill="url(#silver)"/>
     <rect x="-23" y="117" width="46" height="11" rx="4" fill="url(#silver)"/>
     <path d="M-17 127H17L25 155Q8 176 0 207Q-8 176 -25 155Z" fill="url(#silver)" stroke="#526592"/>
     <path d="M-13 134L-17 154L0 185L17 154L13 134Z" fill="none" stroke="#415576" stroke-width="1.8"/>
     <path d="M0 205V155" stroke="#182b50" stroke-width="1.8"/>
     <circle cy="154" r="4.5" fill="#142345"/>
    </g>
   </g>
 </g></svg>`
}
function mailPlate(){
 return `<svg class="scene mail" viewBox="0 0 570 334" aria-hidden="true">
 <defs>
  ${grain('postprint',.22)}
  ${cutShadow('item',9,10,'#162c57',.29)}
  ${cutShadow('folded',-2,2,'#1a3378',.17,0)}
  ${fillRamp('mailbody',['#a3bfff','#6e91db'])}
  ${fillRamp('mailface',['#f5f7ff','#b9cfff'])}
  ${fillRamp('gift',['#fff0a0','#ffd03e'])}
  ${fillRamp('foldlight',['#fffef2','#f5ede2'])}
 </defs>
 <g filter="url(#postprint)">
  <g filter="url(#item)">
   <g transform="translate(216 74) rotate(13 145 96)">
    <rect width="299" height="192" y="3" rx="17" fill="#c19946"/>
    <rect width="299" height="192" rx="17" fill="url(#gift)"/>
    <path d="M24 61L270 61L270 186L24 186Z" fill="#f8c749"/>
    <g opacity=".5">${borderLoops(219,96,56,69,'#bb710c',1)}</g>
    <circle cx="219" cy="96" r="49" fill="#172952"/>
    <path d="${zed}" fill="#ffdd50" transform="translate(139.5 4.3) scale(.53)"/>
    <g fill="#fff7cc">${seq(16,i=>`<circle cx="65" cy="${8+i*11.5}" r="2.6"/>`)}</g>
   </g>
  </g>
  <g filter="url(#item)">
   <g transform="translate(55 91) rotate(-9 154 94)">
    <path d="M0 21Q0 3 19 0L138 -51Q158 -60 178 -51L305 0Q322 3 322 21V178Q322 195 305 195H17Q0 195 0 178Z" fill="url(#mailbody)"/>
    <g transform="translate(24 -32) rotate(3 143 79)">
     <rect y="3" width="275" height="172" rx="12" fill="#5778c2"/>
     <rect width="275" height="172" rx="12" fill="url(#foldlight)" stroke="#fffef9" stroke-width="2"/>
     <g transform="translate(64 -22) scale(.49)">
      <path d="${bubble}" fill="#203868"/>
      ${seq(3,i=>`<circle cx="${103+i*47}" cy="165" r="14.5" fill="#d7e5ff"/>`)}
     </g>
    </g>
    <path d="M0 14L146 104L14 188Q0 187 0 170Z" fill="url(#mailface)"/>
    <path d="M322 14L176 104L308 188Q322 187 322 170Z" fill="url(#mailface)"/>
    <path d="M0 176L134 90Q161 75 188 90L322 176Q322 195 304 195H18Q0 195 0 176Z" fill="url(#mailface)" filter="url(#folded)"/>
   </g>
  </g>
 </g></svg>`
}
function moneyPaperPlate(){
 return `<svg class="scene note" viewBox="0 0 570 334" aria-hidden="true">
 <defs>
  ${grain('noteprint',.21)}
  ${cutShadow('notecontact',11,10,'#61421a',.24)}
  ${fillRamp('notegold',['#fff3b3','#ffdf56','#ffd045'])}
  ${fillRamp('noteface',['#fff1b3','#ffc825'])}
  <clipPath id="billbounds"><rect width="438" height="210" rx="21"/></clipPath>
 </defs>
 <g filter="url(#noteprint)">
 <g filter="url(#notecontact)">
  <g transform="translate(70 63) rotate(9 220 98)">
   <rect width="438" height="220" rx="22" fill="#a5863a"/>
   <rect width="438" height="217" rx="22" fill="url(#noteface)"/>
   <rect x="14" y="12" width="410" height="191" rx="14" fill="none" stroke="#936328" stroke-width="1.5"/>
  </g>
 </g>
 <g filter="url(#notecontact)">
 <g transform="translate(57 54) rotate(-6 220 103)">
  <rect y="4" width="438" height="210" rx="21" fill="#ad813f"/>
  <rect width="438" height="210" rx="21" fill="url(#notegold)" stroke="#fffae5" stroke-width="1.5"/>
  <g clip-path="url(#billbounds)" fill="none">
   ${seq(40,i=>`<path d="M-12 ${6*i-15}q52 -73 120 1T224 ${6*i-15}T330 ${6*i-15}T450 ${6*i-15}" stroke="#915812" opacity=".32"/>
   <path d="M-12 ${6*i-15}q52 73 120 1T224 ${6*i-15}T330 ${6*i-15}T450 ${6*i-15}" stroke="#fff5c2" opacity=".66"/>`)}
   <rect x="11" y="11" width="416" height="188" rx="14" stroke="#ad751f" stroke-width="1.7"/>
   <rect x="15" y="15" width="408" height="180" rx="10" stroke="#ad7815"/>
   ${borderLoops(46,106,42,66,'#8e5c0c',.84)}${borderLoops(392,106,42,66,'#8e5c0c',.84)}
   ${borderLoops(219,106,75,108,'#975d19',.86)}
  </g>
  <circle cx="219" cy="106" r="77" fill="#fff5d0" stroke="#80470d" stroke-width="2"/>
  <circle cx="219" cy="106" r="72" fill="#132652"/>
  <g stroke="#ffdc4c">${seq(92,i=>`<path d="M219 36v${i%4?4:7}" transform="rotate(${i*360/92} 219 106)"/>`)}</g>
  <path d="${zed}" transform="translate(103 -27) scale(.77)" fill="url(#noteface)"/>
 </g>
 </g>
 </g></svg>`
}

function blindMailPlate(){
 return `<svg class="scene lens" viewBox="0 0 605 560" aria-hidden="true">
 <defs>
  ${grain('shieldpaper',.2)}
  ${cutShadow('sealshadow',12,12,'#152554',.34)}
  ${cutShadow('sealemboss',4,3,'#172551',.2)}
  ${fillRamp('metalrim',['#172b5b','#7698e7','#223970','#0e2249','#405f9a'])}
  ${fillRamp('glaze',['#d7ecff55','#c5e7ff00','#ffffff73'])}
  ${fillRamp('sealbody',['#fff7c5','#ffde54','#ffcc3c'])}
  ${fillRamp('foldleft',['#edf4ff','#b2c8ff'])}
  ${fillRamp('foldtop',['#fffef4','#fffbef'])}
  ${fillRamp('foldbase',['#b0caff','#6e94eb'])}
  <clipPath id="envelopeedge"><rect width="431" height="279" rx="23"/></clipPath>
  <clipPath id="lenscut"><circle r="121"/></clipPath>
 </defs>
 <g filter="url(#shieldpaper)">
  <g filter="url(#sealshadow)">
   <g transform="translate(76 128) rotate(-11 215 138)">
    <rect width="431" height="279" rx="24" y="5" fill="#395ca8"/>
    <rect width="431" height="279" rx="24" fill="url(#foldbase)"/>
    <g clip-path="url(#envelopeedge)">
     <g opacity=".68">${borderLoops(20,115,100,198,'#355cb1',1)}${borderLoops(411,115,100,198,'#355cb1',1)}</g>
     <path d="M0 279L199 108Q215 98 231 108L431 279Z" fill="url(#foldleft)" stroke="#eff6ff" stroke-width="2"/>
     <path d="M-18 0H447L232 165Q215 178 198 165Z" fill="url(#foldtop)" filter="url(#sealemboss)"/>
    </g>
   </g>
  </g>
  <g filter="url(#sealshadow)">
   <g transform="translate(277 256) rotate(-43)">
    <rect x="-23" width="46" height="214" y="139" rx="22" fill="url(#metalrim)"/>
    <rect x="-24" y="156" width="48" height="21" rx="5" fill="url(#sealbody)"/>
    <rect x="-21" y="183" width="42" height="152" rx="18" fill="#1e396f"/>
    <path d="M-12 196V317" stroke="#698ad0" stroke-width="4" stroke-linecap="round"/>
    <circle r="147" fill="#17274a" cy="6"/>
    <circle r="148" fill="url(#metalrim)" stroke="#bacaee" stroke-width="2"/>
    <circle r="138" stroke="#a3b9eb" stroke-width="2" fill="#193261"/>
    <circle r="126" stroke="#6a83b5" stroke-width="3" fill="#0c214c"/>
    <g clip-path="url(#lenscut)" transform="rotate(33)">
     <circle r="121" fill="url(#foldtop)"/>
     <path d="M-145 130V-64L-14 24Q0 36 14 24L145 -64V130Z" fill="#d9e6ff"/>
     <g opacity=".72">${borderLoops(0,2,66,127,'#7b99df',.94)}</g>
     <g filter="url(#sealemboss)">
      <path d="M0 -81Q29 -56 73 -55V-9Q73 42 0 87Q-73 42 -73 -9V-55Q-29 -56 0 -81" fill="#142753" stroke="#fafaf0" stroke-width="5"/>
      <path d="${zed}" transform="translate(-88.5 -107) scale(.59)" fill="url(#sealbody)"/>
     </g>
     <circle r="121" fill="url(#glaze)"/>
     <path d="M-103 0A103 103 0 0 1 1 -103" fill="none" stroke="white" stroke-width="8" stroke-linecap="round" opacity=".72"/>
    </g>
   </g>
  </g>
 </g></svg>`
}

// Prefix ids and their references so several plates can live on one page.
function scoped(svg:string){
 return svg.replace(/id="([^"]+)"/g,'id="ld-$1"').replace(/url\(#([^)]+)\)/g,'url(#ld-$1)').replace(/href="#([^"]+)"/g,'href="#ld-$1"')
}
export const plates={
 cafe:scoped(coffeePlate()),
 studio:scoped(writingPlate()),
 participant:scoped(mailPlate()),
 treasury:scoped(moneyPaperPlate()),
 zcash:scoped(blindMailPlate()),
}
export const ticketArt=(gold:boolean)=>scoped(engraving(gold?'gold':'blue',gold))
