import { Color, ShaderMaterial } from "three";

export const globePalettes = {
  light: { base: "#115ac7", accent: "#00b2ef", highlight: "#ffffff", opacity: 1 },
  dark: { base: "#438bfc", accent: "#45c5ed", highlight: "#bfe5ff", opacity: 0.93 }
};

export function networkMaterial(points: boolean) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
    uniforms: {
      base: { value: new Color() }, accent: { value: new Color() }, highlight: { value: new Color() },
      opacity: { value: 1 }, pixelRatio: { value: 1 }
    },
    defines: points ? { SPRITES: 1 } : {},
    vertexShader: `
      uniform float pixelRatio;
      attribute float strength, tint, diameter;
      varying float vAlpha, vTint, vHub, vSize;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.);
        float depth = smoothstep(-1., 1., view.z + cameraPosition.z);
        vTint = tint;
        vAlpha = strength * mix(.24, 1., depth);
        gl_Position = projectionMatrix * view;
        #ifdef SPRITES
          vAlpha = strength * mix(.4, 1., depth);
          vHub = step(4.5, diameter);
          vSize = min(9., diameter * (0.66 + 0.48 * depth)) * pixelRatio;
          gl_PointSize = vSize * mix(1., 5., vHub) + 2.;
        #endif
      }
    `,
    fragmentShader: `
      uniform vec3 base, accent, highlight;
      uniform float opacity;
      varying float vAlpha, vTint, vHub, vSize;
      void main() {
        vec3 color = mix(base, accent, min(1., vTint));
        color = mix(color, highlight, max(0., vTint - 1.));
        float alpha = vAlpha * opacity;
        #ifdef SPRITES
          float radius = length(gl_PointCoord - 0.5) * (vSize * mix(1., 5., vHub) + 2.);
          float core = 1. - smoothstep(vSize * .5 - .65, vSize * .5 + .65, radius);
          float halo = vHub * exp(-1.45 * radius * radius / max(1., vSize * vSize));
          color = mix(color, vec3(.08,.84,1.), (1. - core) * vHub);
          alpha *= max(core, .82 * halo);
        #endif
        gl_FragColor = vec4(color, alpha);
        #include <colorspace_fragment>
      }
    `
  });
}
