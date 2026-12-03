import { useEffect, useRef } from "react";
import type { IslandPreferences, ShaderStyle } from "./model";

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
    id: "iridescent",
    name: "流光溢彩",
    description: "低饱和液态珠光丝绸",
    fallback: "linear-gradient(135deg, #221d38, #4d3556, #254454)",
  },
  {
    id: "nebula",
    name: "星云流转",
    description: "深空霓虹与琥珀星云",
    fallback: "linear-gradient(135deg, #1d1b4b, #9333ea, #f59e0b)",
  },
  {
    id: "prism",
    name: "霓虹棱镜",
    description: "折射光谱扫过胶囊表面",
    fallback: "linear-gradient(135deg, #ec4899, #6366f1, #06b6d4)",
  },
  {
    id: "ocean",
    name: "深海潮汐",
    description: "水波折射与冷光涟漪",
    fallback: "linear-gradient(135deg, #0f2c59, #0891b2, #34d399)",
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
  iridescent: `precision mediump float;
uniform vec2 resolution; uniform float time; uniform float light;
void main(){
 vec2 uv=(gl_FragCoord.xy-.5*resolution)/min(resolution.x,resolution.y);
 float t=time*.18;
 vec2 p=uv;
 for(int i=1;i<5;i++){
  float k=float(i);
  p+=.18/k*vec2(sin(p.y*k*1.8+t+k*.7),cos(p.x*k*1.6-t*.8));
 }
 float w1=.5+.5*sin(p.x*1.7+p.y*1.4+t*.5);
 float w2=.5+.5*cos(p.y*2.1-p.x*1.5-t*.4);
 float sheen=pow(.5+.5*sin(p.x*2.6-p.y*2.2+t*.85),3.5);
 vec3 base=vec3(.07,.08,.14);
 vec3 indigo=vec3(.18,.22,.40);
 vec3 rose=vec3(.38,.20,.34);
 vec3 pearl=vec3(.15,.34,.38);
 vec3 darkCol=mix(base,indigo,w1*.75+.15);
 darkCol=mix(darkCol,rose,w2*.48);
 darkCol=mix(darkCol,pearl,smoothstep(.25,.9,w1*(1.-w2)*1.6)*.55);
 darkCol+=vec3(.16,.15,.22)*sheen*.55;
 vec3 lightCol=mix(vec3(.92,.93,.96),darkCol*.55+vec3(.44),0.68)+sheen*.06;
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
  const preset =
    shaderPresetOptions.find((item) => item.id === preferences.shaderStyle) ??
    shaderPresetOptions[0];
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
    </div>
  );
}
