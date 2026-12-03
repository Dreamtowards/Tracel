import { useEffect, useId, useRef } from "react";
import type { GlassTexture, IslandPreferences, ShaderStyle } from "./model";

export const glassTextureOptions: readonly {
  id: GlassTexture;
  name: string;
  description: string;
}[] = [
  { id: "frosted", name: "经典磨砂", description: "均衡通透与柔和漫反射" },
  { id: "crystal", name: "通透琉璃", description: "清澈高透与锐利边缘折射" },
  { id: "matte", name: "哑光雾面", description: "细腻雾感与柔顺漫射" },
  { id: "acrylic", name: "亚克力", description: "微粒噪点肌理与立体高光" },
];

export const shaderPresetOptions: readonly {
  id: ShaderStyle;
  name: string;
  description: string;
  fallback: string;
}[] = [
  {
    id: "aurora",
    name: "极光流韵",
    description: "青碧与暮紫丝绸波纹",
    fallback: "linear-gradient(135deg, #213e55, #4e384c, #285052)",
  },
  {
    id: "silk",
    name: "液态丝缎",
    description: "低干扰黑曜石金属折光",
    fallback: "linear-gradient(135deg, #13151b, #2c313d, #191c24)",
  },
  {
    id: "ember",
    name: "琥珀暮光",
    description: "暖调焦糖与暮玫瑰微光",
    fallback: "linear-gradient(135deg, #2a1419, #6b2d2f, #9c5b2e)",
  },
  {
    id: "forest",
    name: "森影萤火",
    description: "深翠林荫与呼吸暖光斑",
    fallback: "linear-gradient(135deg, #0d221c, #194537, #5c6a3a)",
  },
  {
    id: "ocean",
    name: "深海潮汐",
    description: "静谧海蓝水波折射涟漪",
    fallback: "linear-gradient(135deg, #0f2c59, #0891b2, #34d399)",
  },
  {
    id: "nebula",
    name: "星云流转",
    description: "深空星云与柔和流光",
    fallback: "linear-gradient(135deg, #1d1b4b, #61246b, #236d7a)",
  },
  {
    id: "prism",
    name: "霓虹棱镜",
    description: "斜向折射微光棱镜带",
    fallback: "linear-gradient(135deg, #4b2d56, #35477d, #245c6e)",
  },
  {
    id: "starfield",
    name: "静谧星尘",
    description: "夜幕渐变与缓动星点",
    fallback: "linear-gradient(135deg, #0a0e1a, #172038, #1f2a44)",
  },
];

const vertex = `attribute vec2 a; void main(){gl_Position=vec4(a,0.,1.);}`;

