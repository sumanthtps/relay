export const LAYERS = 12
export const LIGHTS = 12
export const PEARLS = 36
export const HILLS = 8

// One height map for each island, seen from above at an angle, with fog over what nobody has read.
export const ISLE_SHADER = `#version 300 es
precision highp float;precision highp int;precision highp sampler2DArray;
uniform vec2 R,O,C,G;uniform float S,T,P,D,hold;uniform float rise[12],fog[12];uniform int op;uniform vec4 F[8];uniform vec4 L[12];uniform vec3 K[12];uniform vec4 Q[36];uniform sampler2DArray M;out vec4 o;
const float sp=.80,cp=.60;
float h1(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){return n(p)*.55+n(p*2.03+7.)*.29+n(p*4.1+3.)*.16;}
int cell(vec2 p){if(p.x<0.||p.y<0.||p.x>=G.x||p.y>=G.y)return -1;return int(floor(p.x)+floor(p.y)*G.x);}
float H(vec2 p){int i=cell(p);if(i<0||i>11)return -.2;return max(textureLod(M,vec3(fract(p),float(i)),0.).r-(1.-rise[i])*.45,-.2);}
float fg(vec2 p){int i=cell(p);if(i<0||i>11)return 0.;vec2 q=fract(p);if(i!=op)return fog[i]*smoothstep(.40,.2,length(q-.5))*rise[i];float s=0.;for(int k=0;k<8;k++){if(F[k].z<=0.)continue;vec2 d=q-F[k].xy;s+=F[k].w*exp(-dot(d,d)/(F[k].z*F[k].z*2.1));}return min(s,1.15)*rise[i];}
vec4 pearl(vec2 p,vec4 b){vec2 q=p-b.xy;float r=max(b.z,.01);vec2 e=q/r;float k=length(q)-r,in_=smoothstep(.9,-.9,k);float dep=clamp(-k/(r*.95),0.,1.),rim=1.-sqrt(1.-(1.-dep)*(1.-dep));
 vec2 f=p/max(r,14.)*.62;float a=fb(f+vec2(T*.13,-T*.1)),c=fb(f*1.4+a*2.6+vec2(-T*.16,T*.12));vec3 col=mix(vec3(.95,.97,1.),vec3(.45,.68,1.),smoothstep(.28,.72,c));col=mix(col,vec3(.44,.46,.95),smoothstep(.45,.9,c*.6+rim*.7));
 if(b.w>.5)col=mix(vec3(1.,.90,.74),vec3(.96,.38,.18),smoothstep(.15,.75,c+rim*.35));if(b.w>1.5)col=mix(vec3(1.,.97,.86),vec3(.93,.64,.28),smoothstep(.2,.8,c+rim*.35));if(b.w>2.5)col=mix(vec3(1.),vec3(.60,.70,.76),smoothstep(.2,.8,c+rim*.35));if(b.w>3.5)col=mix(vec3(.9,1.,.96),vec3(.16,.68,.52),smoothstep(.2,.8,c+rim*.35));
 vec2 hl=e-vec2(-.36,-.42);col+=.32*exp(-dot(hl,hl)*9.);return vec4(col,in_);}
vec3 gc(float w){return w>3.5?vec3(.3,.9,.7):w>2.5?vec3(.75,.88,1.):w>1.5?vec3(1.,.76,.42):w>.5?vec3(1.,.48,.26):vec3(.55,.66,1.);}
void main(){vec2 p=vec2(gl_FragCoord.x,R.y*P-gl_FragCoord.y)/P;vec2 v=(p-O)/S;float X=v.x+C.x,Z0=v.y/sp+C.y,ct=cp/sp;
 float y=.46,py=.46,ph=-.2,h=-.2;bool hit=false;for(int i=0;i<34;i++){y=.46*(1.-float(i)/33.);h=H(vec2(X,Z0+y*ct));if(h>=y){hit=true;break;}py=y;ph=h;}
 float yy=0.;if(hit&&h>0.){float a=h-y,b=py-ph;yy=mix(y,py,a/max(a+b,1e-4));}vec2 w=vec2(X,Z0+yy*ct);float g=H(w);bool wet=g<=.001;
 vec3 sun=normalize(vec3(-.62,.62,-.48)),c,nn=vec3(0,1,0);float e=.0045;
 float swell=fb(w*5.+vec2(T*.05,-T*.03)),sp2=n(w*vec2(60.,90.)+vec2(T*.6,T*.35));
 if(wet){float dep=clamp(-g/.2,0.,1.);c=mix(mix(vec3(.55,.80,.84),vec3(.40,.66,.76),smoothstep(.0,.75,dep)),mix(vec3(.10,.34,.40),vec3(.035,.115,.165),smoothstep(0.,.7,dep)),D);
  c+=(swell-.5)*mix(.10,.07,D);float sh=smoothstep(.022,.0,abs(-g-.012-.012*sin(T*.7+swell*9.)));c+=sh*mix(.22,.16,D);c+=smoothstep(.86,.98,sp2)*mix(.16,.09,D)*(1.-dep*.6);nn=normalize(vec3((swell-.5)*.3,1.,(sp2-.5)*.2));}
 else{float dx=H(w+vec2(e,0))-H(w-vec2(e,0)),dz=H(w+vec2(0,e))-H(w-vec2(0,e));nn=normalize(vec3(-dx,2.*e,-dz));float gr=fb(w*26.);
  c=mix(mix(vec3(.93,.90,.80),vec3(.66,.80,.70),smoothstep(.006,.05,yy)),vec3(.92,.96,.93),smoothstep(.10,.34,yy+gr*.05));vec3 nt=mix(mix(vec3(.30,.36,.36),vec3(.075,.20,.205),smoothstep(.006,.05,yy)),vec3(.27,.43,.45),smoothstep(.10,.34,yy+gr*.05));c=mix(c,nt,D);c*=.86+gr*.28;
  float sd=1.;for(int i=1;i<9;i++){float t=float(i)*.024;float q=H(w+sun.xz*t)-(yy+sun.y*t+.004);sd=min(sd,1.-smoothstep(0.,.022,q));}
  float lit=max(dot(nn,sun),0.)*mix(.35,1.,sd);c*=mix(.50+lit*.78,.55+lit*1.0,D);
  float kk=26.,ln=abs(fract(yy*kk)-.5),wd=max(length(vec2(dx,dz))/(2.*e)*kk/S*.8,.02);c=mix(c,c*mix(.72,1.42,D),(1.-smoothstep(wd*.6,wd*1.5,.5-ln))*.6);}
 vec3 pos=vec3(w.x,max(yy,0.),w.y);vec3 glow=vec3(0.);
 for(int i=0;i<12;i++){if(L[i].w<=.01)continue;vec3 d=L[i].xyz-pos;float q=dot(d,d);glow+=K[i]*L[i].w*exp(-q/.016)*(.35+.65*max(dot(nn,normalize(d)),0.));}
 c+=glow*(wet?.35:.8)*mix(.5,1.,D)*(D>.5?vec3(1.):c+.25);
 float al=.17;vec2 pf=vec2(X,Z0+al*ct);float a=fg(pf);if(a>.01){float m=fb(pf*4.6+vec2(T*.045,T*.018)),m2=fb(pf*10.-vec2(T*.05,0.)+m);float dn=smoothstep(.62-a*.62,1.05-a*.45,m*.72+m2*.34)*min(a*1.5,1.)*.96;dn*=1.-smoothstep(.22,.42,yy)*.55*(1.-a*.6);
  vec3 fc=mix(mix(vec3(.80,.87,.89),vec3(1.),smoothstep(.3,.8,m2+.1)),mix(vec3(.27,.38,.43),vec3(.66,.77,.81),smoothstep(.28,.85,m2+.08)),D);vec3 gf=vec3(0.);for(int i=0;i<12;i++){if(L[i].w<=.01)continue;vec2 d=L[i].xz-pf;gf+=K[i]*L[i].w*exp(-dot(d,d)/.012);}c=mix(c,fc+gf*mix(.16,.32,D),dn);}
 c*=1.-.22*smoothstep(.35,1.05,length((p-O)/R))*D;
 for(int i=0;i<36;i++){if(Q[i].z<.6)continue;float d=length(p-Q[i].xy);if(d>Q[i].z*5.5)continue;c=mix(c,gc(Q[i].w),exp(-max(d-Q[i].z,0.)/(Q[i].z*.62))*.38);if(d<Q[i].z*1.2){vec4 q=pearl(p,Q[i]);c=mix(c,q.rgb,q.a);}}
 o=vec4(c,1.);}`
