// Terrain seen from above, water from a blurred depth map (red depth, green "needs you", blue "ready"),
// and a drop of light at the head of each stream.
export const DROPS = 14
export const RIVER_SHADER = `precision highp float;
uniform vec2 R;uniform float T,P,D,E,RHt;uniform vec3 pg;uniform vec4 d[14];uniform sampler2D M;uniform vec2 hd;
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){return n(p)*.55+n(p*2.03+7.)*.29+n(p*4.1+3.)*.16;}
vec4 pearl(vec2 p,vec4 b){vec2 q=p-b.xy;float r=max(b.z,.01);vec2 e=q/r;float w=sin(e.x*2.1+T*1.1+sin(e.y*1.6-T*.6))*sin(e.y*2.3-T*.9)*r*.07;
 float k=length(q)-r+w,in_=smoothstep(.9,-.9,k);float dep=clamp(-k/(r*.95),0.,1.),rim=1.-sqrt(1.-(1.-dep)*(1.-dep));
 vec2 f=p/max(r,14.)*.62;float a=fb(f+vec2(T*.13,-T*.1)),c=fb(f*1.4+a*2.6+vec2(-T*.16,T*.12));
 vec3 col=mix(vec3(.95,.97,1.),vec3(.5,.74,1.),smoothstep(.28,.72,c));col=mix(col,vec3(1.,.66,.55),smoothstep(.42,.74,a)*.95*smoothstep(12.,17.,b.z));col=mix(col,vec3(.44,.46,.95),smoothstep(.55,.9,c*.6+rim*.62));
 vec3 wa=mix(vec3(1.,.93,.78),vec3(1.,.45,.25),smoothstep(.25,.8,c+rim*.3)),gr=mix(vec3(.9,1.,.96),vec3(.16,.68,.52),smoothstep(.2,.8,c+rim*.35));
 col=mix(col,wa,clamp(b.w,0.,1.)*step(b.w,1.5));col=mix(col,gr,step(1.5,b.w));
 vec2 hl=e-vec2(-.36,-.42);col+=.32*exp(-dot(hl,hl)*9.);return vec4(col,in_);}
void main(){vec2 p=vec2(gl_FragCoord.x,R.y*P-gl_FragCoord.y)/P;if(E>.995&&p.y>RHt+30.){gl_FragColor=vec4(pg,1.);return;}
 float s=mix(.6,1.,E);vec2 g=(p-vec2(R.x*.5,RHt*.5))/s*.0042+20.;
 float a=fb(g),b=fb(g+vec2(.05,.05)),sh=clamp((a-b)*9.,-1.,1.);
 vec3 land=mix(mix(vec3(.80,.865,.855),vec3(.95,.97,.955),smoothstep(.25,.75,a)),mix(vec3(.028,.075,.088),vec3(.078,.155,.165),smoothstep(.25,.75,a)),D);
 land+=sh*mix(.075,.055,D);float cn=abs(fract(a*11.)-.5);land+=mix(-.035,.03,D)*smoothstep(.07,.0,cn);
 vec2 uv=p/R;vec2 px=1.6/R;vec3 m=texture2D(M,uv).rgb;float dx=texture2D(M,uv+vec2(px.x,0.)).r-texture2D(M,uv-vec2(px.x,0.)).r,dy=texture2D(M,uv+vec2(0.,px.y)).r-texture2D(M,uv-vec2(0.,px.y)).r;
 float z=m.r+(n(p*.09)-.5)*.05*smoothstep(.05,.2,m.r);
 float wet=smoothstep(.05,.36,z),wt=smoothstep(.33,.40,z),dep=smoothstep(.38,.98,z);
 vec3 c=mix(land,land*mix(.74,.5,D),wet*(1.-wt)*.85);
 float f1=fb(vec2(p.x*.013-T*.42,p.y*.085+dy*2.)),f2=n(vec2(p.x*.030-T*.95,p.y*.30+dy*2.));
 float now=exp(-length((p-hd)*vec2(.75,1.))/(R.x*.16));
 vec3 sky=mix(vec3(.45,.72,.86),vec3(.99,.80,.68),now*.75),deep=mix(mix(vec3(.30,.60,.72),vec3(.22,.48,.66),dep),mix(vec3(.12,.42,.56),vec3(.10,.27,.46),dep),D);
 vec3 wc=mix(deep,sky,.30+.55*smoothstep(.3,.75,f1)+clamp(-dy*1.4-dx*.5,-.25,.35));
 float tw=clamp(m.g/max(m.r,.05),0.,1.),tg=clamp(m.b/max(m.r,.05),0.,1.);float pu=.86+.14*sin(T*2.4);
 wc=mix(wc,mix(vec3(.90,.34,.18),vec3(1.,.80,.60),.25+.7*f1),tw*.92*pu);wc=mix(wc,mix(vec3(.05,.48,.40),vec3(.66,.95,.82),.2+.7*f1),tg*.85);
 wc+=smoothstep(.70,.9,f2)*.22*smoothstep(.5,.9,z);wc+=smoothstep(.10,.0,abs(z-.42))*.20;wc*=mix(1.,.9,D);
 c=mix(c,wc,wt);c+=mix(vec3(.0),vec3(.10,.18,.24),D)*wet*(1.-wt)*.6;
 c+=mix(vec3(.10,.03,-.02),vec3(.17,.10,.09),D)*now;
 for(int i=0;i<14;i++){if(d[i].z<.6)continue;float o=length(p-d[i].xy);if(o>d[i].z*5.)continue;vec3 gl=d[i].w>1.5?vec3(.3,.9,.7):d[i].w>.5?vec3(1.,.55,.35):vec3(.55,.62,1.);
  c=mix(c,gl,exp(-max(o-d[i].z,0.)/(d[i].z*.6))*mix(.30,.34,D));if(o<d[i].z*1.3){vec4 q=pearl(p,d[i]);c=mix(c,q.rgb,q.a);}}
 if(E>.5)c=mix(c,pg,smoothstep(RHt-34.,RHt+8.,p.y)*(E-.5)*2.);
 gl_FragColor=vec4(c,1.);}`