const fragments: Record<ShaderStyle, string> = {
  aurora: `precision mediump float;
uniform vec2 resolution; uniform float time; uniform float light;
void main(){
 vec2 p=(gl_FragCoord.xy-.5*resolution)/min(resolution.x,resolution.y);
 float t=time*.15;
 for(int i=1;i<5;i++){float k=float(i);p+=.13/k*vec2(sin(p.y*k*2.3+t),cos(p.x*k*2.1-t));}
 float a=.5+.5*sin(p.x*2.+p.y*1.8+t),b=.5+.5*cos(p.y*2.8-p.x+t*.6);
 vec3 color=mix(vec3(.13,.24,.39),vec3(.39,.27,.36),a);
 color=mix(color,vec3(.20,.43,.43),b*.6);
 color=mix(color,color*.45+vec3(.53),light);
 gl_FragColor=vec4(color,1.);
}`,
  silk: `precision mediump float;
uniform vec2 resolution; uniform float time; uniform float light;
void main(){
 vec2 uv=gl_FragCoord.xy/max(resolution,vec2(1.));
 vec2 p=(gl_FragCoord.xy-.5*resolution)/min(resolution.x,resolution.y);
 float t=time*.20;
 float fold1=sin(p.x*2.4+p.y*1.7+sin(p.y*2.2-t*.7)*.9+t*.4);
 float fold2=cos(p.x*1.8-p.y*2.6+cos(p.x*2.1+t*.5)*.8-t*.35);
 float sheen=smoothstep(.1,.95,.5+.5*(fold1*.65+fold2*.35));
 float rim=pow(max(0.,fold1*fold2),2.2);
 vec3 darkCol=mix(vec3(.05,.055,.075),vec3(.18,.20,.26),sheen);
 darkCol+=vec3(.14,.16,.21)*rim;
 darkCol+=vec3(.02,.03,.05)*uv.x;
 vec3 lightCol=mix(vec3(.88,.90,.93),vec3(.98,.985,1.),sheen)-rim*.05;
 gl_FragColor=vec4(mix(darkCol,lightCol,light),1.);
}`,
  ember: `precision mediump float;
uniform vec2 resolution; uniform float time; uniform float light;
void main(){
 vec2 uv=gl_FragCoord.xy/max(resolution,vec2(1.));
 vec2 p=(gl_FragCoord.xy-.5*resolution)/min(resolution.x,resolution.y);
 float t=time*.18;
 for(int i=1;i<4;i++){
  float k=float(i);
  p+=.14/k*vec2(cos(p.y*k*1.9+t),sin(p.x*k*1.7-t*.8));
 }
 float heat=.5+.5*sin(p.x*1.6-p.y*1.4+t*.5);
 float horizon=smoothstep(1.15,-.1,uv.y+.15*sin(p.x*2.+t));
 vec3 darkCol=mix(vec3(.08,.045,.06),vec3(.36,.14,.15),horizon*.82);
 darkCol=mix(darkCol,vec3(.62,.34,.15),heat*horizon*.65);
 darkCol+=vec3(.18,.11,.05)*pow(heat,3.);
 vec3 lightCol=mix(vec3(.96,.92,.90),vec3(.99,.87,.78),heat*.75+horizon*.2);
 gl_FragColor=vec4(mix(darkCol,lightCol,light),1.);
}`,
  forest: `precision mediump float;
uniform vec2 resolution; uniform float time; uniform float light;
void main(){
 vec2 p=(gl_FragCoord.xy-.5*resolution)/min(resolution.x,resolution.y);
 float t=time*.22;
 float canopy=.5+.5*sin(p.x*1.8+cos(p.y*2.2+t*.4));
 vec3 darkCol=mix(vec3(.035,.095,.075),vec3(.08,.24,.18),canopy*.85);
 float bokeh=0.;
 for(int i=0;i<3;i++){
  float k=float(i)+1.;
  vec2 c=vec2(sin(t*(.38+.11*k)+k*2.1)*1.1,cos(t*(.31+.09*k)+k*1.7)*.38);
  float d=length(p-c);
  float pulse=.55+.45*sin(t*(.9+.2*k)+k);
  bokeh+=smoothstep(.55,.0,d)*pulse*.35;
 }
 darkCol+=vec3(.24,.42,.20)*bokeh+vec3(.38,.36,.16)*bokeh*.55;
 vec3 lightCol=mix(vec3(.90,.95,.92),vec3(.82,.91,.83),canopy*.6)+vec3(.12,.11,.03)*bokeh;
 gl_FragColor=vec4(mix(darkCol,lightCol,light),1.);
}`,
  ocean: `precision mediump float;
uniform vec2 resolution; uniform float time; uniform float light;
void main(){
 vec2 p=(gl_FragCoord.xy-.5*resolution)/min(resolution.x,resolution.y);
 float t=time*.26;
 float a=sin(p.x*3.4+t+cos(p.y*2.8-t*.7));
 float b=cos(p.y*3.9-t*.8+sin(p.x*3.1+t*.6));
 float caustic=pow(.5+.5*sin((a+b)*2.2),2.4);
 float depth=.5+.5*sin(p.x*1.6-p.y*1.8+t*.3);
 vec3 deep=vec3(.05,.15,.32);
 vec3 mid=vec3(.06,.45,.58);
 vec3 mint=vec3(.24,.82,.72);
 vec3 darkCol=mix(deep,mid,depth*.85+.15);
 darkCol=mix(darkCol,mint,caustic*.68);
 vec3 lightCol=mix(vec3(.91,.96,.98),darkCol*.55+vec3(.44),0.75);
 gl_FragColor=vec4(mix(darkCol,lightCol,light),1.);
}`,
  nebula: `precision mediump float;
uniform vec2 resolution; uniform float time; uniform float light;
void main(){
 vec2 p=(gl_FragCoord.xy-.5*resolution)/min(resolution.x,resolution.y);
 float t=time*.19;
 vec2 q=vec2(sin(p.y*2.2+t),cos(p.x*2.0-t*.7));
 vec2 r=vec2(cos(p.x*3.1+q.y*2.1-t*.8),sin(p.y*2.9-q.x*1.8+t*.9));
 float f=.5+.5*sin(p.x*1.8+r.x*2.1+t*.4);
 float g=.5+.5*cos(p.y*2.3-r.y*1.9-t*.5);
 float glow=smoothstep(.2,.95,f*g*1.3);
 vec3 c1=vec3(.07,.06,.17);
 vec3 c2=vec3(.38,.14,.42);
 vec3 c3=vec3(.10,.44,.52);
 vec3 c4=vec3(.68,.42,.20);
 vec3 darkCol=mix(c1,c2,f*.85);
 darkCol=mix(darkCol,c3,g*.62);
 darkCol+=c4*pow(glow,2.4)*.42;
 vec3 lightCol=mix(vec3(.93,.93,.97),darkCol*.55+vec3(.44),0.72);
 gl_FragColor=vec4(mix(darkCol,lightCol,light),1.);
}`,
  prism: `precision mediump float;
uniform vec2 resolution; uniform float time; uniform float light;
void main(){
 vec2 uv=gl_FragCoord.xy/max(resolution,vec2(1.));
 float t=time*.24;
 float diag=uv.x*1.4-uv.y*.85;
 float wave=sin(diag*4.6-t+sin(uv.y*4.0+t*.6)*.7);
 float wave2=cos((uv.x*.9+uv.y*1.3)*3.9+t*.75);
 float idx=diag*2.1+wave*.4+wave2*.3+t*.3;
 vec3 band=.42+.24*cos(idx+vec3(.2,1.9,3.7));
 float ribbon=smoothstep(-.2,.88,wave*wave2+.35);
 vec3 darkCol=mix(vec3(.07,.08,.13),band*.78,ribbon*.72+.18);
 darkCol+=vec3(.10,.13,.19)*pow(max(0.,wave),4.);
 vec3 lightCol=mix(vec3(.94,.95,.98),band*.55+vec3(.45),0.72);
 gl_FragColor=vec4(mix(darkCol,lightCol,light),1.);
}`,
  starfield: `precision mediump float;
uniform vec2 resolution; uniform float time; uniform float light;
float hash21(vec2 p){
 p=fract(p*vec2(123.34,456.21));
 p+=dot(p,p+45.32);
 return fract(p.x*p.y);
}
void main(){
 vec2 uv=gl_FragCoord.xy/max(resolution,vec2(1.));
 vec2 p=(gl_FragCoord.xy-.5*resolution)/min(resolution.x,resolution.y);
 float t=time*.18;
 vec3 sky=mix(vec3(.045,.06,.11),vec3(.10,.14,.24),uv.y*.8+.1*sin(p.x*1.5+t));
 float stars=0.;
 for(int i=0;i<2;i++){
  float layer=float(i)+1.;
  vec2 st=p*(5.5+layer*3.5)+vec2(t*(.18+.08*layer),t*.04*layer);
  vec2 id=floor(st);
  vec2 gv=fract(st)-.5;
  float rnd=hash21(id+layer*19.1);
  if(rnd>.62){
   vec2 offs=vec2(fract(rnd*17.3)-.5,fract(rnd*31.7)-.5)*.58;
   float d=length(gv-offs);
   float twinkle=.55+.45*sin(time*(1.4+rnd*2.2)+rnd*6.28);
   float size=.09+.07*fract(rnd*7.1);
   stars+=smoothstep(size,0.,d)*twinkle*(.55+.45/layer);
  }
 }
 vec3 darkCol=sky+vec3(.78,.86,1.)*stars*.65;
 vec3 lightCol=mix(vec3(.91,.94,.98),vec3(.84,.89,.97),uv.y)-vec3(.16,.20,.30)*stars*.45;
 gl_FragColor=vec4(mix(darkCol,lightCol,light),1.);
}`,
};

