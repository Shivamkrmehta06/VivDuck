#version 460 core
// The water behind the home page's words: a flat surface seen from just above
// it, its slope made of drifting noise and the rings around each duck. The
// slope bends what the water reflects: the sky, the low sun and the ducks.
#include <flutter/runtime_effect.glsl>
precision highp float;

uniform vec2 uSize;
uniform float uLine; // y of the horizon
uniform float uTime;
uniform float uDark;
uniform vec3 uFar; // the sky just above the water
uniform vec3 uHigh; // and higher up
// Each duck: x, y of its waterline, width (negative when facing right), alpha.
uniform vec4 uDuck0;
uniform vec4 uDuck1;
uniform vec4 uDuck2;
uniform vec4 uDuck3;
uniform sampler2D uPicture; // the duck, for its reflection

out vec4 fragColor;

// Where the waterline is in the duck's square picture.
const float WATERLINE = 0.79;

float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1130));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x * 7.13);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

float height(vec2 p) {
  float t = uTime;
  return noise(p * 0.9 + vec2(t * 0.22, t * 0.34)) +
         noise(p * vec2(1.7, 2.3) + vec2(-t * 0.31, t * 0.42) + 17.0) * 0.5 +
         noise(p * vec2(3.9, 5.1) + vec2(t * 0.5, t * 0.63) + 41.0) * 0.2;
}

// Rings spreading from a duck, flattened by the low view.
vec2 rings(vec2 at, vec4 duck) {
  float w = abs(duck.z);
  vec2 d = (at - duck.xy) * vec2(1.0, 4.6);
  float r = length(d) + 0.001;
  float away = max(r - w * 0.36, 0.0);
  float k = cos(away * 20.0 / w - uTime * 2.6) * exp(-away / (w * 1.1));
  return d / r * k * smoothstep(w * 0.25, w * 0.42, r) * duck.w;
}

vec4 reflection(vec2 at, vec2 slope, vec4 duck) {
  float w = abs(duck.z);
  float down = at.y - duck.y;
  if (w < 1.0 || down < 0.0) return vec4(0);
  // Further from the duck, the ripples pull its image about more.
  vec2 bent = vec2(at.x - duck.x + slope.x * (5.0 + down * 0.32),
                   down + slope.y * (1.0 + down * 0.16));
  vec2 uv = vec2(0.5 + bent.x / duck.z, WATERLINE - bent.y / (w * 0.72));
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > WATERLINE) return vec4(0);
  return texture(uPicture, uv) * duck.w * mix(0.62, 0.2, clamp(down / w, 0.0, 1.0));
}

void main() {
  vec2 at = FlutterFragCoord().xy;
  float t = clamp((at.y - uLine) / (uSize.y - uLine), 0.0, 1.0);
  float z = 1.0 / (t * 0.9 + 0.07);
  vec2 p = vec2((at.x - uSize.x * 0.5) / uSize.y * z * 5.0, z * 3.2);

  float e = 0.05;
  float h = height(p);
  vec2 slope = vec2(height(p + vec2(e, 0)) - h, height(p + vec2(0, e)) - h) / e;
  slope *= smoothstep(0.0, 0.3, t) * 0.75 + 0.12; // calmer far away
  slope += (rings(at, uDuck0) + rings(at, uDuck1) * 0.5 +
            rings(at, uDuck2) * 0.5 + rings(at, uDuck3) * 0.5) * 0.9;

  // Facing away it mirrors the sky; facing us it shows the depths.
  vec3 deep = mix(vec3(0.20, 0.55, 0.55), vec3(0.008, 0.085, 0.10), uDark);
  vec3 sky = mix(uFar, uHigh, clamp(t * 0.8 + slope.y * 0.5, 0.0, 1.0));
  float mirror = clamp(mix(0.92, 0.42, sqrt(t)) - slope.y * 0.34, 0.05, 1.0);
  vec3 color = mix(deep, sky + mix(vec3(0.02), vec3(0.01, 0.05, 0.055), uDark), mirror);

  // The sun's broken path towards us, under the duck.
  float off = (at.x - uDuck0.x + slope.x * 60.0) / (uSize.x * (0.07 + 0.08 * t));
  float path = exp(-off * off);
  float glint = smoothstep(0.35, 1.25, slope.y + 0.35 * slope.x);
  vec3 sun = mix(vec3(1.0, 0.93, 0.70), vec3(1.0, 0.76, 0.36), uDark);
  color += sun * path * (0.10 + glint * 0.55) * mix(0.55, 1.0, uDark);
  // Faint glimmers everywhere else, too weak to fight the words.
  color += vec3(0.35, 0.75, 0.72) * smoothstep(0.55, 1.5, slope.y) * 0.16 * t;

  vec4 duck = reflection(at, slope, uDuck0);
  duck += reflection(at, slope, uDuck1) * (1.0 - duck.a);
  duck += reflection(at, slope, uDuck2) * (1.0 - duck.a);
  duck += reflection(at, slope, uDuck3) * (1.0 - duck.a);
  color = color * (1.0 - duck.a) + duck.rgb;

  // Mist where the water meets the sky.
  color = mix(uFar, color, smoothstep(0.0, 0.16, t));
  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
