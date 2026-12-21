// MazeWeb — red-cyan anaglyph 3D (left eye = red filter, right eye = cyan filter).
//
// The scene is drawn twice, from two eye positions a small distance apart (three.js StereoCamera,
// with off-axis frustums converging at camera.focus). The two images are then combined into one
// with a full-screen shader. Two ways of combining are offered:
//   'dubois' – Eric Dubois' least-squares red-cyan matrices: least ghosting, colours a little muted
//   'color'  – red channel from the left eye, green + blue from the right: brighter, more ghosting
import * as THREE from 'three';

const DUBOIS_L = [0.456100, -0.0400822, -0.0152161, 0.500484, -0.0378246, -0.0205971, 0.176381, -0.0157589, -0.00546856];
const DUBOIS_R = [-0.0434706, 0.378476, -0.0721527, -0.0879388, 0.73364, -0.112961, -0.00155529, -0.0184503, 1.2264];
const COLOR_L = [1, 0, 0, 0, 0, 0, 0, 0, 0];
const COLOR_R = [0, 0, 0, 0, 1, 0, 0, 0, 1];

export class AnaglyphRenderer {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {{ mode?: 'dubois'|'color', eyeSep?: number }} opts  eyeSep in scene units
   */
  constructor(renderer, { mode = 'dubois', eyeSep = 0.045 } = {}) {
    this.renderer = renderer;
    this.stereo = new THREE.StereoCamera();
    this.stereo.eyeSep = eyeSep;
    const rtOpts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, type: THREE.HalfFloatType, samples: 4 };
    this.rtL = new THREE.WebGLRenderTarget(2, 2, rtOpts);
    this.rtR = new THREE.WebGLRenderTarget(2, 2, rtOpts);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        mapLeft: { value: this.rtL.texture },
        mapRight: { value: this.rtR.texture },
        colorMatrixLeft: { value: new THREE.Matrix3() },
        colorMatrixRight: { value: new THREE.Matrix3() },
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D mapLeft; uniform sampler2D mapRight;
        uniform mat3 colorMatrixLeft; uniform mat3 colorMatrixRight;
        varying vec2 vUv;
        void main() {
          vec4 l = texture2D(mapLeft, vUv);
          vec4 r = texture2D(mapRight, vUv);
          vec3 c = clamp(colorMatrixLeft * l.rgb + colorMatrixRight * r.rgb, 0.0, 1.0);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
      depthTest: false, depthWrite: false,
    });
    this.quadScene = new THREE.Scene();
    this.quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material));
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.setMode(mode);
    const v = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.setSize(v.x, v.y);
  }

  setMode(mode) {
    this.mode = mode === 'color' ? 'color' : 'dubois';
    const [L, R] = this.mode === 'color' ? [COLOR_L, COLOR_R] : [DUBOIS_L, DUBOIS_R];
    this.material.uniforms.colorMatrixLeft.value.fromArray(L);
    this.material.uniforms.colorMatrixRight.value.fromArray(R);
  }

  /** width/height in drawing-buffer pixels */
  setSize(w, h) {
    this.rtL.setSize(w, h);
    this.rtR.setSize(w, h);
  }

  render(scene, camera) {
    const r = this.renderer;
    camera.updateMatrixWorld();
    this.stereo.update(camera);
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.rtL); r.clear(); r.render(scene, this.stereo.cameraL);
    r.setRenderTarget(this.rtR); r.clear(); r.render(scene, this.stereo.cameraR);
    r.setRenderTarget(prev);
    r.render(this.quadScene, this.quadCam);
  }

  dispose() {
    this.rtL.dispose(); this.rtR.dispose(); this.material.dispose();
  }
}