export function ShaderCanvas({
  light,
  styleId = "aurora",
  scale = 1,
  thumbnail = false,
  className = "island-shader",
}: {
  light: boolean;
  styleId?: ShaderStyle;
  scale?: number;
  thumbnail?: boolean;
  className?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    const gl = node.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      powerPreference: "low-power",
    });
    if (!gl) return;
    const compile = (kind: number, source: string) => {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    };
    const vs = compile(gl.VERTEX_SHADER, vertex),
      fs = compile(gl.FRAGMENT_SHADER, fragments[styleId] ?? fragments.aurora);
    const program = gl.createProgram();
    if (!vs || !fs || !program) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteProgram(program);
      return;
    }
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const attribute = gl.getAttribLocation(program, "a");
    gl.enableVertexAttribArray(attribute);
    gl.vertexAttribPointer(attribute, 2, gl.FLOAT, false, 0, 0);
    const resolution = gl.getUniformLocation(program, "resolution"),
      time = gl.getUniformLocation(program, "time");
    gl.uniform1f(gl.getUniformLocation(program, "light"), light ? 1 : 0);
    let raf = 0,
      previous = -Infinity,
      stopped = false;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const interval = thumbnail ? 1000 / 16 : 1000 / 24;
    const draw = (now: number) => {
      if (stopped || gl.isContextLost()) return;
      if (now - previous >= interval) {
        previous = now;
        const ratio = thumbnail
          ? 1
          : Math.min(devicePixelRatio * Math.max(1, scale), 2);
        const w = Math.max(1, Math.round(node.clientWidth * ratio)),
          h = Math.max(1, Math.round(node.clientHeight * ratio));
        if (node.width !== w || node.height !== h) {
          node.width = w;
          node.height = h;
        }
        gl.viewport(0, 0, w, h);
        gl.uniform2f(resolution, w, h);
        gl.uniform1f(time, reduced.matches ? 0 : now / 1000);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      if (!reduced.matches && !document.hidden)
        raf = requestAnimationFrame(draw);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      previous = -Infinity;
      if (!document.hidden) raf = requestAnimationFrame(draw);
    };
    const observer = new ResizeObserver(start);
    observer.observe(node);
    document.addEventListener("visibilitychange", start);
    reduced.addEventListener("change", start);
    const lost = (event: Event) => {
      event.preventDefault();
      cancelAnimationFrame(raf);
    };
    node.addEventListener("webglcontextlost", lost);
    start();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener("visibilitychange", start);
      reduced.removeEventListener("change", start);
      node.removeEventListener("webglcontextlost", lost);
      gl.deleteBuffer(buffer);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteProgram(program);
    };
  }, [light, styleId, scale, thumbnail]);
  return <canvas ref={canvas} className={className} aria-hidden="true" />;
}

