// layer: engine
/**
 * 절차적 테스트 장면 — 레거시 v0.3.5 의 `makeChart` / `sceneLandscape` / `sceneStreet` / `sceneStill` 을
 * 값 변경 없이 옮겼다(LEGACY_AUDIT F-68·F-69). 갤러리·검증용이며 촬영물이 아니므로 표기는 PROCEDURAL 이다.
 * 결정론적(고정 시드)이라 같은 크기에서 항상 같은 그림이 나온다 — 패리티·골든 비교의 기준 장면이다.
 */

const pow10 = (x) => Math.pow(10, x);
const lerp = (a, b, t) => a + (b - a) * t;

/** 고정 시드 난수(레거시 mulberry32). */
function mulberry32(a) {
  let s = a >>> 0;
  return function next() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------- 절차적 테스트 씬 */
function makeChart(w,h){
  const cv=document.createElement('canvas'); cv.width=w; cv.height=h;
  const g=cv.getContext('2d');
  g.fillStyle='#1a1a1c'; g.fillRect(0,0,w,h);
  const cc=[[115,82,68],[194,150,130],[98,122,157],[87,108,67],[133,128,177],[103,189,170],
            [214,126,44],[80,91,166],[193,90,99],[94,60,108],[157,188,64],[224,163,46],
            [56,61,150],[70,148,73],[175,54,60],[231,199,31],[187,86,149],[8,133,161],
            [243,243,242],[200,200,200],[160,160,160],[122,122,121],[85,85,85],[52,52,52]];
  const m=Math.round(w*0.03), iw=w-2*m, pw=Math.floor(iw/6)-6, ph=Math.round(h*0.105);
  cc.forEach((c,i)=>{ const r=Math.floor(i/6), col=i%6;
    g.fillStyle='rgb('+c[0]+','+c[1]+','+c[2]+')';
    g.fillRect(m+col*(pw+6), m+r*Math.round(ph*1.12), pw, ph); });
  const wy=m+4*Math.round(ph*1.12)+Math.round(h*0.015), wh=Math.round(h*0.13);
  const seg=Math.floor(iw/21);
  for(let i=0;i<21;i++){
    const lin=Math.min(1, 0.18*pow10((i-10)*0.15));
    const v=Math.round(255*Math.pow(lin,1/2.2));
    g.fillStyle='rgb('+v+','+v+','+v+')'; g.fillRect(m+i*seg, wy, seg-2, wh);
  }
  const gy=wy+wh+Math.round(h*0.015), gh=Math.round(h*0.12);
  const grd=g.createLinearGradient(m,0,m+iw,0);
  for(let i=0;i<=10;i++){ const lin=Math.min(1,pow10(-2.2+i*0.22)); const v=Math.round(255*Math.pow(lin,1/2.2));
    grd.addColorStop(i/10, 'rgb('+v+','+v+','+v+')'); }
  g.fillStyle=grd; g.fillRect(m,gy,iw,gh);
  const ry=gy+gh+Math.round(h*0.015), rh=h-ry-m, hw=Math.floor(iw/12);
  for(let i=0;i<12;i++){ g.fillStyle='hsl('+(i*30)+',78%,52%)'; g.fillRect(m+i*hw, ry, hw-2, rh); }
  return cv;
}

/* 공통: 결정론적 잡티 텍스처 */
function speckle(g, rnd, w, h, n, alpha, size){
  for (let i=0;i<n;i++){
    const x = rnd()*w, y = rnd()*h;
    const s = size*(0.4+rnd());
    g.fillStyle = 'rgba('+(rnd()<0.5?0:255)+','+(rnd()<0.5?0:255)+','+(rnd()<0.5?0:255)+','+(alpha*(0.3+rnd()*0.7)).toFixed(3)+')';
    g.fillRect(x, y, s, s);
  }
}

function sceneLandscape(w,h){
  const cv=document.createElement('canvas'); cv.width=w; cv.height=h;
  const g=cv.getContext('2d'); const rnd=mulberry32(4711);
  const horizon = h*0.58;
  // 하늘
  const sky=g.createLinearGradient(0,0,0,horizon);
  sky.addColorStop(0,'#1d2f57'); sky.addColorStop(0.42,'#5a7ba9');
  sky.addColorStop(0.78,'#c7ab84'); sky.addColorStop(1,'#f0cf95');
  g.fillStyle=sky; g.fillRect(0,0,w,horizon+1);
  // 해와 번짐
  const sx=w*0.70, sy=h*0.44;
  const glow=g.createRadialGradient(sx,sy,0,sx,sy,w*0.30);
  glow.addColorStop(0,'rgba(255,250,232,0.98)'); glow.addColorStop(0.07,'rgba(255,240,205,0.85)');
  glow.addColorStop(0.28,'rgba(255,214,150,0.32)'); glow.addColorStop(1,'rgba(255,200,130,0)');
  g.fillStyle=glow; g.fillRect(0,0,w,horizon);
  // 구름층(아래는 어둡게, 위는 밝게)
  for (let i=0;i<14;i++){
    const cx=w*(0.02+rnd()*0.95), cy=h*(0.04+rnd()*0.40);
    const rx=w*(0.10+rnd()*0.22), ry=h*(0.012+rnd()*0.035);
    const dark = rnd()<0.35;
    const cg=g.createRadialGradient(cx,cy,0,cx,cy,rx);
    if (dark){ cg.addColorStop(0,'rgba(70,74,92,0.34)'); cg.addColorStop(1,'rgba(70,74,92,0)'); }
    else { cg.addColorStop(0,'rgba(255,238,214,0.62)'); cg.addColorStop(1,'rgba(255,238,214,0)'); }
    g.save(); g.translate(cx,cy); g.scale(1,ry/rx); g.fillStyle=cg;
    g.beginPath(); g.arc(0,0,rx,0,7); g.fill(); g.restore();
  }
  // 원경 산 3겹(대기 원근)
  const ranges=[
    {y:0.50, amp:0.055, col:'#7c8fa6', haze:0.55},
    {y:0.535, amp:0.045, col:'#4f6478', haze:0.25},
    {y:0.565, amp:0.032, col:'#33475a', haze:0.0},
  ];
  ranges.forEach((rg,idx)=>{
    g.beginPath(); g.moveTo(0,horizon);
    for (let x=0;x<=w;x+=Math.max(2,w/220)){
      const t=x/w;
      const y=h*(rg.y + rg.amp*Math.sin(t*5.2+idx*1.9) + rg.amp*0.45*Math.sin(t*13.7+idx));
      g.lineTo(x,y);
    }
    g.lineTo(w,horizon+2); g.lineTo(0,horizon+2); g.closePath();
    g.fillStyle=rg.col; g.globalAlpha=1-rg.haze*0.6; g.fill(); g.globalAlpha=1;
  });
  // 호수
  const lake=g.createLinearGradient(0,horizon,0,h);
  lake.addColorStop(0,'#b7a888'); lake.addColorStop(0.18,'#7d8ea0');
  lake.addColorStop(0.6,'#3f5568'); lake.addColorStop(1,'#1e2a33');
  g.fillStyle=lake; g.fillRect(0,horizon,w,h-horizon);
  // 수면 반사: 태양 기둥
  const col=g.createLinearGradient(0,horizon,0,h);
  col.addColorStop(0,'rgba(255,226,170,0.55)'); col.addColorStop(0.5,'rgba(255,214,150,0.18)');
  col.addColorStop(1,'rgba(255,200,140,0)');
  g.fillStyle=col; g.fillRect(sx-w*0.055,horizon,w*0.11,h-horizon);
  // 잔물결
  for (let i=0;i<220;i++){
    const t=Math.pow(rnd(),1.4);
    const y=horizon + t*(h-horizon);
    const len=w*(0.01+rnd()*0.07)*(0.3+t);
    const x=rnd()*w;
    g.strokeStyle='rgba('+(rnd()<0.5?235:30)+','+(rnd()<0.5?225:40)+','+(rnd()<0.5?200:50)+','+(0.05+rnd()*0.16).toFixed(3)+')';
    g.lineWidth=Math.max(1,(0.6+t*2.2));
    g.beginPath(); g.moveTo(x,y); g.lineTo(x+len,y+ (rnd()-0.5)*1.6); g.stroke();
  }
  // 앞바위·풀 실루엣
  g.fillStyle='#12181a';
  g.beginPath(); g.moveTo(0,h); g.lineTo(0,h*0.86);
  for (let x=0;x<=w*0.34;x+=w*0.02){
    g.lineTo(x, h*(0.86 - 0.05*Math.sin(x/w*22) - rnd()*0.02));
  }
  g.lineTo(w*0.34,h); g.closePath(); g.fill();
  for (let i=0;i<160;i++){
    const x=rnd()*w, base=h*(0.88+rnd()*0.12);
    const len=h*(0.012+rnd()*0.05);
    g.strokeStyle='rgba(16,22,18,'+(0.5+rnd()*0.5).toFixed(2)+')';
    g.lineWidth=Math.max(1,w*0.0011);
    g.beginPath(); g.moveTo(x,base); g.quadraticCurveTo(x+(rnd()-0.5)*len, base-len*0.6, x+(rnd()-0.5)*len*1.6, base-len); g.stroke();
  }
  // 나무 실루엣(오른쪽)
  const tx=w*0.90, ty=h*0.74;
  g.strokeStyle='#0d1210'; g.lineWidth=Math.max(2,w*0.005);
  g.beginPath(); g.moveTo(tx,ty); g.lineTo(tx-w*0.004,ty-h*0.20); g.stroke();
  for (let i=0;i<9;i++){
    g.lineWidth=Math.max(1,w*0.0016);
    g.beginPath(); g.moveTo(tx,ty-h*(0.08+i*0.014));
    g.lineTo(tx+(rnd()-0.5)*w*0.06, ty-h*(0.11+i*0.018)); g.stroke();
  }
  speckle(g, rnd, w, h, Math.round(w*h/5200), 0.05, 1.2);
  return cv;
}

function sceneStreet(w,h){
  const cv=document.createElement('canvas'); cv.width=w; cv.height=h;
  const g=cv.getContext('2d'); const rnd=mulberry32(9137);
  const vpx=w*0.50, vpy=h*0.47;
  // 하늘(저녁)
  const sky=g.createLinearGradient(0,0,0,vpy);
  sky.addColorStop(0,'#2a3a5c'); sky.addColorStop(0.6,'#7d7590'); sky.addColorStop(1,'#d69f7e');
  g.fillStyle=sky; g.fillRect(0,0,w,vpy+2);
  // 원경 건물
  for (let i=0;i<9;i++){
    const bw=w*(0.06+rnd()*0.05), bh=h*(0.05+rnd()*0.09);
    const bx=rnd()*w;
    g.fillStyle='rgba('+(70+rnd()*20|0)+','+(78+rnd()*18|0)+','+(96+rnd()*20|0)+',0.85)';
    g.fillRect(bx, vpy-bh, bw, bh);
    for (let k=0;k<6;k++){
      if (rnd()<0.5) continue;
      g.fillStyle='rgba(255,'+(210+rnd()*30|0)+','+(150+rnd()*50|0)+',0.5)';
      g.fillRect(bx+bw*0.15+rnd()*bw*0.6, vpy-bh+bh*0.15+rnd()*bh*0.6, bw*0.1, bh*0.05);
    }
  }
  // 좌우 벽체(원근 사다리꼴) + 창문
  function wall(side){
    const x0 = side<0 ? 0 : w;
    const x1 = side<0 ? vpx : vpx;
    const topOut = h*0.02, botOut = h*1.0;
    g.beginPath(); g.moveTo(x0,topOut); g.lineTo(x1,vpy-h*0.10);
    g.lineTo(x1,vpy+h*0.12); g.lineTo(x0,botOut); g.closePath();
    const wg=g.createLinearGradient(x0,0,x1,0);
    wg.addColorStop(0, side<0 ? '#4b4038' : '#3f3a3a');
    wg.addColorStop(1, side<0 ? '#6a5a4a' : '#5a5148');
    g.fillStyle=wg; g.fill();
    // 창문 그리드: t(0 원경 → 1 근경)
    for (let col=0;col<5;col++){
      for (let row=0;row<4;row++){
        const t0=0.05+col*0.19, t1=t0+0.115;
        const ya0=lerp(vpy-h*0.10, topOut, t0), ya1=lerp(vpy-h*0.10, topOut, t1);
        const yb0=lerp(vpy+h*0.12, botOut, t0), yb1=lerp(vpy+h*0.12, botOut, t1);
        const yy0=lerp(ya0,yb0,0.12+row*0.20), yy1=lerp(ya1,yb1,0.12+row*0.20)+ (yb1-ya1)*0.115;
        const xx0=lerp(x1,x0,t0), xx1=lerp(x1,x0,t1);
        const lit = rnd()<0.42;
        g.fillStyle = lit ? 'rgba('+(240+rnd()*15|0)+','+(198+rnd()*35|0)+','+(138+rnd()*45|0)+',0.88)'
                          : 'rgba(26,30,38,0.82)';
        g.beginPath(); g.moveTo(xx0,yy0); g.lineTo(xx1,lerp(ya1,yb1,0.12+row*0.20));
        g.lineTo(xx1, yy1); g.lineTo(xx0, yy0+(yb0-ya0)*0.115); g.closePath(); g.fill();
        if (lit){
          const lg=g.createRadialGradient((xx0+xx1)/2,(yy0+yy1)/2,0,(xx0+xx1)/2,(yy0+yy1)/2,Math.abs(xx1-xx0)*1.6+1);
          lg.addColorStop(0,'rgba(255,220,160,0.28)'); lg.addColorStop(1,'rgba(255,220,160,0)');
          g.fillStyle=lg; g.fillRect(Math.min(xx0,xx1),Math.min(yy0,yy1),Math.abs(xx1-xx0),Math.abs(yy1-yy0)+1);
        }
      }
    }
    // 차양
    for (let i=0;i<3;i++){
      const t=0.25+i*0.22;
      const x=lerp(x1,x0,t);
      g.fillStyle = i%2 ? 'rgba(120,52,44,0.9)' : 'rgba(44,74,66,0.9)';
      g.fillRect(x - (side<0?0:w*0.02), lerp(vpy-h*0.02, h*0.24, t), w*0.09*(0.4+t), h*0.012*(0.5+t));
    }
  }
  wall(-1); wall(1);
  // 노면
  const road=g.createLinearGradient(0,vpy,0,h);
  road.addColorStop(0,'#4a4a52'); road.addColorStop(0.45,'#2c2d34'); road.addColorStop(1,'#17181c');
  g.beginPath(); g.moveTo(0,h); g.lineTo(0,h*0.99); g.lineTo(vpx-w*0.09,vpy+h*0.11);
  g.lineTo(vpx+w*0.09,vpy+h*0.11); g.lineTo(w,h*0.99); g.lineTo(w,h); g.closePath();
  g.fillStyle=road; g.fill();
  // 젖은 노면 반사
  for (let i=0;i<70;i++){
    const t=rnd();
    const y=lerp(vpy+h*0.12,h*0.99,Math.pow(t,0.7));
    const cx=vpx+(rnd()-0.5)*w*(0.2+t*0.9);
    const wdt=w*(0.004+rnd()*0.02)*(0.4+t);
    const hgt=h*(0.006+rnd()*0.03)*(0.3+t);
    const rg=g.createRadialGradient(cx,y,0,cx,y,wdt*2.2);
    rg.addColorStop(0,'rgba('+(230+rnd()*25|0)+','+(180+rnd()*50|0)+','+(120+rnd()*60|0)+','+(0.10+rnd()*0.22).toFixed(3)+')');
    rg.addColorStop(1,'rgba(240,190,130,0)');
    g.save(); g.translate(cx,y); g.scale(1,hgt/wdt); g.fillStyle=rg;
    g.beginPath(); g.arc(0,0,wdt*2.2,0,7); g.fill(); g.restore();
  }
  // 가로등
  function lamp(x, sc){
    const top=h*(0.30-0.05*sc);
    g.strokeStyle='#14171b'; g.lineWidth=Math.max(1.2,w*0.004*sc);
    g.beginPath(); g.moveTo(x,h*0.80); g.lineTo(x,top); g.lineTo(x+w*0.05*sc,top); g.stroke();
    const lx=x+w*0.05*sc, ly=top+h*0.012;
    const lg=g.createRadialGradient(lx,ly,0,lx,ly,w*0.16*sc);
    lg.addColorStop(0,'rgba(255,248,222,0.98)'); lg.addColorStop(0.05,'rgba(255,232,180,0.85)');
    lg.addColorStop(0.25,'rgba(255,205,130,0.28)'); lg.addColorStop(1,'rgba(255,190,110,0)');
    g.fillStyle=lg; g.beginPath(); g.arc(lx,ly,w*0.16*sc,0,7); g.fill();
    g.fillStyle='#fff6dd'; g.beginPath(); g.ellipse(lx,ly,w*0.010*sc,h*0.016*sc,0,0,7); g.fill();
  }
  lamp(w*0.13,1.05); lamp(w*0.86,0.95); lamp(w*0.72,0.42); lamp(w*0.30,0.38);
  // 인물 실루엣(림라이트)
  function figure(x, y, sc, flip){
    g.save(); g.translate(x,y); g.scale(flip?-sc:sc, sc);
    g.fillStyle='rgba(240,200,150,0.16)';
    g.beginPath(); g.ellipse(w*0.006, h*0.0005, w*0.026, h*0.052, 0,0,7); g.fill();
    g.fillRect(-w*0.014, h*0.038, w*0.032, h*0.11);
    g.fillStyle='rgba(14,16,20,0.94)';
    g.beginPath(); g.ellipse(0,0,w*0.024,h*0.048,0,0,7); g.fill();          // 머리
    g.beginPath(); g.moveTo(-w*0.022,h*0.036); g.lineTo(w*0.022,h*0.036);
    g.lineTo(w*0.030,h*0.150); g.lineTo(-w*0.030,h*0.150); g.closePath(); g.fill(); // 코트
    g.strokeStyle='rgba(14,16,20,0.94)'; g.lineWidth=Math.max(1.5,w*0.008);
    g.beginPath(); g.moveTo(-w*0.010,h*0.150); g.lineTo(-w*0.012,h*0.196); g.stroke();
    g.beginPath(); g.moveTo(w*0.010,h*0.150); g.lineTo(w*0.013,h*0.196); g.stroke();
    g.restore();
  }
  figure(w*0.44,h*0.63,0.85,false);
  figure(w*0.56,h*0.66,0.72,true);
  // 간판(읽히지 않는 추상 블록)
  g.fillStyle='rgba(210,72,52,0.85)'; g.fillRect(w*0.055,h*0.30,w*0.075,h*0.014);
  g.fillStyle='rgba(60,150,140,0.7)'; g.fillRect(w*0.86,h*0.332,w*0.06,h*0.011);
  speckle(g, rnd, w, h, Math.round(w*h/7000), 0.045, 1.1);
  return cv;
}

function sceneStill(w,h){
  const cv=document.createElement('canvas'); cv.width=w; cv.height=h;
  const g=cv.getContext('2d'); const rnd=mulberry32(2029);
  // 배경
  const bg=g.createLinearGradient(0,0,w*0.4,h);
  bg.addColorStop(0,'#d9d2c4'); bg.addColorStop(0.55,'#b9b1a2'); bg.addColorStop(1,'#7c7468');
  g.fillStyle=bg; g.fillRect(0,0,w,h);
  // 키 라이트 번짐(좌상단)
  const kg=g.createRadialGradient(w*0.18,h*0.10,0,w*0.18,h*0.10,w*0.55);
  kg.addColorStop(0,'rgba(255,250,236,0.55)'); kg.addColorStop(1,'rgba(255,250,236,0)');
  g.fillStyle=kg; g.fillRect(0,0,w,h);
  // 테이블
  const ty=h*0.62;
  const tb=g.createLinearGradient(0,ty,0,h);
  tb.addColorStop(0,'#8a6544'); tb.addColorStop(0.12,'#6d4c31'); tb.addColorStop(1,'#3a2618');
  g.fillStyle=tb; g.fillRect(0,ty,w,h-ty);
  g.strokeStyle='rgba(28,18,10,0.25)';
  for (let i=0;i<26;i++){
    const y=ty+rnd()*(h-ty);
    g.lineWidth=0.6+rnd();
    g.beginPath(); g.moveTo(0,y);
    for (let x=0;x<=w;x+=w/8) g.lineTo(x, y+Math.sin(x/w*7+i)*1.2);
    g.stroke();
  }
  // 천(흰 린넨) — 하이라이트 롤오프 시험용
  g.beginPath(); g.moveTo(w*0.06,h*0.99);
  g.bezierCurveTo(w*0.10,h*0.74,w*0.22,h*0.70,w*0.36,h*0.735);
  g.bezierCurveTo(w*0.50,h*0.77,w*0.66,h*0.70,w*0.80,h*0.74);
  g.lineTo(w*0.98,h*0.99); g.closePath();
  const cl=g.createLinearGradient(w*0.1,h*0.7,w*0.9,h);
  cl.addColorStop(0,'#fbf7ec'); cl.addColorStop(0.45,'#e8e1d1'); cl.addColorStop(1,'#b7ae9b');
  g.fillStyle=cl; g.fill();
  g.strokeStyle='rgba(120,108,92,0.35)'; g.lineWidth=Math.max(1,w*0.0016);
  for (let i=0;i<7;i++){
    const x=w*(0.16+i*0.11);
    g.beginPath(); g.moveTo(x,h*0.80);
    g.quadraticCurveTo(x+(rnd()-0.5)*w*0.05,h*0.90,x+(rnd()-0.5)*w*0.07,h*0.99); g.stroke();
  }
  // 그림자(오른쪽으로 길게)
  const sh=g.createRadialGradient(w*0.56,h*0.80,0,w*0.56,h*0.80,w*0.34);
  sh.addColorStop(0,'rgba(18,12,8,0.55)'); sh.addColorStop(1,'rgba(18,12,8,0)');
  g.save(); g.translate(w*0.56,h*0.80); g.scale(1.5,0.42); g.fillStyle=sh;
  g.beginPath(); g.arc(0,0,w*0.22,0,7); g.fill(); g.restore();
  // 병(짙은 유리)
  const bx=w*0.30, by=h*0.735, bw=w*0.085, bh=h*0.30;
  g.fillStyle='rgba(30,44,28,0.95)';
  g.beginPath(); g.moveTo(bx-bw*0.5,by); g.lineTo(bx-bw*0.5,by-bh*0.62);
  g.quadraticCurveTo(bx-bw*0.5,by-bh*0.74,bx-bw*0.16,by-bh*0.78);
  g.lineTo(bx-bw*0.16,by-bh*0.98); g.lineTo(bx+bw*0.16,by-bh*0.98);
  g.lineTo(bx+bw*0.16,by-bh*0.78);
  g.quadraticCurveTo(bx+bw*0.5,by-bh*0.74,bx+bw*0.5,by-bh*0.62);
  g.lineTo(bx+bw*0.5,by); g.closePath(); g.fill();
  // 유리 하이라이트
  g.fillStyle='rgba(255,252,240,0.75)';
  g.fillRect(bx-bw*0.40,by-bh*0.60,bw*0.075,bh*0.50);
  g.fillStyle='rgba(255,252,240,0.35)';
  g.fillRect(bx+bw*0.22,by-bh*0.56,bw*0.045,bh*0.40);
  // 라벨
  g.fillStyle='#e8dcc2'; g.fillRect(bx-bw*0.42,by-bh*0.34,bw*0.84,bh*0.17);
  g.fillStyle='#5b4630'; g.fillRect(bx-bw*0.30,by-bh*0.30,bw*0.60,bh*0.012);
  g.fillRect(bx-bw*0.30,by-bh*0.26,bw*0.42,bh*0.009);
  // 컵(세라믹)
  const cx=w*0.50, cy=h*0.775, cw=w*0.115, ch=h*0.105;
  g.fillStyle='rgba(18,12,8,0.35)';
  g.beginPath(); g.ellipse(cx,cy+ch*0.10,cw*0.62,ch*0.16,0,0,7); g.fill();
  const cup=g.createLinearGradient(cx-cw*0.5,cy,cx+cw*0.5,cy);
  cup.addColorStop(0,'#fdfaf1'); cup.addColorStop(0.55,'#e6dfd0'); cup.addColorStop(1,'#ada697');
  g.fillStyle=cup;
  g.beginPath(); g.moveTo(cx-cw*0.5,cy-ch*0.55); g.lineTo(cx-cw*0.44,cy+ch*0.35);
  g.quadraticCurveTo(cx,cy+ch*0.60,cx+cw*0.44,cy+ch*0.35);
  g.lineTo(cx+cw*0.5,cy-ch*0.55); g.closePath(); g.fill();
  g.fillStyle='#8d867a'; g.beginPath(); g.ellipse(cx,cy-ch*0.55,cw*0.5,ch*0.155,0,0,7); g.fill();
  g.fillStyle='#3a2c1e'; g.beginPath(); g.ellipse(cx,cy-ch*0.55,cw*0.42,ch*0.12,0,0,7); g.fill();
  g.strokeStyle='#d8d0bf'; g.lineWidth=Math.max(1.5,w*0.007);
  g.beginPath(); g.arc(cx+cw*0.52,cy-ch*0.16,cw*0.16,-1.1,1.1); g.stroke();
  // 레몬
  const lx=w*0.66, ly=h*0.80, lr=w*0.045;
  const lg=g.createRadialGradient(lx-lr*0.35,ly-lr*0.4,lr*0.1,lx,ly,lr*1.25);
  lg.addColorStop(0,'#fff6b0'); lg.addColorStop(0.55,'#f0cf35'); lg.addColorStop(1,'#9c7a10');
  g.fillStyle=lg; g.beginPath(); g.ellipse(lx,ly,lr,lr*0.82,0.15,0,7); g.fill();
  g.fillStyle='rgba(60,42,10,0.55)'; g.beginPath(); g.ellipse(lx+lr*0.05,ly-lr*0.62,lr*0.10,lr*0.06,0,0,7); g.fill();
  // 금속 스푼(하이라이트 시험)
  g.strokeStyle='#c9c6bd'; g.lineWidth=Math.max(1.2,w*0.004);
  g.beginPath(); g.moveTo(w*0.42,h*0.90); g.quadraticCurveTo(w*0.50,h*0.87,w*0.58,h*0.905); g.stroke();
  g.fillStyle='#e6e3da'; g.beginPath(); g.ellipse(w*0.60,h*0.906,w*0.014,h*0.009,-0.2,0,7); g.fill();
  speckle(g, rnd, w, h, Math.round(w*h/9000), 0.035, 1.0);
  return cv;
}

export const SCENES = Object.freeze({ chart: makeChart, landscape: sceneLandscape, street: sceneStreet, still: sceneStill });

export const SCENE_NAMES = Object.freeze({
  chart: '테스트 차트',
  landscape: '자연 풍경(절차적)',
  street: '스트리트(절차적)',
  still: '정물 스튜디오(절차적)',
});

export const SCENE_IDS = Object.freeze(['landscape', 'street', 'still', 'chart']);

/** 이름으로 장면을 만든다. 없는 이름은 풍경. */
export function makeScene(id, w = 1200, h = 800) {
  const fn = SCENES[id] || SCENES.landscape;
  return fn(w, h);
}

/** AI 없이 쓰는 기본 장면(체험 모드) — 3종 중 하나를 시드로 고른다. */
export function pickScene(seed = 0) {
  const ids = ['landscape', 'street', 'still'];
  return ids[Math.abs(Math.floor(seed)) % ids.length];
}
