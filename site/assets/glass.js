/*
 * The piece of glass on the home page's board. It bends the picture under it the way a thick, clear
 * slab with rounded edges does: the middle is nearly flat, the edge turns the light so far that it
 * shows what is beside it, and each color bends a little differently. It glides in once, then
 * follows the pointer. Nothing is drawn while it rests. Without WebGL, or under reduced motion, the
 * page keeps the plain picture, or a glass that only moves when it is moved.
 */
(function () {
  "use strict";

  const stage = document.querySelector("[data-glass]");
  if (!stage) return;
  const canvas = stage.querySelector("canvas");
  const picture = stage.querySelector("img");
  if (!canvas || !picture) return;
  const context = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true });
  if (!context) return;
  const calm = globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const VERTEX = "attribute vec2 at;void main(){gl_Position=vec4(at,0.0,1.0);}";
  const FRAGMENT = `
precision highp float;
uniform sampler2D board;
uniform vec2 size;      // the canvas, in its own pixels
uniform vec4 frame;     // where the picture sits in it: left, top, width, height
uniform vec2 center;    // the glass
uniform vec2 extent;    // half its width and height
uniform float shown;
const float SPREAD = 0.030;

// Distance to a rounded slab whose corners ease into its sides.
float slab(vec2 p, vec2 e) {
  float r = min(e.x, e.y);
  vec2 q = abs(p) - e + r;
  vec2 m = max(q, 0.0);
  float corner = pow(pow(m.x, 2.12) + pow(m.y, 2.12), 1.0 / 2.12);
  return corner + min(max(q.x, q.y), 0.0) - r;
}
vec2 outward(vec2 p, vec2 e) {
  vec2 s = vec2(1.0, 0.0);
  vec2 g = vec2(slab(p + s.xy, e) - slab(p - s.xy, e), slab(p + s.yx, e) - slab(p - s.yx, e));
  return g / max(length(g), 0.0001);
}
vec3 seen(vec2 at) {
  vec2 uv = (at - frame.xy) / frame.zw;
  vec3 paper = vec3(1.0);
  vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  return mix(paper, texture2D(board, clamp(uv, 0.0, 1.0)).rgb, inside.x * inside.y);
}
void main() {
  vec2 at = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec2 p = at - center;
  float girth = min(extent.x, extent.y);
  float d = slab(p, extent);
  if (d > 0.0) {
    // The shadow: soft, below, and lighter near the edge, where the glass gathers the light.
    float below = slab(p - vec2(0.0, girth * 0.22), extent * 0.97);
    float shade = 0.20 * smoothstep(girth * 0.62, -girth * 0.25, below);
    float ring = 1.0 - smoothstep(0.0, 1.4, d);
    gl_FragColor = vec4(vec3(0.0), shade * (1.0 - ring)) * shown;
    return;
  }
  vec2 out2 = outward(p, extent);
  float bevel = girth * 0.56;
  float t = clamp(-d / bevel, 0.0, 1.0);
  // A rounded edge: steep at the rim, flat toward the middle.
  float slope = (1.0 - t) / sqrt(max(1.0 - (1.0 - t) * (1.0 - t), 0.02));
  float bend = min(slope, 2.6) * 0.25 * pow(1.0 - t, 1.25) * girth;
  vec2 zoom = p * -0.14 * smoothstep(0.0, 0.9, t);
  vec3 color = vec3(0.0);
  vec3 weight = vec3(0.0);
  // Sixteen steps across the colors, started at a different one for each pixel, so no band shows.
  float start = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  for (int i = 0; i < 16; i++) {
    float w = (float(i) + start) / 16.0;
    vec3 tint = clamp(vec3(1.5 - 4.0 * abs(w - 0.18), 1.5 - 4.0 * abs(w - 0.5), 1.5 - 4.0 * abs(w - 0.82)), 0.0, 1.0);
    vec2 from = at - out2 * bend * (1.0 + (w - 0.5) * 2.0 * SPREAD * (1.0 + 2.0 * (1.0 - t))) + zoom;
    color += seen(from) * tint;
    weight += tint;
  }
  color /= weight;
  // Light: a clear body, a lit rim above and a softer one below, and a faint sheen across the top.
  float rim = 1.0 - smoothstep(0.0, max(1.6, girth * 0.018), -d);
  float upper = clamp(dot(out2, normalize(vec2(-0.45, -1.0))), 0.0, 1.0);
  float lower = clamp(dot(out2, normalize(vec2(0.45, 1.0))), 0.0, 1.0);
  color = mix(color, vec3(1.0), 0.05 + 0.10 * (1.0 - t) * upper);
  color = mix(color, vec3(1.0), rim * (0.35 + 0.65 * max(pow(upper, 2.0), 0.7 * pow(lower, 3.0))));
  color *= 1.0 - 0.16 * (1.0 - t) * (1.0 - t) * lower * (1.0 - rim);
  color *= 1.0 - 0.10 * rim * (1.0 - upper) * (1.0 - lower);
  float edge = clamp(-d, 0.0, 1.0);
  gl_FragColor = vec4(color * edge, edge) * shown;
}`;

  function part(kind, source) {
    const shader = context.createShader(kind);
    context.shaderSource(shader, source);
    context.compileShader(shader);
    return context.getShaderParameter(shader, context.COMPILE_STATUS) ? shader : null;
  }

  const vertex = part(context.VERTEX_SHADER, VERTEX);
  const fragment = part(context.FRAGMENT_SHADER, FRAGMENT);
  if (!vertex || !fragment) return;
  const program = context.createProgram();
  context.attachShader(program, vertex);
  context.attachShader(program, fragment);
  context.linkProgram(program);
  if (!context.getProgramParameter(program, context.LINK_STATUS)) return;
  context.useProgram(program);
  context.bindBuffer(context.ARRAY_BUFFER, context.createBuffer());
  context.bufferData(
    context.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    context.STATIC_DRAW,
  );
  const at = context.getAttribLocation(program, "at");
  context.enableVertexAttribArray(at);
  context.vertexAttribPointer(at, 2, context.FLOAT, false, 0, 0);
  const place = {};
  ["size", "frame", "center", "extent", "shown"].forEach(function (name) {
    place[name] = context.getUniformLocation(program, name);
  });

  /* The glass's place is a share of the picture, so it survives a resize. */
  const rest = { x: 0.355, y: 0.345 };
  const spot = { x: calm ? rest.x : -0.2, y: calm ? rest.y : 0.62, vx: 0, vy: 0 };
  let goal = { x: rest.x, y: rest.y };
  let shown = calm ? 1 : 0;
  let running = false;
  let last = 0;
  let near = false;

  function draw() {
    const box = canvas.getBoundingClientRect();
    const inner = picture.getBoundingClientRect();
    const scale = Math.min(globalThis.devicePixelRatio || 1, 2);
    const width = Math.round(box.width * scale);
    const height = Math.round(box.height * scale);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      context.viewport(0, 0, width, height);
    }
    const left = (inner.left - box.left) * scale;
    const top = (inner.top - box.top) * scale;
    const wide = inner.width * scale;
    const tall = inner.height * scale;
    // It stretches along the way it moves, and settles back, as a drop does.
    const speed = Math.min(Math.hypot(spot.vx, spot.vy) * 0.16, 0.22);
    const along = Math.abs(spot.vx) >= Math.abs(spot.vy) ? 1 : -1;
    const half = Math.max(wide * 0.112, 74 * scale);
    context.uniform2f(place.size, width, height);
    context.uniform4f(place.frame, left, top, wide, tall);
    context.uniform2f(place.center, left + spot.x * wide, top + spot.y * tall);
    context.uniform2f(place.extent, half * (1 + along * speed), half * 0.6 * (1 - along * speed));
    context.uniform1f(place.shown, shown);
    context.drawArrays(context.TRIANGLES, 0, 3);
  }

  function step(now) {
    const seconds = Math.min((now - last) / 1000, 0.032);
    last = now;
    // A soft spring, a little under critical, so it arrives with the smallest overshoot.
    const stiff = near ? 190 : 34;
    const damp = near ? 23 : 9.6;
    spot.vx += ((goal.x - spot.x) * stiff - spot.vx * damp) * seconds;
    spot.vy += ((goal.y - spot.y) * stiff - spot.vy * damp) * seconds;
    spot.x += spot.vx * seconds;
    spot.y += spot.vy * seconds;
    shown = Math.min(1, shown + seconds * 2.4);
    draw();
    const still = Math.abs(spot.vx) + Math.abs(spot.vy) < 0.0004 &&
      Math.abs(goal.x - spot.x) + Math.abs(goal.y - spot.y) < 0.0004 && shown === 1;
    if (still) {
      running = false;
      return;
    }
    globalThis.requestAnimationFrame(step);
  }

  function run() {
    if (calm && !near) {
      spot.x = goal.x;
      spot.y = goal.y;
      draw();
      return;
    }
    if (running) return;
    running = true;
    last = performance.now();
    globalThis.requestAnimationFrame(step);
  }

  function follow(event) {
    const box = picture.getBoundingClientRect();
    near = true;
    goal = {
      x: Math.min(Math.max((event.clientX - box.left) / box.width, 0.02), 0.98),
      y: Math.min(Math.max((event.clientY - box.top) / box.height, 0.02), 0.98),
    };
    run();
  }

  function start() {
    context.bindTexture(context.TEXTURE_2D, context.createTexture());
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
    context.texParameteri(
      context.TEXTURE_2D,
      context.TEXTURE_MIN_FILTER,
      context.LINEAR_MIPMAP_LINEAR,
    );
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
    context.texImage2D(
      context.TEXTURE_2D,
      0,
      context.RGB,
      context.RGB,
      context.UNSIGNED_BYTE,
      picture,
    );
    context.generateMipmap(context.TEXTURE_2D);
    stage.setAttribute("data-ready", "");
    stage.addEventListener("pointermove", follow);
    stage.addEventListener("pointerdown", follow);
    stage.addEventListener("pointerleave", function () {
      near = false;
      goal = { x: rest.x, y: rest.y };
      run();
    });
    globalThis.addEventListener("resize", run);
    // It glides in the first time the board is on screen, once.
    const watch = new IntersectionObserver(function (entries) {
      if (
        !entries.some(function (entry) {
          return entry.isIntersecting;
        })
      ) return;
      watch.disconnect();
      run();
    }, { threshold: 0.3 });
    watch.observe(stage);
  }

  canvas.addEventListener("webglcontextlost", function () {
    canvas.hidden = true;
    stage.removeAttribute("data-ready");
  });
  if (picture.complete && picture.naturalWidth > 0) start();
  else picture.addEventListener("load", start, { once: true });
})();
