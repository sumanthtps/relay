// One day: the sky at the hour, hills, the light, three drops, and water that rises and ripples.
export const vertex = 'attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}'
export const fragment = `precision highp float;
uniform vec2 R;uniform float T,P,Hz,A,N,D,Z;uniform vec3 s1,s2,pg;uniform vec3 su;uniform vec4 d[3];uniform vec3 rp[4];
float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){return n(p)*.55+n(p*2.03+7.)*.29+n(p*4.1+3.)*.16;}
vec4 pearl(vec2 p,vec3 b,float warm){vec2 q=p-b.xy;float r=max(b.z,.01);vec2 e=q/r;float w=sin(e.x*2.1+T*1.1+sin(e.y*1.6-T*.6))*sin(e.y*2.3-T*.9)*r*.07;
 float k=length(q)-r+w;float in_=smoothstep(.9,-.9,k)*step(.6,r);float dep=clamp(-k/(r*.95),0.,1.);float rim=1.-sqrt(1.-(1.-dep)*(1.-dep));
 vec2 f=p/max(r,14.)*.62;float a=fb(f+vec2(T*.13,-T*.1)),c=fb(f*1.4+a*2.6+vec2(-T*.16,T*.12));
 vec3 col=mix(vec3(.95,.97,1.),vec3(.5,.74,1.),smoothstep(.28,.72,c));col=mix(col,vec3(1.,.66,.55),smoothstep(.42,.74,a)*.95);col=mix(col,vec3(.44,.46,.95),smoothstep(.55,.9,c*.6+rim*.62));
 col=mix(col,mix(vec3(1.,.93,.78),vec3(1.,.52,.3),smoothstep(.25,.8,c+rim*.3)),warm);
 vec2 hl=e-vec2(-.36,-.42);col+=.32*exp(-dot(hl,hl)*9.);return vec4(col,in_);}
vec3 scene(vec2 p){float y=clamp(p.y/Hz,0.,1.);vec3 c=mix(s1,s2,smoothstep(0.,1.,y));
 vec2 g=floor(p/2.5);vec3 g3=fract(vec3(g.xyx)*.1031);g3+=dot(g3,g3.yzx+33.33);float hs=fract((g3.x+g3.y)*g3.z);float st=step(.9965,hs)*N*(1.-y)*(.55+.45*sin(T*2.+hs*9000.));c+=st;
 float cl=smoothstep(.5,.85,fb(vec2(p.x*.0035+T*.012,p.y*.013)))*(1.-y)*.3*(1.-N*.7)*(1.-D*.8);c=mix(c,mix(s2,vec3(1.),.4),cl);
 float o=length(p-su.xy);c+=mix(vec3(1.,.72,.5),vec3(.6,.75,1.),N)*(exp(-o/(su.z*1.4))*.5+exp(-o/(su.z*6.))*.24)*mix(1.,.7,D);
 for(int i=0;i<3;i++){float k=float(i);float hh=Hz-(1.-k*.27)*Hz*.34*fb(vec2(p.x*(.0026+k*.0012)+k*9.+3.,k))-Hz*.012;
  vec3 hc=mix(vec3(.3,.53,.53),vec3(.09,.29,.29),k*.5);hc=mix(hc,s2,.55-k*.2);hc*=mix(1.,.45,max(N*.9,D*.72));float fog=smoothstep(Hz,Hz-Hz*.22,p.y);hc=mix(mix(hc,s2,.42),hc,fog);
  c=mix(c,hc,smoothstep(-1.,1.,p.y-hh));}
 vec4 s=pearl(p,su,.7*(1.-N));s.rgb=mix(s.rgb,vec3(1.,.985,.95),.5*(1.-N)*exp(-dot(p-su.xy,p-su.xy)/(su.z*su.z*.7)))+.05;c=mix(c,s.rgb,s.a);
 for(int i=0;i<3;i++){if(d[i].z<.6)continue;c+=vec3(.5,.6,1.)*exp(-max(length(p-d[i].xy)-d[i].z,0.)/(d[i].z*.7))*.13;vec4 q=pearl(p,d[i].xyz,d[i].w);c=mix(c,q.rgb,q.a);}
 return c;}
void main(){vec2 p=vec2(gl_FragCoord.x,R.y*P-gl_FragCoord.y)/P;
 float env=exp(-pow((p.x/R.x-.5)*2.6,2.));
 float w=A*env*(sin(p.x*.031-T*6.)*8.+sin(p.x*.067+T*8.3)*6.+sin(p.x*.13-T*11.)*3.)*(.35+.65*abs(sin(T*2.7)*sin(T*1.3+1.)));
 float rr=0.;for(int i=0;i<4;i++){float o=abs(p.x-rp[i].x*R.x),t=rp[i].y,fr=t*260.;float e=rp[i].z*exp(-t*1.5)*smoothstep(fr+30.,fr-10.,o);rr+=e*sin(o*.085-t*17.)*9.*exp(-o*.004);}
 float line=Hz+w+rr+sin(p.x*.02+T)*.8;vec3 c;
 if(p.y<line)c=scene(p);else{float dy=p.y-line,k=dy/max(R.y-Hz,1.);
  float per=1.+dy*.05;vec2 q=vec2(p.x+(sin(dy*.9/per+T*2.2+p.x*.012)*2.2+rr*1.2+w*.8)*(1.+dy*.09),line-dy*2.1);
  c=scene(vec2(q.x,max(q.y,0.)))*vec3(.86,.95,.97);c=mix(c,mix(s1,s2,.4),.18);
  float gl=smoothstep(.72,.95,n(vec2(p.x*.05/per,dy*.55/per-T*.9)));c+=gl*.16*(1.-k);
  c=mix(c,pg,smoothstep(.12,.94,k));c+=exp(-dy*1.1)*.28*(1.-D*.5);}
 gl_FragColor=vec4(c,1.);}`
