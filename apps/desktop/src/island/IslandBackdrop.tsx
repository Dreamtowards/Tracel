import { useEffect, useRef } from "react";
import type { IslandPreferences } from "./model";

const vertex = `attribute vec2 a; void main(){gl_Position=vec4(a,0.,1.);}`;
const fragment = `precision mediump float;
uniform vec2 resolution; uniform float time; uniform float light;
void main(){
 vec2 p=(gl_FragCoord.xy-.5*resolution)/min(resolution.x,resolution.y);
 float t=time*.13;
 for(int i=1;i<5;i++){float k=float(i);p+=.13/k*vec2(sin(p.y*k*2.3+t),cos(p.x*k*2.1-t));}
 float a=.5+.5*sin(p.x*2.+p.y*1.8+t),b=.5+.5*cos(p.y*2.8-p.x+t*.6);
 vec3 color=mix(vec3(.13,.24,.39),vec3(.39,.27,.36),a);
 color=mix(color,vec3(.20,.43,.43),b*.6);
 color=mix(color,color*.45+vec3(.53),light);
 gl_FragColor=vec4(color,1.);
}`;

function Shader({ light }: { light: boolean }) {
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
      fs = compile(gl.FRAGMENT_SHADER, fragment);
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
    const draw = (now: number) => {
      if (stopped || gl.isContextLost()) return;
      if (now - previous >= 1000 / 24) {
        previous = now;
        const ratio = Math.min(devicePixelRatio, 1.5);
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
  }, [light]);
  return <canvas ref={canvas} className="island-shader" aria-hidden="true" />;
}

export default function IslandBackdrop({
  preferences,
}: {
  preferences: IslandPreferences;
}) {
  return (
    <div className="island-effects" aria-hidden="true">
      {preferences.shader && (
        <div
          className="island-shader-layer"
          style={{ filter: `blur(${preferences.shaderBlur}px)` }}
        >
          <Shader light={preferences.theme === "cream"} />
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
