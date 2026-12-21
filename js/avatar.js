// MazeWeb — a walking person for the third-person and top-down views.
//
// The figure is built in metres (1.75 m tall) and scaled to the maze. The legs are driven by
// inverse kinematics: a foot on the ground stays planted while the body moves over it (it rolls
// from heel to toe), so the feet do not slide. Stride length and cadence follow the real speed,
// blending from a walk at low speed to a jog at MazeWalker's usual speed. Hips bob, sway and
// twist, shoulders counter-rotate, arms swing with bent elbows, the head stays level, and the
// body leans into turns.
import * as THREE from 'three';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const minJerk = (s) => s * s * s * (10 - 15 * s + 6 * s * s);
const frac = (x) => ((x % 1) + 1) % 1;

const HEIGHT_M = 1.75;
const THIGH = 0.44, SHIN = 0.43, LEG = THIGH + SHIN;
const ANKLE_H = 0.075;          // ankle above the ground with the foot flat
const HEEL_BACK = 0.06;         // heel contact point behind the ankle
const BALL_FWD = 0.15;          // ball of the foot in front of the ankle

/** rotate a foot-relative vector (dz, dy) by pitch th (positive = toes down) */
const rot = (th, dz, dy) => [dz * Math.cos(th) + dy * Math.sin(th), -dz * Math.sin(th) + dy * Math.cos(th)];

/**
 * Builds a person about `height` maze units tall whose feet stand at y = 0 of the returned group.
 * The group faces +x (the walker's yaw 0). Call update(dt, { speed, turn }) every frame with the
 * real ground speed (maze units/s, negative = walking backwards) and turn rate (rad/s).
 */