export default function IslandBackdrop({
  preferences,
}: {
  preferences: IslandPreferences;
}) {
  const grainId = `island-grain-${useId().replace(/:/g, "")}`;
  const preset =
    shaderPresetOptions.find((item) => item.id === preferences.shaderStyle) ??
    shaderPresetOptions[0];
  const showGrain =
    preferences.glass &&
    (preferences.glassTexture === "matte" ||
      preferences.glassTexture === "acrylic");
  return (
    <div className="island-effects" aria-hidden="true">
      {preferences.shader && (
        <div
          className="island-shader-layer"
          data-shader-style={preset.id}
          style={{
            filter: `blur(${preferences.shaderBlur}px)`,
            background: preset.fallback,
          }}
        >
          <ShaderCanvas
            light={preferences.theme === "cream"}
            styleId={preset.id}
            scale={preferences.scale / 100}
          />
        </div>
      )}
      {(preferences.glass || preferences.shader) && (
        <div
          className="island-glass-overlay"
          style={{ backdropFilter: `blur(${preferences.overlayBlur}px)` }}
        />
      )}
      {showGrain && (
        <svg className="island-glass-grain" aria-hidden="true">
          <filter id={grainId}>
            <feTurbulence
              type="fractalNoise"
              baseFrequency={preferences.glassTexture === "acrylic" ? "0.85" : "0.65"}
              numOctaves="3"
              stitchTiles="stitch"
            />
          </filter>
          <rect width="100%" height="100%" filter={`url(#${grainId})`} />
        </svg>
      )}
    </div>
  );
}
