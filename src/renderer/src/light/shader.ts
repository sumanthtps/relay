export const DROPS = 6
export const vertex = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'
export const fragment = `precision highp float;
uniform vec2 R;uniform float T,D,A,K,L,S,Q;uniform vec4 b[6];uniform vec2 z;uniform vec3 mv;uniform float P;
float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){return n(p)*.55+n(p*2.03+7.)*.29+n(p*4.1+3.)*.16;}
float sm(float a,float c,float k){float e=max(k-abs(a-c),0.)/k;return min(a,c)-e*e*k*.25;}
void main(){
 vec2 p=vec2(gl_FragCoord.x,R.y*P-gl_FragCoord.y)/P;
 vec2 q=p-b[0].xy;float r=max(b[0].z,.01);
 float env=exp(-pow(q.x/(r*z.x*.62),2.));
 q.y+=A*env*(sin(q.x*.016-T*5.*S)*26.+sin(q.x*.037-T*7.7*S+1.)*15.+sin(q.x*.071+T*9.)*6.);
 float c=cos(mv.x),s=sin(mv.x);vec2 u=vec2(c*q.x+s*q.y,-s*q.x+c*q.y);u/=vec2(1.+mv.y,1./(1.+mv.y));q=vec2(c*u.x-s*u.y,s*u.x+c*u.y);
 vec2 e=q/z;float m=min(z.x,z.y);
 vec2 er=e/r;float w=(sin(er.x*2.1+T*1.1+sin(er.y*1.6-T*.6))*sin(er.y*2.3-T*.9)+.6*sin(er.x*3.1-er.y*2.2+T*1.5))*r*(.075+K*.07);
 float d=(length(e)-r+w)*m;float tint=b[0].w,near=d,lr=r*m;
 for(int i=1;i<6;i++){float ri=b[i].z;if(ri<.3)continue;vec2 qi=p-b[i].xy;
  float di=length(qi)-ri+sin(qi.x/ri*2.2+T*1.6+float(i)*2.)*sin(qi.y/ri*2.4-T*1.2)*ri*.1;
  float kk=smoothstep(-ri*1.6-5.,ri*1.6+5.,near-di);if(r<.5)kk=1.;tint=mix(tint,b[i].w,kk);lr=mix(lr,ri,kk);near=min(near,di);d=sm(d,di,min(r*m,ri)*1.5+4.);}
 lr=max(lr,1.);
 float in_=smoothstep(.9,-.9,d);
 float dep=clamp(-d/(lr*.95),0.,1.);float rim=1.-sqrt(1.-(1.-dep)*(1.-dep));
 vec2 f=p/max(lr,14.)*.62;float a1=fb(f+vec2(T*.13,-T*.1)),a2=fb(f*1.4+a1*2.6+vec2(-T*.16,T*.12));
 vec3 pearl=mix(vec3(.93,.965,1.),vec3(.5,.74,1.),smoothstep(.28,.72,a2));
 pearl=mix(pearl,vec3(1.,.66,.55),smoothstep(.42,.74,a1)*.95);
 pearl=mix(pearl,vec3(.44,.46,.95),smoothstep(.55,.9,a2*.6+rim*.62));
 vec3 spec=.56+.44*cos(6.2831853*(vec3(0.,.33,.67)+rim*.8+a1*.9+T*.03));
 vec3 col=mix(pearl,spec,smoothstep(.35,1.,rim)*.8);
 vec3 warm=mix(vec3(1.,.87,.7),vec3(1.,.42,.22),smoothstep(.25,.8,a2+rim*.3));
 vec3 mint=mix(vec3(.9,1.,.96),vec3(.2,.72,.6),smoothstep(.25,.85,a2+rim*.35));
 float wa=1.-min(abs(tint-1.),1.),mi=clamp(tint-1.,0.,1.);col=mix(col,warm,wa*.92);col=mix(col,mint,mi*.92);
 vec2 hl=e/r-vec2(-.36,-.42);col+=(1.-Q)*.34*exp(-dot(hl,hl)*9.);
 col=mix(col*vec3(.9,.92,.98),col,D);
 float o=max(d,0.);vec3 gc=mix(vec3(.42,.52,1.),vec3(1.,.55,.5),smoothstep(.3,.7,fb(p*.004+T*.05)));gc=mix(gc,vec3(1.,.5,.25),wa);gc=mix(gc,vec3(.25,.8,.65),mi);
 float gr=max(lr,8.);float g=(exp(-o/(gr*.42))*.42+exp(-o/(gr*1.7))*.2)*(1.-in_);
 vec3 lit=gc*g*mix(.8,1.,D);float ga=g*mix(.55,.35,D);
 gl_FragColor=vec4(col*in_+lit,in_+ga)*L;
}`