export function makeAvatar({ shirt = 0x2f6fd0, trousers = 0x2b3445, skin = 0xe0b48f, hair = 0x3a2a20, shoes = 0x1c1c1c, height = 1.15 } = {}) {
  const K = height / HEIGHT_M;
  const g = new THREE.Group();
  const lean = new THREE.Group();          // leaning into turns (about the forward axis)
  g.add(lean);
  const root = new THREE.Group();          // model space: metres, front = +z, up = +y
  root.scale.setScalar(K);
  root.rotation.y = Math.PI / 2;           // turn the model's front (+z) to face +x
  lean.add(root);

  const mats = {};
  const mat = (c) => (mats[c] ||= new THREE.MeshLambertMaterial({ color: c }));
  const mesh = (geo, color, parent, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat(color));
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const ball = (r, color, parent, x, y, z) => mesh(new THREE.SphereGeometry(r, 14, 10), color, parent, x, y, z);
  /** a limb segment hanging down from a joint pivot, tapering from r1 to r2 */
  const segment = (parent, len, r1, r2, color, x = 0, y = 0, z = 0) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    parent.add(pivot);
    mesh(new THREE.CylinderGeometry(r1, r2, len, 14), color, pivot, 0, -len / 2, 0);
    ball(r1, color, pivot, 0, 0, 0);
    return pivot;
  };
  const lathe = (pts, color, parent, y, depth) => {
    const m = mesh(new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), 20), color, parent, 0, y, 0);
    m.scale.z = depth;
    return m;
  };

  // ---- body
  const hips = new THREE.Group();          // moves with the bob and sway
  root.add(hips);
  const pelvis = new THREE.Group();        // twists with the stride
  hips.add(pelvis);
  lathe([[0.001, -0.13], [0.11, -0.12], [0.15, -0.05], [0.155, 0.04], [0.145, 0.12], [0.001, 0.12]], trousers, pelvis, 0, 0.68);
  const spine = new THREE.Group();
  spine.position.y = 0.06;
  hips.add(spine);
  lathe([[0.001, 0], [0.14, 0.0], [0.15, 0.1], [0.165, 0.26], [0.175, 0.36], [0.16, 0.43], [0.11, 0.49], [0.05, 0.51], [0.001, 0.51]], shirt, spine, 0, 0.62);
  mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.1, 12), skin, spine, 0, 0.53, 0);
  const head = new THREE.Group();
  head.position.y = 0.56;
  spine.add(head);
  const skull = ball(0.1, skin, head, 0, 0.1, 0.005);
  skull.scale.set(0.9, 1.1, 1);
  const hairCap = mesh(new THREE.SphereGeometry(0.104, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, head, 0, 0.115, -0.006);
  hairCap.scale.set(0.93, 1.08, 1.03);
  hairCap.rotation.x = -0.25;
  ball(0.016, skin, head, 0, 0.085, 0.1);                       // nose
  ball(0.011, 0x222222, head, 0.033, 0.115, 0.088);              // eyes
  ball(0.011, 0x222222, head, -0.033, 0.115, 0.088);
  ball(0.022, skin, head, 0.09, 0.1, 0).scale.set(0.5, 1, 0.8);  // ears
  ball(0.022, skin, head, -0.09, 0.1, 0).scale.set(0.5, 1, 0.8);

  // ---- arms (side A is +x, side B is -x)
  const makeArm = (side) => {
    const shoulder = segment(spine, 0.29, 0.052, 0.042, shirt, side * 0.178, 0.405, 0);
    const elbow = segment(shoulder, 0.25, 0.037, 0.03, skin, 0, -0.29, 0);
    const hand = ball(0.042, skin, elbow, 0, -0.29, 0.005);
    hand.scale.set(0.7, 1.25, 0.95);
    return { shoulder, elbow, side };
  };
  const arms = [makeArm(1), makeArm(-1)];

  // ---- legs
  const makeLeg = (side) => {
    const thigh = segment(hips, THIGH, 0.078, 0.055, trousers, side * 0.09, -0.02, 0);
    const shin = segment(thigh, SHIN, 0.053, 0.037, trousers, 0, -THIGH, 0);
    const foot = new THREE.Group();
    foot.position.y = -SHIN;
    shin.add(foot);
    const shoe = mesh(new THREE.CapsuleGeometry(0.045, 0.17, 4, 10), shoes, foot, 0, -0.04, 0.045);
    shoe.rotation.x = Math.PI / 2;
    shoe.scale.set(1.1, 1, 0.78);
    return { thigh, shin, foot, side };
  };
  const legs = [makeLeg(1), makeLeg(-1)];

  // soft shadow so the figure reads as standing on the floor
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.22, 24),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.005;
  g.add(shadow);

  // ---- leg inverse kinematics (model space; hip joint at (hx, hy, 0))
  function solveLeg(leg, ax, ay, az, hx, hy, pitch) {
    const dx = ax - hx, dy = ay - hy, dz = az;
    const d = clamp(Math.hypot(dx, dy, dz), 0.25, LEG * 0.9995);
    const knee = Math.PI - Math.acos(clamp((THIGH * THIGH + SHIN * SHIN - d * d) / (2 * THIGH * SHIN), -1, 1));
    const alpha = Math.acos(clamp((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d), -1, 1));
    const flex = Math.atan2(dz, -dy) + alpha;                  // thigh forward of vertical
    leg.thigh.rotation.set(-flex, 0, Math.atan2(dx, -dy));
    leg.shin.rotation.x = knee;
    leg.foot.rotation.x = pitch + flex - knee;                  // world pitch of the foot = pitch
    return flex;
  }

  // ---- gait state
  let phase = 0, amt = 0, vS = 0, t = 0, leanS = 0;

  g.userData.update = (dt, motion) => {
    // older callers pass a number in -1..1 (fraction of a 3 units/s top speed)
    const m = typeof motion === 'number' ? { speed: motion * 3, turn: 0 } : (motion || {});
    dt = Math.min(dt || 0, 0.1);
    t += dt;
    const v = (m.speed || 0) / K;                               // metres per second, model scale
    vS += (v - vS) * Math.min(1, dt * 12);
    const turn = m.turn || 0;
    const av = Math.abs(vS);
    const inPlace = av < 0.25 && Math.abs(turn) > 0.25 ? 1 : 0;  // turning on the spot: step in place
    const mv = inPlace ? 0.9 : av;
    amt += ((mv > 0.06 ? 1 : 0) - amt) * Math.min(1, dt * 7);

    const vH = mv / HEIGHT_M;                                   // body heights per second
    const run = inPlace ? 0 : smooth(1.15, 1.9, vH);            // 0 = walk, 1 = jog
    const duty = lerp(0.62, 0.3, run);                          // share of the cycle a foot is on the ground
    const stride = clamp(HEIGHT_M * (0.45 + 0.5 * vH), 0.5, 3.3); // metres per full cycle (two steps)
    phase = frac(phase + dt * (mv / stride) * (vS < -0.05 && !inPlace ? -1 : 1));
    const span = stride * duty * (inPlace ? 0.12 : 1);          // how far the body passes over a planted foot
    const front = span * lerp(0.36, 0.3, run) - lerp(0.05, 0.03, run);  // heel contact ahead of the hip
    const heelStrike = lerp(-0.25, -0.05, run);                 // toes up at contact (walk), flatter when jogging
    const rollA = lerp(0.12, 0.05, run), rollB = lerp(0.55, 0.42, run);
    const toeOff = lerp(0.55, 0.75, run);
    const lift = inPlace ? 0.05 : lerp(0.05, 0.24, run) * smooth(0.1, 0.6, vH);

    // hip height: lowest in double support when walking, lowest in mid-stance when jogging
    const bob = Math.cos(4 * Math.PI * (phase - duty / 2));
    const hy = lerp(0.96, lerp(0.905, 0.885, run) + lerp(0.03, -0.035, run) * bob * (inPlace ? 0.3 : 1), amt);
    const breathe = Math.sin(t * 1.7) * 0.004 * (1 - amt);

    const stanceFoot = (s, hyJ) => {
      const hz = front - s * span;                              // heel contact point (moves back under the body)
      if (s < rollA) {                                          // heel rocker
        const th = lerp(heelStrike, 0, minJerk(s / rollA));
        const [z, y] = rot(th, HEEL_BACK, ANKLE_H);
        return [hz + z, y, th];
      }
      if (s < rollB) return [hz + HEEL_BACK, ANKLE_H, 0];       // foot flat
      const tz = hz + HEEL_BACK + BALL_FWD;                     // toe rocker: heel rises about the ball of the foot
      let th = toeOff * minJerk((s - rollB) / (1 - rollB));
      let z, y;
      for (let i = 0; i < 30; i++) {                            // lift the heel further if the leg cannot reach
        [z, y] = rot(th, -BALL_FWD, ANKLE_H);
        if (Math.hypot(tz + z, hyJ - y) <= LEG * 0.985 || th > 1.3) break;
        th += 0.05;
      }
      return [tz + z, y, th];
    };

    const flexes = [];
    for (const leg of legs) {
      const p = frac(phase + (leg.side > 0 ? 0 : 0.5));
      const footX = leg.side * lerp(0.1, lerp(0.085, 0.05, run), amt);
      const sway = lerp(0.02, 0.008, run) * Math.cos(2 * Math.PI * (phase - duty / 2)) * amt;  // over the stance leg
      const hx = leg.side * 0.09 + sway;
      const hyJ = hy - 0.02;
      let az, ay, pitch;
      if (p < duty) {
        [az, ay, pitch] = stanceFoot(p / duty, hyJ);
      } else {
        const s = (p - duty) / (1 - duty);
        const a1 = stanceFoot(1, hyJ), a0 = stanceFoot(0, hyJ);
        const e = minJerk(s);
        az = lerp(a1[0], a0[0], e);
        ay = lerp(a1[1], a0[1], s) + lift * Math.sin(Math.PI * Math.pow(s, 0.75));
        pitch = lerp(a1[2], a0[2], smooth(0, 0.55, s)) - 0.15 * Math.sin(Math.PI * s) * (1 - run);
      }
      const rest = leg.side > 0 ? 0.03 : -0.02;
      az = lerp(rest, az, amt); ay = lerp(ANKLE_H, ay, amt); pitch *= amt;
      flexes.push(solveLeg(leg, footX, ay, az, hx, hyJ, pitch));
    }

    // pelvis, spine, head
    const c = Math.cos(2 * Math.PI * phase);
    const sway = lerp(0.02, 0.008, run) * Math.cos(2 * Math.PI * (phase - duty / 2)) * amt;
    hips.position.set(sway, hy + 0.02 + breathe, 0);
    pelvis.rotation.set(0, -lerp(0.1, 0.16, run) * c * amt, lerp(0.05, 0.02, run) * Math.sin(2 * Math.PI * (phase - duty / 2)) * amt);
    const forward = Math.sign(vS || 1);
    const leanF = (lerp(0.03, 0.15, run) * forward * amt) + breathe * 2;
    spine.rotation.set(leanF + lerp(0.01, 0.03, run) * Math.abs(bob) * amt, lerp(0.12, 0.2, run) * c * amt, -pelvis.rotation.z * 0.8);
    head.rotation.set(-leanF * 0.8, -spine.rotation.y * 0.9, -spine.rotation.z * 0.5);

    // arms swing opposite to the leg on the same side, elbows bend more when jogging
    for (const arm of arms) {
      const other = flexes[arm.side > 0 ? 1 : 0] ?? 0;
      const same = flexes[arm.side > 0 ? 0 : 1] ?? 0;
      const swing = (other - same) * lerp(0.55, 0.75, run) * amt;
      arm.shoulder.rotation.set(-swing + lerp(0.02, 0.1, run) * amt, 0, arm.side * lerp(0.07, 0.12, run * amt + 0.0));
      arm.elbow.rotation.set(-(lerp(0.12, 1.45, run * amt) + Math.max(0, swing) * lerp(0.6, 0.25, run)), 0, 0);
    }

    // lean into turns
    leanS += (clamp(turn * av * 0.035, -0.18, 0.18) - leanS) * Math.min(1, dt * 6);
    lean.rotation.x = leanS;
    shadow.scale.setScalar(1 + 0.25 * amt * run);
  };

  g.userData.update(0, 0);
  return g;
}
