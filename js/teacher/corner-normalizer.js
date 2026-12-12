"use strict";
(() => {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function solve(a, b) {
    const n=b.length, m=a.map((r,i)=>r.concat(b[i]));
    for(let c=0;c<n;c++){
      let p=c;for(let r=c+1;r<n;r++)if(Math.abs(m[r][c])>Math.abs(m[p][c]))p=r;
      if(Math.abs(m[p][c])<1e-9)throw new Error("射影変換を計算できません。");
      [m[c],m[p]]=[m[p],m[c]];const d=m[c][c];
      for(let j=c;j<=n;j++)m[c][j]/=d;
      for(let r=0;r<n;r++)if(r!==c){const f=m[r][c];for(let j=c;j<=n;j++)m[r][j]-=f*m[c][j];}
    }
    return m.map(r=>r[n]);
  }
  function matrixFor(src,dst){
    const a=[],b=[];
    for(let k=0;k<4;k++){
      const [x,y]=src[k],[u,v]=dst[k];
      a.push([x,y,1,0,0,0,-u*x,-u*y]);b.push(u);
      a.push([0,0,0,x,y,1,-v*x,-v*y]);b.push(v);
    }
    const h=solve(a,b);return [h[0],h[1],h[2],h[3],h[4],h[5],h[6],h[7],1];
  }
  function inverse3(m){
    const [a,b,c,d,e,f,g,h,i]=m,A=e*i-f*h,B=c*h-b*i,C=b*f-c*e,D=f*g-d*i,E=a*i-c*g,F=c*d-a*f,G=d*h-e*g,H=b*g-a*h,I=a*e-b*d,det=a*A+b*D+c*G;
    if(Math.abs(det)<1e-10)throw new Error("射影変換を反転できません。");
    return [A/det,B/det,C/det,D/det,E/det,F/det,G/det,H/det,I/det];
  }
  function detect(source){
    const max=1100,scale=Math.min(1,max/Math.max(source.width,source.height));
    const w=Math.max(1,Math.round(source.width*scale)),h=Math.max(1,Math.round(source.height*scale));
    const c=document.createElement("canvas");c.width=w;c.height=h;
    const ctx=c.getContext("2d",{willReadFrequently:true});if(!ctx)return null;
    ctx.drawImage(source.source,0,0,w,h);const px=ctx.getImageData(0,0,w,h).data;
    const seen=new Uint8Array(w*h),stack=new Int32Array(w*h),min=Math.min(w,h),minSize=Math.max(5,min*.0035),maxSize=min*.065;
    const groups=[[],[],[],[]];
    const dark=i=>{const p=i*4;return (px[p]*299+px[p+1]*587+px[p+2]*114)/1000<68;};
    for(let start=0;start<w*h;start++){
      if(seen[start]||!dark(start))continue;
      let stackSize=0,componentSize=0;stack[stackSize++]=start;seen[start]=1;
      let x0=w,y0=h,x1=0,y1=0;
      while(stackSize){
        const q=stack[--stackSize],x=q%w,y=(q/w)|0;componentSize++;
        if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
        let z;
        if(x>0){z=q-1;if(!seen[z]&&dark(z)){seen[z]=1;stack[stackSize++]=z;}}
        if(x+1<w){z=q+1;if(!seen[z]&&dark(z)){seen[z]=1;stack[stackSize++]=z;}}
        if(y>0){z=q-w;if(!seen[z]&&dark(z)){seen[z]=1;stack[stackSize++]=z;}}
        if(y+1<h){z=q+w;if(!seen[z]&&dark(z)){seen[z]=1;stack[stackSize++]=z;}}
      }
      const bw=x1-x0+1,bh=y1-y0+1;
      if(bw<minSize||bh<minSize||bw>maxSize||bh>maxSize)continue;
      const aspect=bw/bh;if(aspect<.68||aspect>1.46)continue;
      const fill=componentSize/(bw*bh);if(fill<.70)continue;
      const cx=(x0+x1)/2,cy=(y0+y1)/2,left=cx<w/2,top=cy<h/2;
      if((left?cx>w*.34:cx<w*.66)||(top?cy>h*.34:cy<h*.66))continue;
      const corner=top?(left?0:1):(left?3:2),distance=Math.hypot((cx-(left?0:w))/w,(cy-(top?0:h))/h);
      const score=fill*Math.min(aspect,1/aspect)*Math.sqrt(bw*bh)/(1+distance*1.5);
      groups[corner].push({x:cx,y:cy,width:bw,height:bh,score});
    }
    const pts=groups.map(g=>g.sort((a,b)=>b.score-a.score)[0]);
    if(pts.some(p=>!p))return null;
    const [tl,tr,br,bl]=pts;
    if(!(tl.x<tr.x&&bl.x<br.x&&tl.y<bl.y&&tr.y<br.y))return null;
    const sizes=pts.map(p=>(p.width+p.height)/2);
    if(Math.max(...sizes)/Math.min(...sizes)>2.1)return null;
    const area=Math.abs(tl.x*tr.y+tr.x*br.y+br.x*bl.y+bl.x*tl.y-tl.y*tr.x-tr.y*br.x-br.y*bl.x-bl.y*tl.x)/2;
    if(area<w*h*.28)return null;
    const topLen=Math.hypot(tr.x-tl.x,tr.y-tl.y),bottomLen=Math.hypot(br.x-bl.x,br.y-bl.y);
    const leftLen=Math.hypot(bl.x-tl.x,bl.y-tl.y),rightLen=Math.hypot(br.x-tr.x,br.y-tr.y);
    if(topLen/bottomLen<.55||topLen/bottomLen>1.8||leftLen/rightLen<.55||leftLen/rightLen>1.8)return null;
    return {points:pts,width:w,height:h};
  }
  async function normalize(source,template){
    try{
      if(!source||!source.source||!source.width||!source.height)return null;
      let oriented=source.source,ow=source.width,oh=source.height;
      const tw=Number(template&&template.width_px)||source.width,th=Number(template&&template.height_px)||source.height;
      const direct=Math.abs(Math.log((source.width/source.height)/(tw/th)));
      const rotated=Math.abs(Math.log((source.width/source.height)/(th/tw)));
      if(rotated+.015<direct){
        const c=document.createElement("canvas");c.width=source.height;c.height=source.width;
        const x=c.getContext("2d");if(!x)return null;x.translate(0,c.height);x.rotate(-Math.PI/2);x.drawImage(source.source,0,0);
        oriented=c;ow=c.width;oh=c.height;
      }
      const s=Math.min(1,2600/Math.max(ow,oh)),ww=Math.max(1,Math.round(ow*s)),wh=Math.max(1,Math.round(oh*s));
      const work=document.createElement("canvas");work.width=ww;work.height=wh;
      const wc=work.getContext("2d",{willReadFrequently:true});if(!wc)return null;wc.drawImage(oriented,0,0,ww,wh);
      const found=detect({source:work,width:ww,height:wh});if(!found)return null;
      const sx=ww/found.width,sy=wh/found.height;
      const src=found.points.map(p=>[p.x*sx,p.y*sy]);
      const mw=found.points.reduce((n,p)=>n+p.width,0)/4*sx,mh=found.points.reduce((n,p)=>n+p.height,0)/4*sy;
      const os=Math.min(1,2600/Math.max(tw,th)),outW=Math.max(1,Math.round(tw*os)),outH=Math.max(1,Math.round(th*os));
      const ix=clamp(mw/ww*outW*1.5,outW*.012,outW*.07),iy=clamp(mh/wh*outH*1.5,outH*.012,outH*.07);
      const dst=[[ix,iy],[outW-ix,iy],[outW-ix,outH-iy],[ix,outH-iy]];
      const inv=inverse3(matrixFor(src,dst)),input=wc.getImageData(0,0,ww,wh).data;
      const out=document.createElement("canvas");out.width=outW;out.height=outH;
      const oc=out.getContext("2d");if(!oc)return null;
      const image=oc.createImageData(outW,outH),data=image.data;
      for(let y=0;y<outH;y++)for(let x=0;x<outW;x++){
        const den=inv[6]*x+inv[7]*y+inv[8],u=(inv[0]*x+inv[1]*y+inv[2])/den,v=(inv[3]*x+inv[4]*y+inv[5])/den,k=(y*outW+x)*4;
        if(Number.isFinite(u)&&Number.isFinite(v)&&u>=0&&v>=0&&u<ww&&v<wh){
          const ix0=Math.min(ww-1,Math.round(u)),iy0=Math.min(wh-1,Math.round(v)),q=(iy0*ww+ix0)*4;
          data[k]=input[q];data[k+1]=input[q+1];data[k+2]=input[q+2];data[k+3]=255;
        }else{data[k]=255;data[k+1]=255;data[k+2]=255;data[k+3]=255;}
      }
      oc.putImageData(image,0,0);
      return {source:out,width:outW,height:outH,close(){}};
    }catch(e){console.warn("四隅マーカー補正を適用できませんでした。",e);return null;}
  }
  window.AnswerCornerNormalizer={normalize};
})();