import * as THREE from '../vendor/three/three.module.min.js';

const VALID_ROLES = new Set(['examiner', 'partner', 'you', null]);
const VALID_SEXES = new Set(['male', 'female']);
const BREATH_HZ = 0.25;
const BREATH_AMP = 0.006;
const MAX_DT = 0.05;
const SPRING_K = 64;
const SPRING_D = 16;
const MAX_YAW = 0.80;
const MAX_YAW_PARTNER = 1.15;
const MAX_YAW_REDUCED = 0.26;
const MAX_PITCH = 0.18;
const MAX_ROLL = 0.04;
const MAX_EYE_YAW = 0.06;
const MAX_EYE_PITCH = 0.04;
const ASSESSOR_PITCH_DOWN = -0.30;
const ASSESSOR_PITCH_GLANCE = -0.08;
const ASSESSOR_YAW_BASE = -0.04;
const ASSESSOR_CYCLE_S = 9.0;
const ASSESSOR_GLANCE_S = 1.2;
const MOUTH_BASE_SCALE = 0.22;
const MOUTH_SCALE_GAIN = 1.9;
const MOUTH_BASE_Y = 0.075;
const MOUTH_DROP_Y = 0.008;
const MOUTH_ATTACK_S = 0.06;
const MOUTH_RELEASE_S = 0.13;
const MOUTH_JAW_OPEN_RAD = 0.26;
const MOUTH_UPPER_LIP_LIFT_Y = 0.0018;
const MOUTH_UPPER_LIP_PUSH_Z = 0.0010;
const MOUTH_LOWER_LIP_DROP_Y = 0.0016;
const MOUTH_LOWER_LIP_PUSH_Z = 0.0040;
const MOUTH_LIP_WIDEN_X = 0.10;
const BLINK_MIN_S = 4.0;
const BLINK_MAX_S = 5.0;
const BLINK_HALF_S = 0.12;
const EYELID_OPEN_X = 0.42;
const EYELID_CLOSED_X = -0.38;
const SILENCE_FLOOR = 4;
const SILENCE_TIMEOUT_S = 0.4;
const FOV_DESKTOP = 68;
const FOV_MOBILE = 70;
const CAM_NEAR = 0.045;
const ENV_TIMEOUT_MS = 8000;
const ENV_BASE_PATH = '/assets/speaking3d/env/';

// Base yaw offset (positive Three.js Y rotation = left toward partner, matching -0.18 look yaw)
// paired with camera z=1.24 so partner (-0.60, 0.46, 0.62) sits cleanly at x in [0.10, 0.22]
// on both 1280x800 and 390x844 with zero chair-back or table clipping.
// Portrait phones have a ~39° horizontal field of view, so the camera has to swing toward
// the partner and widen the lens or the partner sits outside the frustum at rest.
const PORTRAIT_ASPECT = 0.85;
const CAM_YAW_OFFSET_LANDSCAPE = 0.18;
const CAM_YAW_OFFSET_PORTRAIT = 0.34;
const FOV_PORTRAIT = 100;
let CAM_BASE_YAW_OFFSET = CAM_YAW_OFFSET_LANDSCAPE;
let lastPortrait = false;
// Shadow map is baked once (see shadowMap.autoUpdate); setCast re-arms it.
let castShadowDirty = false;

// Camera poses matched to two-vs-two seating (Part 2 photo pair and Part 3 card keep HUD clearance)
const CAM_POSES = {
  base: {
    pos: new THREE.Vector3(0.22, 1.22, 1.24),
    target: new THREE.Vector3(0.02, 1.05, -0.60),
    fov: FOV_DESKTOP
  },
  photos: {
    pos: new THREE.Vector3(0.06, 1.20, 0.78),
    target: new THREE.Vector3(0.00, 0.78, 0.18),
    fov: 46
  },
  card: {
    pos: new THREE.Vector3(0.10, 1.14, 0.48),
    target: new THREE.Vector3(0.02, 0.76, 0.09),
    fov: 44
  }
};
const CAM_BASE_POS = CAM_POSES.base.pos;
const CAM_BASE_TARGET = CAM_POSES.base.target;
const _camBaseDir = new THREE.Vector3().subVectors(CAM_BASE_TARGET, CAM_BASE_POS).normalize();
const CAM_BASE_YAW = Math.atan2(-_camBaseDir.x, -_camBaseDir.z) + CAM_BASE_YAW_OFFSET;
const CAM_BASE_PITCH = Math.asin(Math.max(-1, Math.min(1, _camBaseDir.y)));

// Camera dolly and reduced-motion lift timing
const DOLLY_WAIT_MS = 900;
const DOLLY_EASE_MS = 800;
const DOLLY_RETURN_MS = 700;
const REDUCED_LIFT_M = 0.10;
const REDUCED_LIFT_MS = 600;
const LIFT_DIR = new THREE.Vector3(0, 0.85, 0.5268).normalize();
const MAX_CACHED_TEXTURES = 4;
const PLACEHOLDER_GREY = 0x9a9a9a;
const PHOTO_BASE_W = 0.17;
const PHOTO_BASE_H = 0.13;
const CARD_BASE_W = 0.289;
const CARD_BASE_H = 0.202;
const PHOTO_L_BASE = new THREE.Vector3(-0.27, 0.748, 0.20);
const PHOTO_R_BASE = new THREE.Vector3(0.27, 0.748, 0.20);
const CARD_BASE_POS = new THREE.Vector3(0, 0.748, 0.03);

// Look-around drag constants (asymmetric yaw: negative = left toward partner, positive = right)
const LOOK_SENS = 0.00465;
const LOOK_YAW_MIN = -1.25;
const LOOK_YAW_MAX = 0.65;
const LOOK_PITCH_MIN = -0.30;
const LOOK_PITCH_MAX = 0.22;
const LOOK_INERTIA_DECAY = 0.90;
const LOOK_INERTIA_STOP = 0.0006;
const LOOK_IDLE_RETURN_S = 2.5;
const LOOK_RETURN_DUR_S = 0.6;
const LOOK_DRAG_TAP_PX = 10;

// Preallocated scratch objects for zero per-frame allocations
const _vHeadWorld = new THREE.Vector3();
const _vTargetWorld = new THREE.Vector3();
const _vLocal = new THREE.Vector3();
const _vCamDir = new THREE.Vector3();
const _vProj = new THREE.Vector3();
const _qInvTorso = new THREE.Quaternion();
const _mHead = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();
const _box3 = new THREE.Box3();
const _raycaster = new THREE.Raycaster();
const _pointerNdc = new THREE.Vector2();

let cachedSupported = null;
let mounted = false;
let container = null;
let renderer = null;
let scene = null;
let camera = null;
let keyLight = null;
let hemiLight = null;
let fillLight = null;
let rafId = 0;
let lastMobile = null;
let clockStart = 0;
let lastFrameMs = 0;
let reducedMotionOverride = null;
let prefersReducedMotion = false;
let containerVisible = true;
let contextLost = false;
let speakingData = null;
let silentSec = 0;
let lightboxOpen = false;
let thumbsEl = null;
let vignetteEl = null;
let thumbsVisible = false;

// Camera dolly runtime state
const camPos = CAM_BASE_POS.clone();
const camTarget = CAM_BASE_TARGET.clone();
let camFov = FOV_DESKTOP;
let dollyGoal = 'base';
let dollyPhase = 'idle';
let dollyStartMs = 0;
let dollyWaitMs = 0;
let dollyDurMs = 0;
const dollyFromPos = CAM_BASE_POS.clone();
const dollyFromTarget = CAM_BASE_TARGET.clone();
let dollyFromFov = FOV_DESKTOP;
let dollyFromWeight = 0;
const dollyToPos = CAM_BASE_POS.clone();
const dollyToTarget = CAM_BASE_TARGET.clone();
let dollyToFov = FOV_DESKTOP;
let dollyToWeight = 0;
let dollyWeight = 0;
let dollyReturnLookYaw = 0;
let dollyReturnLookPitch = 0;
let debugCamOverride = null;

// Reduced-motion material lift state
let matLiftProgress = 0;
let matLiftFrom = 0;
let matLiftTo = 0;
let matLiftStartMs = 0;
let matLiftActive = false;

// Table material props and texture cache
let textureLoader = null;
const textureCache = new Map();
let tableProps = null;
let lightboxBound = false;
let lbCloseListener = null;
let lbBackdropListener = null;
let lbKeyListener = null;

// Photoreal PBR & HDRI progressive loader state
let roomMats = null;
let roomAtlasTex = null;
let roomPropNames = [];
let roomPropByName = {};
let envLoadSeq = 0;
let envState = {
  ready: false,
  failed: false,
  warned: false,
  startMs: 0,
  loadMs: 0,
  timeoutId: 0,
  pmremRT: null,
  textures: []
};

// Look-around runtime state
let lookYaw = 0;
let lookPitch = 0;
let lookVelYaw = 0;
let lookVelPitch = 0;
let lookDragging = false;
let lookReturning = false;
let lookPointerId = null;
let lookStartX = 0;
let lookStartY = 0;
let lookLastX = 0;
let lookLastY = 0;
let lookLastMoveMs = 0;
let lookDragDist = 0;
let lookIdleStartMs = 0;
let lookReturnStartYaw = 0;
let lookReturnStartPitch = 0;
let lookReturnStartMs = 0;
let suppressClickUntil = 0;

// Render timing ring buffer (last 120 frames, zero allocations)
const renderTimes = new Float64Array(120);
let renderTimeIdx = 0;
let renderTimeCount = 0;
let renderFrameSeq = 0;

let resizeObserver = null;
let intersectionObserver = null;
let motionMql = null;
let motionListener = null;
let overlayObserver = null;
let viewObserver = null;

const state = {
  activeRole: null,
  speakingRole: null,
  speakingAnalyser: null,
  part: 0,
  images: null,
  card: null
};

const castState = {
  partner: { name: 'Alex', sex: 'male' },
  examiner: { name: 'Mr Thompson', sex: 'male' }
};

let avatars = [];
let avatarMap = { examiner: null, partner: null, assessor: null, you: null };
let allFigures = [];
let sceneSharedGeos = null;
let sceneAvatarConfigs = null;

function normalizeSex(value) {
  const s = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return VALID_SEXES.has(s) ? s : 'male';
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function getBaseFov() {
  if (lastPortrait) return FOV_PORTRAIT;
  return lastMobile ? FOV_MOBILE : FOV_DESKTOP;
}

function registerProp(name, count) {
  const n = count || 1;
  if (!(name in roomPropByName)) {
    roomPropNames.push(name);
    roomPropByName[name] = n;
  } else {
    roomPropByName[name] += n;
  }
}

// Bake UV scaling/rotation directly into a geometry so multiple surfaces can share one GPU texture
function tileUVs(geo, sx, sy, rotRad) {
  const uv = geo.attributes.uv;
  if (!uv) return geo;
  const c = rotRad ? Math.cos(rotRad) : 1;
  const s = rotRad ? Math.sin(rotRad) : 0;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i) * sx;
    const v = uv.getY(i) * sy;
    if (rotRad) {
      uv.setXY(i, u * c - v * s, u * s + v * c);
    } else {
      uv.setXY(i, u, v);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

function remapUVs(geo, u0, v0, u1, v1) {
  const uv = geo.attributes.uv;
  if (!uv) return geo;
  const du = u1 - u0;
  const dv = v1 - v0;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, u0 + uv.getX(i) * du, v0 + uv.getY(i) * dv);
  }
  uv.needsUpdate = true;
  return geo;
}

// Pure-Three geometry merger (no BufferGeometryUtils) supporting optional baked matrices & vertex colors
function mergeGeometries(items, withVertexColors) {
  let totalVerts = 0;
  let totalIndices = 0;
  const prepared = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || !item.geo) continue;
    const g = item.geo;
    if (item.matrix) g.applyMatrix4(item.matrix);
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position;
    if (!pos || pos.count === 0) {
      try { g.dispose(); } catch (e) {}
      continue;
    }
    const idx = g.index;
    const ic = idx ? idx.count : pos.count;
    prepared.push({
      geo: g,
      vCount: pos.count,
      iCount: ic,
      color: item.color !== undefined ? item.color : 0xffffff
    });
    totalVerts += pos.count;
    totalIndices += ic;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = withVertexColors ? new Float32Array(totalVerts * 3) : null;
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
  const tmpCol = new THREE.Color();

  let vOff = 0;
  let iOff = 0;
  for (let k = 0; k < prepared.length; k++) {
    const entry = prepared[k];
    const g = entry.geo;
    const pos = g.attributes.position;
    const nor = g.attributes.normal;
    const uv = g.attributes.uv;
    const idx = g.index;

    for (let v = 0; v < entry.vCount; v++) {
      const p3 = (vOff + v) * 3;
      positions[p3] = pos.getX(v);
      positions[p3 + 1] = pos.getY(v);
      positions[p3 + 2] = pos.getZ(v);
      normals[p3] = nor.getX(v);
      normals[p3 + 1] = nor.getY(v);
      normals[p3 + 2] = nor.getZ(v);
      const p2 = (vOff + v) * 2;
      if (uv) {
        uvs[p2] = uv.getX(v);
        uvs[p2 + 1] = uv.getY(v);
      }
    }

    if (withVertexColors) {
      const colAttr = g.attributes.color;
      if (colAttr) {
        for (let v = 0; v < entry.vCount; v++) {
          const p3 = (vOff + v) * 3;
          colors[p3] = colAttr.getX(v);
          colors[p3 + 1] = colAttr.getY(v);
          colors[p3 + 2] = colAttr.getZ(v);
        }
      } else {
        tmpCol.setHex(entry.color);
        for (let v = 0; v < entry.vCount; v++) {
          const p3 = (vOff + v) * 3;
          colors[p3] = tmpCol.r;
          colors[p3 + 1] = tmpCol.g;
          colors[p3 + 2] = tmpCol.b;
        }
      }
    }

    if (idx) {
      for (let j = 0; j < entry.iCount; j++) {
        indices[iOff + j] = idx.getX(j) + vOff;
      }
    } else {
      for (let j = 0; j < entry.iCount; j++) {
        indices[iOff + j] = vOff + j;
      }
    }

    vOff += entry.vCount;
    iOff += entry.iCount;
    try { g.dispose(); } catch (e) {}
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (withVertexColors) {
    out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  out.setIndex(new THREE.BufferAttribute(indices, 1));
  return out;
}

function makeMatrix(px, py, pz, rx, ry, rz, sx, sy, sz) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0, 'YXZ'));
  m.compose(
    new THREE.Vector3(px || 0, py || 0, pz || 0),
    q,
    new THREE.Vector3(sx === undefined ? 1 : sx, sy === undefined ? 1 : sy, sz === undefined ? 1 : sz)
  );
  return m;
}

function tintHex(hex, delta) {
  const r = clamp(((hex >> 16) & 0xff) + delta, 0, 255);
  const g = clamp(((hex >> 8) & 0xff) + delta, 0, 255);
  const b = clamp((hex & 0xff) + delta, 0, 255);
  return (r << 16) | (g << 8) | b;
}

// Pure-Three dynamic skin geometry merger (zero BufferGeometryUtils, zero bone DataTextures).
// Merges body skin (torsoGroup space) + head skin + mouth skin (headGroup space) into ONE mesh,
// keeping compact rest-pose buffers for the head/mouth vertices so head turns and mouth-sync
// deform in place with zero GPU texture allocations.
function mergeAvatarSkinGeometry(bodyItems, headItems, mouthItems, headPivotY) {
  const ordered = [];
  for (let i = 0; i < bodyItems.length; i++) ordered.push({ item: bodyItems[i], part: 0 });
  for (let i = 0; i < headItems.length; i++) ordered.push({ item: headItems[i], part: 1 });
  for (let i = 0; i < mouthItems.length; i++) ordered.push({ item: mouthItems[i], part: 2 });

  let totalVerts = 0;
  let totalIndices = 0;
  const prepared = [];

  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i].item;
    const part = ordered[i].part;
    if (!item || !item.geo) continue;
    const g = item.geo;
    if (item.matrix) g.applyMatrix4(item.matrix);
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position;
    if (!pos || pos.count === 0) {
      try { g.dispose(); } catch (e) {}
      continue;
    }
    const idx = g.index;
    const ic = idx ? idx.count : pos.count;
    prepared.push({
      geo: g,
      part,
      vCount: pos.count,
      iCount: ic,
      color: item.color !== undefined ? item.color : 0xffffff
    });
    totalVerts += pos.count;
    totalIndices += ic;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
  const tmpCol = new THREE.Color();

  let headStart = -1;
  let headEnd = -1;
  let mouthStart = -1;
  let mouthEnd = -1;
  let vOff = 0;
  let iOff = 0;

  for (let k = 0; k < prepared.length; k++) {
    const entry = prepared[k];
    const g = entry.geo;
    const pos = g.attributes.position;
    const nor = g.attributes.normal;
    const uv = g.attributes.uv;
    const idx = g.index;

    if (entry.part === 1) {
      if (headStart < 0) headStart = vOff;
      headEnd = vOff + entry.vCount;
    } else if (entry.part === 2) {
      if (mouthStart < 0) mouthStart = vOff;
      mouthEnd = vOff + entry.vCount;
    }

    const yAdd = entry.part === 0 ? 0 : headPivotY;
    for (let v = 0; v < entry.vCount; v++) {
      const p3 = (vOff + v) * 3;
      positions[p3] = pos.getX(v);
      positions[p3 + 1] = pos.getY(v) + yAdd;
      positions[p3 + 2] = pos.getZ(v);
      normals[p3] = nor.getX(v);
      normals[p3 + 1] = nor.getY(v);
      normals[p3 + 2] = nor.getZ(v);
      const p2 = (vOff + v) * 2;
      if (uv) {
        uvs[p2] = uv.getX(v);
        uvs[p2 + 1] = uv.getY(v);
      }
    }

    const colAttr = g.attributes.color;
    if (colAttr) {
      for (let v = 0; v < entry.vCount; v++) {
        const p3 = (vOff + v) * 3;
        colors[p3] = colAttr.getX(v);
        colors[p3 + 1] = colAttr.getY(v);
        colors[p3 + 2] = colAttr.getZ(v);
      }
    } else {
      tmpCol.setHex(entry.color);
      for (let v = 0; v < entry.vCount; v++) {
        const p3 = (vOff + v) * 3;
        colors[p3] = tmpCol.r;
        colors[p3 + 1] = tmpCol.g;
        colors[p3 + 2] = tmpCol.b;
      }
    }

    if (idx) {
      for (let j = 0; j < entry.iCount; j++) {
        indices[iOff + j] = idx.getX(j) + vOff;
      }
    } else {
      for (let j = 0; j < entry.iCount; j++) {
        indices[iOff + j] = vOff + j;
      }
    }

    vOff += entry.vCount;
    iOff += entry.iCount;
    try { g.dispose(); } catch (e) {}
  }

  // Save compact rest-pose local coordinates (relative to headGroup pivot) for head + mouth vertices
  const dynStart = headStart >= 0 ? headStart : mouthStart;
  const dynEnd = mouthEnd >= 0 ? mouthEnd : headEnd;
  const dynCount = dynStart >= 0 && dynEnd > dynStart ? (dynEnd - dynStart) : 0;
  const restPos = new Float32Array(dynCount * 3);
  const restNor = new Float32Array(dynCount * 3);
  for (let v = 0; v < dynCount; v++) {
    const src3 = (dynStart + v) * 3;
    const dst3 = v * 3;
    restPos[dst3] = positions[src3];
    restPos[dst3 + 1] = positions[src3 + 1] - headPivotY;
    restPos[dst3 + 2] = positions[src3 + 2];
    restNor[dst3] = normals[src3];
    restNor[dst3 + 1] = normals[src3 + 1];
    restNor[dst3 + 2] = normals[src3 + 2];
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  out.setIndex(new THREE.BufferAttribute(indices, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();

  return {
    geo: out,
    dynStart,
    headStart,
    headEnd,
    mouthStart,
    mouthEnd,
    restPos,
    restNor,
    headPivotY
  };
}

function updateAvatarSkinPose(ud, force) {
  const rig = ud && ud.skinRig;
  if (!rig || rig.dynStart < 0) return;
  const rx = ud.head.rotation.x;
  const ry = ud.head.rotation.y;
  const rz = ud.head.rotation.z;
  const ms = ud.mouth ? ud.mouth.scale.y : MOUTH_BASE_SCALE;
  const myDrop = ud.mouth ? (ud.mouthBaseY - ud.mouth.position.y) : 0;

  if (
    !force &&
    Math.abs(rx - rig.lastRx) < 1e-4 &&
    Math.abs(ry - rig.lastRy) < 1e-4 &&
    Math.abs(rz - rig.lastRz) < 1e-4 &&
    Math.abs(ms - rig.lastMs) < 1e-4 &&
    Math.abs(myDrop - rig.lastDrop) < 1e-4
  ) {
    return;
  }
  rig.lastRx = rx;
  rig.lastRy = ry;
  rig.lastRz = rz;
  rig.lastMs = ms;
  rig.lastDrop = myDrop;

  _mHead.makeRotationFromEuler(ud.head.rotation);
  const e = _mHead.elements;
  const m00 = e[0], m01 = e[4], m02 = e[8];
  const m10 = e[1], m11 = e[5], m12 = e[9];
  const m20 = e[2], m21 = e[6], m22 = e[10];

  const posArr = rig.geo.attributes.position.array;
  const norArr = rig.geo.attributes.normal.array;
  const restPos = rig.restPos;
  const restNor = rig.restNor;
  const pivY = rig.headPivotY;
  const dynStart = rig.dynStart;
  const mStart = rig.mouthStart;
  const mEnd = rig.mouthEnd;
  const mBaseY = ud.mouthBaseY;

  const totalDyn = restPos.length / 3;
  for (let i = 0; i < totalDyn; i++) {
    const vIdx = dynStart + i;
    const r3 = i * 3;
    const p3 = vIdx * 3;
    const lx = restPos[r3];
    let ly = restPos[r3 + 1];
    const lz = restPos[r3 + 2];
    if (vIdx >= mStart && vIdx < mEnd) {
      ly = mBaseY + (ly - mBaseY) * ms - myDrop;
    }
    posArr[p3] = m00 * lx + m01 * ly + m02 * lz;
    posArr[p3 + 1] = m10 * lx + m11 * ly + m12 * lz + pivY;
    posArr[p3 + 2] = m20 * lx + m21 * ly + m22 * lz;

    const nx = restNor[r3];
    const ny = restNor[r3 + 1];
    const nz = restNor[r3 + 2];
    norArr[p3] = m00 * nx + m01 * ny + m02 * nz;
    norArr[p3 + 1] = m10 * nx + m11 * ny + m12 * nz;
    norArr[p3 + 2] = m20 * nx + m21 * ny + m22 * nz;
  }

  rig.geo.attributes.position.needsUpdate = true;
  rig.geo.attributes.normal.needsUpdate = true;
}

// Minimal Radiance RGBE (.hdr) parser for vendored CC0 IBL (zero extra dependencies)
function parseRadianceHDR(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const len = bytes.length;
  let ptr = 0;

  function readLine() {
    let s = '';
    while (ptr < len) {
      const c = bytes[ptr++];
      if (c === 10) break;
      if (c !== 13) s += String.fromCharCode(c);
    }
    return s;
  }

  const magic = readLine();
  if (!magic || (magic.indexOf('#?RADIANCE') !== 0 && magic.indexOf('#?RGBE') !== 0)) {
    throw new Error('Invalid HDR header');
  }
  while (ptr < len) {
    const line = readLine();
    if (line === '') break;
  }
  const resLine = readLine();
  const m = /-Y\s+(\d+)\s+\+X\s+(\d+)/.exec(resLine);
  if (!m) throw new Error('Unsupported HDR resolution line');

  const height = parseInt(m[1], 10);
  const width = parseInt(m[2], 10);
  if (!width || !height || width > 4096 || height > 2048) {
    throw new Error('HDR dimensions out of range');
  }

  const toHalf = THREE.DataUtils && typeof THREE.DataUtils.toHalfFloat === 'function'
    ? THREE.DataUtils.toHalfFloat
    : null;
  const out = toHalf ? new Uint16Array(width * height * 4) : new Float32Array(width * height * 4);
  const scan = new Uint8Array(width * 4);

  for (let y = 0; y < height; y++) {
    if (ptr + 4 > len) throw new Error('Truncated HDR scanline');
    const b0 = bytes[ptr];
    const b1 = bytes[ptr + 1];
    const b2 = bytes[ptr + 2];
    const b3 = bytes[ptr + 3];
    const row = (height - 1 - y) * width * 4;

    if (b0 === 2 && b1 === 2 && ((b2 << 8) | b3) === width) {
      ptr += 4;
      for (let ch = 0; ch < 4; ch++) {
        let x = 0;
        while (x < width) {
          if (ptr >= len) throw new Error('Truncated HDR RLE');
          const code = bytes[ptr++];
          if (code > 128) {
            const run = code - 128;
            const val = bytes[ptr++];
            for (let k = 0; k < run && x < width; k++) scan[ch * width + x++] = val;
          } else {
            for (let k = 0; k < code && x < width; k++) scan[ch * width + x++] = bytes[ptr++];
          }
        }
      }
      for (let x = 0; x < width; x++) {
        const e = scan[3 * width + x];
        const dst = row + x * 4;
        if (e > 0) {
          const f = Math.pow(2, e - 136);
          const r = Math.min(65504, (scan[x] + 0.5) * f);
          const g = Math.min(65504, (scan[width + x] + 0.5) * f);
          const b = Math.min(65504, (scan[2 * width + x] + 0.5) * f);
          if (toHalf) {
            out[dst] = toHalf(r);
            out[dst + 1] = toHalf(g);
            out[dst + 2] = toHalf(b);
            out[dst + 3] = toHalf(1);
          } else {
            out[dst] = r;
            out[dst + 1] = g;
            out[dst + 2] = b;
            out[dst + 3] = 1;
          }
        } else if (toHalf) {
          out[dst + 3] = toHalf(1);
        } else {
          out[dst + 3] = 1;
        }
      }
    } else {
      for (let x = 0; x < width; x++) {
        const r8 = bytes[ptr++];
        const g8 = bytes[ptr++];
        const b8 = bytes[ptr++];
        const e = bytes[ptr++];
        const dst = row + x * 4;
        if (e > 0) {
          const f = Math.pow(2, e - 136);
          const r = Math.min(65504, (r8 + 0.5) * f);
          const g = Math.min(65504, (g8 + 0.5) * f);
          const b = Math.min(65504, (b8 + 0.5) * f);
          if (toHalf) {
            out[dst] = toHalf(r);
            out[dst + 1] = toHalf(g);
            out[dst + 2] = toHalf(b);
            out[dst + 3] = toHalf(1);
          } else {
            out[dst] = r;
            out[dst + 1] = g;
            out[dst + 2] = b;
            out[dst + 3] = 1;
          }
        } else if (toHalf) {
          out[dst + 3] = toHalf(1);
        } else {
          out[dst + 3] = 1;
        }
      }
    }
  }

  const tex = new THREE.DataTexture(
    out,
    width,
    height,
    THREE.RGBAFormat,
    toHalf ? THREE.HalfFloatType : THREE.FloatType
  );
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// Single 512x512 RGBA CanvasTexture packing:
//   TL (u 0..0.5, v 0.5..1.0): Wall clock at 10:15 (with visible second hand)
//   TR (u 0.5..1.0, v 0.5..1.0): Whiteboard with Cambridge B2 First exam timetable
//   BL (u 0..0.5, v 0..0.5): Framed authorised centre certificate
//   BR (u 0.5..1.0, v 0..0.5): Soft radial contact shadow gradient (alpha)
function createRoomPropsAtlas() {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 512;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // 1. TL (0, 0, 256, 256): Wall clock face at 10:15
  ctx.save();
  ctx.fillStyle = '#f8f6f0';
  ctx.fillRect(0, 0, 256, 256);
  const cx = 128;
  const cy = 128;
  ctx.strokeStyle = '#2a2c30';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, 114, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
    const major = i % 5 === 0;
    const r0 = major ? 92 : 101;
    const r1 = 108;
    ctx.strokeStyle = major ? '#1e2024' : '#7b7d82';
    ctx.lineWidth = major ? 4 : 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.fillStyle = '#1e2024';
  ctx.font = 'bold 22px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('12', cx, cy - 72);
  ctx.fillText('3', cx + 74, cy + 1);
  ctx.fillText('6', cx, cy + 74);
  ctx.fillText('9', cx - 74, cy + 1);
  ctx.fillStyle = '#656970';
  ctx.font = '10px sans-serif';
  ctx.fillText('EXAM HALL', cx, cy + 36);

  // Hour hand at 10:15 (307.5 deg clockwise from 12)
  const hAng = ((10 + 15 / 60) / 12) * Math.PI * 2 - Math.PI / 2;
  ctx.strokeStyle = '#1a1c20';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(hAng) * 14, cy - Math.sin(hAng) * 14);
  ctx.lineTo(cx + Math.cos(hAng) * 58, cy + Math.sin(hAng) * 58);
  ctx.stroke();

  // Minute hand at :15 (3 o'clock)
  const mAng = (15 / 60) * Math.PI * 2 - Math.PI / 2;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(mAng) * 18, cy - Math.sin(mAng) * 18);
  ctx.lineTo(cx + Math.cos(mAng) * 86, cy + Math.sin(mAng) * 86);
  ctx.stroke();

  // Visible red second hand at 42s
  const sAng = (42 / 60) * Math.PI * 2 - Math.PI / 2;
  ctx.strokeStyle = '#b9312a';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(sAng) * 20, cy - Math.sin(sAng) * 20);
  ctx.lineTo(cx + Math.cos(sAng) * 92, cy + Math.sin(sAng) * 92);
  ctx.stroke();

  ctx.fillStyle = '#b9312a';
  ctx.beginPath();
  ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 2. TR (256, 0, 256, 256): Whiteboard exam timetable
  ctx.save();
  ctx.translate(256, 0);
  ctx.fillStyle = '#f5f6f4';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#1e3554';
  ctx.fillRect(10, 12, 236, 30);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('B2 FIRST  ·  SPEAKING ROOM 4', 18, 31);

  ctx.strokeStyle = '#cfd5dc';
  ctx.lineWidth = 1.5;
  for (let r = 0; r < 5; r++) {
    const yy = 62 + r * 32;
    ctx.beginPath();
    ctx.moveTo(12, yy);
    ctx.lineTo(244, yy);
    ctx.stroke();
  }
  const rows = [
    ['09:30', 'Pair 1  (Parts 1-4)', 'Done'],
    ['10:00', 'Pair 2  (Parts 1-4)', 'Done'],
    ['10:15', 'Pair 3  (Current)', 'Live'],
    ['10:45', 'Pair 4  (Waiting)', 'Next'],
    ['11:15', 'Examiner Break', '15m']
  ];
  for (let r = 0; r < rows.length; r++) {
    const yy = 56 + r * 32;
    ctx.fillStyle = r === 2 ? '#1d4c85' : '#2f3640';
    ctx.font = r === 2 ? 'bold 12px sans-serif' : '11px sans-serif';
    ctx.fillText(rows[r][0], 16, yy);
    ctx.fillText(rows[r][1], 66, yy);
    ctx.fillStyle = r === 2 ? '#b3382c' : '#5f6873';
    ctx.fillText(rows[r][2], 204, yy);
  }
  ctx.fillStyle = '#364152';
  ctx.font = '10px sans-serif';
  ctx.fillText('Interlocutor: Mr Thompson   ·   Assessor: Ms Reid', 14, 224);
  ctx.fillStyle = '#6c7582';
  ctx.fillText('Quiet please — Examination in progress', 14, 242);
  ctx.restore();

  // 3. BL (0, 256, 256, 256): Framed certificate
  ctx.save();
  ctx.translate(0, 256);
  ctx.fillStyle = '#f4efe3';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = '#253954';
  ctx.lineWidth = 5;
  ctx.strokeRect(14, 14, 228, 228);
  ctx.strokeStyle = '#b4944d';
  ctx.lineWidth = 2;
  ctx.strokeRect(22, 22, 212, 212);
  ctx.fillStyle = '#1f324d';
  ctx.font = 'bold 15px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('AUTHORISED CENTRE', 128, 62);
  ctx.fillStyle = '#5a4e3c';
  ctx.font = '11px Georgia, serif';
  ctx.fillText('ENGLISH ASSESSMENT BOARD', 128, 86);
  ctx.fillStyle = '#2c3e55';
  ctx.font = 'bold 18px Georgia, serif';
  ctx.fillText('B2 FIRST', 128, 124);
  ctx.fillStyle = '#565047';
  ctx.font = '10px sans-serif';
  ctx.fillText('Certified Speaking Examination Venue', 128, 148);
  // Gold crest seal
  ctx.fillStyle = '#b7903d';
  ctx.beginPath();
  ctx.arc(128, 192, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#7c5d1d';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = '#5d554a';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(42, 206);
  ctx.lineTo(96, 206);
  ctx.moveTo(160, 206);
  ctx.lineTo(214, 206);
  ctx.stroke();
  ctx.restore();

  // 4. BR (256, 256, 256, 256): Soft radial contact shadow gradient
  ctx.save();
  ctx.translate(256, 256);
  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 118);
  grad.addColorStop(0.0, 'rgba(12, 10, 8, 0.44)');
  grad.addColorStop(0.45, 'rgba(12, 10, 8, 0.24)');
  grad.addColorStop(0.78, 'rgba(12, 10, 8, 0.07)');
  grad.addColorStop(1.0, 'rgba(12, 10, 8, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  ctx.restore();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function buildPhotoStand(basePos, rotYDeg, index, shadows, standMat, backingMat) {
  const grp = new THREE.Group();
  grp.name = index === 0 ? 'photo_left' : 'photo_right';
  grp.position.copy(basePos);
  grp.rotation.y = (rotYDeg * Math.PI) / 180;

  // Slim dark easel stand resting cleanly on the desk pad
  const standBase = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.006, 0.055), standMat);
  standBase.position.set(0, 0.003, 0);
  standBase.castShadow = shadows;
  standBase.receiveShadow = shadows;
  grp.add(standBase);

  const standLip = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.055, 0.008), standMat);
  standLip.position.set(0, 0.028, -0.018);
  standLip.rotation.x = -0.26;
  standLip.castShadow = shadows;
  grp.add(standLip);

  // Rigid card tilted back 15 degrees so the image faces the candidate cleanly
  const cardPivot = new THREE.Group();
  cardPivot.position.set(0, 0.006, 0);
  cardPivot.rotation.x = (-15 * Math.PI) / 180;
  grp.add(cardPivot);

  const backing = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.135, 0.004), backingMat);
  backing.position.set(0, 0.0675, 0);
  backing.castShadow = shadows;
  backing.receiveShadow = shadows;
  backing.userData = { materialKind: 'photo', slot: index, materialUrl: '', materialAlt: '' };
  cardPivot.add(backing);

  const faceMat = new THREE.MeshStandardMaterial({
    color: PLACEHOLDER_GREY,
    roughness: 0.82,
    metalness: 0.0
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(PHOTO_BASE_W, PHOTO_BASE_H), faceMat);
  face.position.set(0, 0.0675, 0.0024);
  face.castShadow = false;
  face.receiveShadow = false;
  face.userData = { materialKind: 'photo', slot: index, materialUrl: '', materialAlt: '' };
  cardPivot.add(face);

  return { group: grp, basePos: basePos.clone(), backing, face, faceMat };
}

function buildTableMaterials(s, shadows) {
  const standMat = new THREE.MeshStandardMaterial({
    color: 0x26282c,
    roughness: 0.76,
    metalness: 0.14
  });
  const backingMat = new THREE.MeshStandardMaterial({
    color: 0xfaf9f6,
    roughness: 0.86,
    metalness: 0.0
  });

  const photoGroup = new THREE.Group();
  photoGroup.name = 'table_photos';
  photoGroup.visible = false;
  const photoL = buildPhotoStand(PHOTO_L_BASE, 6, 0, shadows, standMat, backingMat);
  const photoR = buildPhotoStand(PHOTO_R_BASE, -6, 1, shadows, standMat, backingMat);
  photoGroup.add(photoL.group);
  photoGroup.add(photoR.group);
  s.add(photoGroup);

  // Part 3 A4 task card: 0.297 x 0.21 x 0.002 m flat on desk pad, rotated 7 deg, centre (0, 0.748, +0.03)
  const cardGroup = new THREE.Group();
  cardGroup.name = 'table_task_card';
  cardGroup.position.copy(CARD_BASE_POS);
  cardGroup.rotation.y = (7 * Math.PI) / 180;
  cardGroup.visible = false;

  const cardBacking = new THREE.Mesh(new THREE.BoxGeometry(0.297, 0.002, 0.21), backingMat);
  cardBacking.position.set(0, 0.001, 0);
  cardBacking.castShadow = shadows;
  cardBacking.receiveShadow = shadows;
  cardBacking.userData = { materialKind: 'card', slot: 0, materialUrl: '', materialAlt: '' };
  cardGroup.add(cardBacking);

  const cardFaceMat = new THREE.MeshStandardMaterial({
    color: PLACEHOLDER_GREY,
    roughness: 0.84,
    metalness: 0.0
  });
  const cardFace = new THREE.Mesh(new THREE.PlaneGeometry(CARD_BASE_W, CARD_BASE_H), cardFaceMat);
  cardFace.position.set(0, 0.0024, 0);
  cardFace.rotation.x = -Math.PI / 2;
  cardFace.castShadow = false;
  cardFace.receiveShadow = false;
  cardFace.userData = { materialKind: 'card', slot: 0, materialUrl: '', materialAlt: '' };
  cardGroup.add(cardFace);

  s.add(cardGroup);

  return {
    photoGroup,
    photos: [photoL, photoR],
    cardGroup,
    cardBasePos: CARD_BASE_POS.clone(),
    cardBacking,
    cardFace,
    cardFaceMat
  };
}

function detectReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (e) {
    return false;
  }
}

function isReducedMotion() {
  return reducedMotionOverride !== null ? reducedMotionOverride : prefersReducedMotion;
}

function isMobileViewport() {
  if (typeof window === 'undefined') return false;
  const narrow = window.matchMedia ? window.matchMedia('(max-width: 767px)').matches : false;
  const shortH = window.matchMedia ? window.matchMedia('(max-height: 520px)').matches : false;
  const coarse = window.matchMedia ? window.matchMedia('(pointer: coarse)').matches : false;
  const touch = typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 1;
  return Boolean(narrow || shortH || coarse || touch);
}

function supported() {
  if (cachedSupported !== null) return cachedSupported;
  if (typeof document === 'undefined') {
    cachedSupported = false;
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ||
      canvas.getContext('webgl') ||
      canvas.getContext('experimental-webgl');
    cachedSupported = Boolean(gl);
    if (gl) {
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    }
  } catch (e) {
    cachedSupported = false;
  }
  return cachedSupported;
}

// Build a tapered capsule along Y centered at the origin with end radii rBottom (at -Y) and rTop (at +Y)
function createTaperedCapsuleGeometry(rBottom, rTop, shaftLen, radialSegs, capSegs) {
  const half = Math.max(0.005, shaftLen * 0.5);
  const pts = [];
  const cs = Math.max(2, capSegs || 3);
  for (let i = 0; i <= cs; i++) {
    const a = -Math.PI * 0.5 + (i / cs) * (Math.PI * 0.5);
    pts.push(new THREE.Vector2(Math.max(0.0001, Math.cos(a) * rBottom), -half + Math.sin(a) * rBottom));
  }
  for (let i = 0; i <= cs; i++) {
    const a = (i / cs) * (Math.PI * 0.5);
    pts.push(new THREE.Vector2(Math.max(0.0001, Math.cos(a) * rTop), half + Math.sin(a) * rTop));
  }
  const geo = new THREE.LatheGeometry(pts, radialSegs || 10);
  geo.computeVertexNormals();
  return geo;
}

function makeLimbSegment(p0, p1, rStart, rEnd, radialSegs, capSegs, endTrim) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const fullLen = Math.max(0.03, dir.length());
  const trim = endTrim || 0;
  const len = Math.max(0.025, fullLen - trim);
  const unit = dir.clone().normalize();
  const pEnd = p0.clone().addScaledVector(unit, len);
  const mid = new THREE.Vector3().addVectors(p0, pEnd).multiplyScalar(0.5);
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), unit);
  const shaft = Math.max(0.01, len - (rStart + rEnd) * 0.45);
  const geo = createTaperedCapsuleGeometry(rStart, rEnd, shaft, radialSegs, capSegs);
  const matrix = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
  return { geo, matrix, endPos: pEnd, unit };
}

// Build a gently arched, wrist-tapered palm resting above local y = 0 (table contact plane)
function createSculptedPalmGeometry(scale, desktop) {
  const w = 0.076 * scale;
  const h = 0.020 * scale;
  const d = 0.074 * scale;
  const segX = desktop ? 4 : 3;
  const segZ = desktop ? 4 : 3;
  const geo = new THREE.BoxGeometry(w, h, d, segX, 2, segZ);
  const pos = geo.attributes.position;
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const halfD = d * 0.5;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const nx = x / halfW; // -1..+1 across palm width
    const ny = y / halfH; // -1..+1 through thickness
    const nz = z / halfD; // -1 (knuckles) .. +1 (wrist heel)
    // Taper gently toward wrist (+Z) and smoothly round all outer corners (zero sharp brick edges)
    const tWrist = clamp((nz + 1) * 0.5, 0, 1);
    const wristTaper = 1.0 - 0.22 * Math.pow(tWrist, 1.15);
    const cornerSoft = 1.0 - 0.14 * (nx * nx * nz * nz) - 0.10 * (ny * ny);
    x *= wristTaper * cornerSoft;
    z *= 1.0 - 0.08 * (nx * nx * nz * nz) - 0.06 * (ny * ny);
    // Slight knuckle-line forward arch (center fingers sit further forward than edges)
    if (nz < 0) {
      z -= 0.0045 * scale * (-nz) * (1.0 - 0.85 * nx * nx);
    }
    // Gentle dorsal curve across back of hand + subtle palm arch underneath
    const archFactor = Math.max(0, 1.0 - 0.70 * nx * nx) * Math.max(0, 1.0 - 0.42 * nz * nz);
    if (ny > 0) {
      y += 0.0050 * scale * archFactor;
    } else if (ny < 0) {
      y += 0.0022 * scale * archFactor;
    }
    // Slight thickness taper toward knuckle front and lateral edges
    y *= (1.0 - 0.10 * ((1 - nz) * 0.5)) * (1.0 - 0.14 * nx * nx);
    // Shift so lowest surface rests cleanly at y >= 0.002*scale (never penetrates table y=0)
    y += 0.0118 * scale;
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

// Build a smooth flattened wrist transition bridging forearm cuff to palm heel (zero step)
function appendWristTransition(targetItems, cuffEnd, palmPos, yawRad, scale, desktop, skinHex) {
  const baseM = makeMatrix(palmPos.x, palmPos.y, palmPos.z, 0, yawRad, 0);
  const heelLocal = new THREE.Vector3(0, 0.0132 * scale, 0.030 * scale);
  const heelWorld = heelLocal.clone().applyMatrix4(baseM);
  const dir = new THREE.Vector3().subVectors(heelWorld, cuffEnd);
  const unit = dir.clone().normalize();
  // Overlap slightly into both sleeve cuff and palm heel for seamless transition
  const p0 = cuffEnd.clone().addScaledVector(unit, -0.014 * scale);
  const p1 = heelWorld.clone().addScaledVector(unit, 0.014 * scale);
  const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
  const len = Math.max(0.028, p0.distanceTo(p1));
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), unit);
  const segs = desktop ? 8 : 6;
  const wristGeo = new THREE.CylinderGeometry(0.0260 * scale, 0.0278 * scale, len, segs, 1);
  // Flatten cross-section vertically so wrist matches oval forearm & flat palm height
  wristGeo.scale(1.08, 1.0, 0.64);
  const wristM = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
  targetItems.push({ geo: wristGeo, matrix: wristM, color: skinHex });
  // Soft heel cushion blending wrist seamlessly into back of palm
  const heelM = new THREE.Matrix4().multiplyMatrices(
    baseM,
    makeMatrix(0, 0.0124 * scale, 0.032 * scale, 0, 0, 0, 0.030 * scale, 0.0108 * scale, 0.020 * scale)
  );
  targetItems.push({
    geo: new THREE.SphereGeometry(1, desktop ? 8 : 6, desktop ? 6 : 4),
    matrix: heelM,
    color: skinHex
  });
}

// Build anatomical hand geometry split into palm items and 5 named finger item arrays.
// Local space: y = 0 is table resting plane, -Z points forward, -side*X is medial (thumb side).
// Supports prominent male knuckles, nail beds (lecho ungueal), dorsal knuckle creases, and opposable thumb.
function buildHandPartLists(side, palmPos, yawRad, scale, desktop, skinHex, detailed, isMale) {
  const male = isMale === undefined ? true : Boolean(isMale);
  const baseM = makeMatrix(palmPos.x, palmPos.y, palmPos.z, 0, yawRad, 0);
  const loc = (px, py, pz, rx, ry, rz, sx, sy, sz) =>
    new THREE.Matrix4().multiplyMatrices(
      baseM,
      makeMatrix(px * scale, py * scale, pz * scale, rx || 0, ry || 0, rz || 0, sx, sy, sz)
    );
  const ptWorld = (x, y, z) => new THREE.Vector3(x * scale, y * scale, z * scale).applyMatrix4(baseM);
  const shadeHex = tintHex(skinHex, -10);
  const creaseHex = tintHex(skinHex, -22);
  const knuckleHex = tintHex(skinHex, male ? -7 : -4);
  const nailBedHex = tintHex(skinHex, 16);
  const nailFoldHex = tintHex(skinHex, -15);
  const rSegs = detailed ? (desktop ? 7 : 5) : (desktop ? 6 : 4);
  const cSegs = detailed ? (desktop ? 2 : 1) : 1;
  const jSegsW = detailed ? (desktop ? 7 : 4) : (desktop ? 6 : 4);
  const jSegsH = detailed ? (desktop ? 5 : 3) : (desktop ? 4 : 3);
  const knBoost = male ? 1.24 : 1.02;

  const palmItems = [
    {
      geo: createSculptedPalmGeometry(scale, detailed || desktop),
      matrix: baseM.clone(),
      color: skinHex
    },
    // Muscular thenar eminence & thumb-web pad for opposable thumb
    {
      geo: new THREE.SphereGeometry(1, jSegsW, jSegsH),
      matrix: loc(-side * 0.027, 0.0124, 0.005, 0, side * 0.34, 0, 0.0185 * scale, 0.0102 * scale, 0.027 * scale),
      color: shadeHex
    },
    // Hypothenar lateral heel pad
    {
      geo: new THREE.SphereGeometry(1, jSegsW, jSegsH),
      matrix: loc(side * 0.028, 0.0114, 0.010, 0, -side * 0.14, 0, 0.0135 * scale, 0.0092 * scale, 0.024 * scale),
      color: shadeHex
    }
  ];

  // Subtle dorsal metacarpal tendon lines (more defined on male hands)
  if (desktop) {
    const tendonX = [-0.024, -0.008, 0.008, 0.022];
    for (let t = 0; t < tendonX.length; t++) {
      const tx = side * tendonX[t];
      palmItems.push({
        geo: new THREE.CapsuleGeometry((male ? 0.0022 : 0.0014) * scale, 0.036 * scale, 1, 4),
        matrix: loc(tx, 0.0218, -0.004, Math.PI * 0.5, -tx * 1.4, 0, 1.0, 1.0, 0.52),
        color: knuckleHex
      });
    }
  }

  // 4 fingers (index -> pinky from medial -side*X to lateral +side*X):
  // Marked MCP knuckle + proximal phalanx + PIP joint with dorsal creases + middle/distal phalanx + nail bed
  const fingerSpecs = [
    { name: 'index',  x: -side * 0.0290, z0: -0.036, y0: 0.0178, splay:  side * 0.060, l1: 0.034, l2: 0.028, r0: 0.0072, r1: 0.0064, r2: 0.0051, a1: 0.10, a2: 0.24 },
    { name: 'middle', x: -side * 0.0098, z0: -0.038, y0: 0.0192, splay:  side * 0.015, l1: 0.037, l2: 0.030, r0: 0.0075, r1: 0.0067, r2: 0.0053, a1: 0.10, a2: 0.24 },
    { name: 'ring',   x:  side * 0.0098, z0: -0.036, y0: 0.0182, splay: -side * 0.035, l1: 0.032, l2: 0.025, r0: 0.0070, r1: 0.0062, r2: 0.0049, a1: 0.10, a2: 0.24 },
    { name: 'pinky',  x:  side * 0.0278, z0: -0.031, y0: 0.0160, splay: -side * 0.095, l1: 0.024, l2: 0.019, r0: 0.0062, r1: 0.0054, r2: 0.0045, a1: 0.09, a2: 0.23 }
  ];

  const fingers = {};
  for (let i = 0; i < fingerSpecs.length; i++) {
    const f = fingerSpecs[i];
    const items = [];
    // Prominent MCP knuckle ridge at base of finger
    items.push({
      geo: new THREE.SphereGeometry(f.r0 * 1.12 * knBoost * scale, jSegsW, jSegsH),
      matrix: loc(f.x, f.y0 + (male ? 0.0020 : 0.0011), f.z0 + 0.001, 0, 0, 0, 1.04, 0.90, 1.06),
      color: knuckleHex
    });

    const p0 = ptWorld(f.x, f.y0, f.z0);
    const pipX = f.x - Math.sin(f.splay) * f.l1 * Math.cos(f.a1);
    const pipY = f.y0 - Math.sin(f.a1) * f.l1;
    const pipZ = f.z0 - Math.cos(f.splay) * f.l1 * Math.cos(f.a1);
    const p1 = ptWorld(pipX, pipY, pipZ);

    const dipFrac = 0.56;
    const tipX = pipX - Math.sin(f.splay * 0.85) * f.l2 * Math.cos(f.a2);
    const tipY = pipY - Math.sin(f.a2) * f.l2;
    const tipZ = pipZ - Math.cos(f.splay * 0.85) * f.l2 * Math.cos(f.a2);
    const dipX = pipX + (tipX - pipX) * dipFrac;
    const dipY = pipY + (tipY - pipY) * dipFrac;
    const dipZ = pipZ + (tipZ - pipZ) * dipFrac;
    const p2 = ptWorld(tipX, tipY, tipZ);

    // Phalanx 1 (proximal)
    const seg1 = makeLimbSegment(p0, p1, f.r0 * scale, f.r1 * scale, rSegs, cSegs, 0);
    items.push({ geo: seg1.geo, matrix: seg1.matrix, color: skinHex });

    // PIP knuckle joint bump
    items.push({
      geo: new THREE.SphereGeometry(f.r1 * 1.06 * (male ? 1.12 : 1.0) * scale, jSegsW, jSegsH),
      matrix: loc(pipX, pipY + 0.0008, pipZ, 0, 0, 0, 1.04, 0.90, 1.02),
      color: knuckleHex
    });

    // Dorsal PIP & DIP knuckle creases (pliegues de nudillos) on desktop
    if (desktop) {
      for (let c = -1; c <= 1; c += 2) {
        items.push({
          geo: new THREE.CapsuleGeometry(0.00075 * scale, f.r1 * 1.35 * scale, 1, 4),
          matrix: loc(pipX, pipY + f.r1 * 0.96, pipZ + c * 0.0017, 0, f.splay, Math.PI * 0.5, 1.0, 1.0, 0.65),
          color: creaseHex
        });
      }
      items.push({
        geo: new THREE.CapsuleGeometry(0.00065 * scale, f.r2 * 1.25 * scale, 1, 4),
        matrix: loc(dipX, dipY + f.r2 * 0.96, dipZ, 0, f.splay, Math.PI * 0.5, 1.0, 1.0, 0.65),
        color: creaseHex
      });
    }

    // Phalanx 2 (middle + distal fingertip pad resting cleanly above table)
    const seg2 = makeLimbSegment(p1, p2, f.r1 * scale, f.r2 * scale, rSegs, cSegs, 0);
    items.push({ geo: seg2.geo, matrix: seg2.matrix, color: skinHex });

    // Sculpted nail bed (lecho ungueal) + proximal cuticle rim on dorsal fingertip (desktop)
    if (desktop) {
      const nailY = tipY + f.r2 * 0.86;
      const nailZ = tipZ + f.r2 * 0.34;
      // Subtle recessed proximal nail-fold rim
      items.push({
        geo: new THREE.BoxGeometry(f.r2 * 1.44 * scale, f.r2 * 0.24 * scale, f.r2 * 0.34 * scale),
        matrix: loc(tipX, nailY + 0.0001, nailZ + f.r2 * 0.82, -f.a2, f.splay, 0),
        color: nailFoldHex
      });
      // Curved nail plate
      items.push({
        geo: new THREE.CylinderGeometry(f.r2 * 0.72 * scale, f.r2 * 0.76 * scale, f.r2 * 1.52 * scale, 6, 1, false, -Math.PI * 0.42, Math.PI * 0.84),
        matrix: loc(tipX, nailY - f.r2 * 0.44, nailZ, Math.PI * 0.5 - f.a2, f.splay, 0, 1.0, 1.0, 0.82),
        color: nailBedHex
      });
    }

    fingers[f.name] = items;
  }

  // 5th digit: Opposable thumb (pulgar opositor) emerging laterally & slightly rotated from medial palm
  const thumbItems = [];
  const tBaseX = -side * 0.032;
  const tBaseY = 0.0156;
  const tBaseZ = 0.006;
  const tIpX = -side * 0.0545;
  const tIpY = 0.0124;
  const tIpZ = -0.017;
  const tTipX = -side * 0.0640;
  const tTipY = 0.0088;
  const tTipZ = -0.041;

  thumbItems.push({
    geo: new THREE.SphereGeometry(0.0088 * (male ? 1.12 : 1.0) * scale, jSegsW, jSegsH),
    matrix: loc(tBaseX, tBaseY, tBaseZ, 0, 0, 0, 1.05, 0.90, 1.15),
    color: knuckleHex
  });
  const tSeg1 = makeLimbSegment(
    ptWorld(tBaseX, tBaseY, tBaseZ),
    ptWorld(tIpX, tIpY, tIpZ),
    0.0086 * scale,
    0.0075 * scale,
    rSegs,
    cSegs,
    0
  );
  thumbItems.push({ geo: tSeg1.geo, matrix: tSeg1.matrix, color: skinHex });
  thumbItems.push({
    geo: new THREE.SphereGeometry(0.0077 * (male ? 1.10 : 1.0) * scale, jSegsW, jSegsH),
    matrix: loc(tIpX, tIpY + 0.0006, tIpZ, 0, 0, 0, 1.04, 0.90, 1.02),
    color: knuckleHex
  });
  if (desktop) {
    thumbItems.push({
      geo: new THREE.CapsuleGeometry(0.0008 * scale, 0.010 * scale, 1, 4),
      matrix: loc(tIpX, tIpY + 0.0074, tIpZ, 0, side * 0.56, Math.PI * 0.5, 1.0, 1.0, 0.65),
      color: creaseHex
    });
  }
  const tSeg2 = makeLimbSegment(
    ptWorld(tIpX, tIpY, tIpZ),
    ptWorld(tTipX, tTipY, tTipZ),
    0.0074 * scale,
    0.0058 * scale,
    rSegs,
    cSegs,
    0
  );
  thumbItems.push({ geo: tSeg2.geo, matrix: tSeg2.matrix, color: skinHex });
  if (desktop) {
    // Angled opposable thumbnail bed
    thumbItems.push({
      geo: new THREE.BoxGeometry(0.0096 * scale, 0.0018 * scale, 0.0098 * scale),
      matrix: loc(tTipX + side * 0.0010, tTipY + 0.0050, tTipZ + 0.0030, -0.14, side * 0.42, -side * 0.24),
      color: nailBedHex
    });
  }
  fingers.thumb = thumbItems;

  return { palmItems, fingers };
}

// Append a procedural hand into targetItems (used by seated avatars):
// - desktop: sculpted curved palm + 5 anatomical fingers (4 staggered + opposable thumb + nail beds + creases)
// - phone: simplified mitten hand (palm + finger blade + opposable thumb nub, 0 individual fingers)
function appendHandItems(targetItems, side, palmPos, yawRad, scale, desktop, skinHex, isMale) {
  if (!desktop) {
    const baseM = makeMatrix(palmPos.x, palmPos.y, palmPos.z, 0, yawRad, 0);
    const loc = (px, py, pz, rx, ry, rz, sx, sy, sz) =>
      new THREE.Matrix4().multiplyMatrices(
        baseM,
        makeMatrix(px * scale, py * scale, pz * scale, rx || 0, ry || 0, rz || 0, sx, sy, sz)
      );
    const shadeHex = tintHex(skinHex, -8);
    targetItems.push(
      {
        geo: createSculptedPalmGeometry(scale, false),
        matrix: baseM.clone(),
        color: skinHex
      },
      {
        geo: new THREE.BoxGeometry(0.064 * scale, 0.014 * scale, 0.052 * scale),
        matrix: loc(0, 0.011, -0.056, 0.14, 0, 0),
        color: skinHex
      },
      {
        geo: new THREE.BoxGeometry(0.017 * scale, 0.013 * scale, 0.036 * scale),
        matrix: loc(-side * 0.042, 0.011, -0.014, 0.08, side * 0.48, 0),
        color: shadeHex
      }
    );
    return;
  }

  const parts = buildHandPartLists(side, palmPos, yawRad, scale, true, skinHex, false, isMale);
  for (let i = 0; i < parts.palmItems.length; i++) targetItems.push(parts.palmItems[i]);
  const order = ['thumb', 'index', 'middle', 'ring', 'pinky'];
  for (let k = 0; k < order.length; k++) {
    const list = parts.fingers[order[k]];
    for (let j = 0; j < list.length; j++) targetItems.push(list[j]);
  }
}

function countItemTriangles(items) {
  let tris = 0;
  for (let i = 0; i < items.length; i++) {
    const g = items[i] && items[i].geo;
    if (!g) continue;
    const idx = g.index;
    const pos = g.attributes && g.attributes.position;
    if (idx) tris += Math.floor(idx.count / 3);
    else if (pos) tris += Math.floor(pos.count / 3);
  }
  return tris;
}

// Pure-Three tapered swept ribbon/lock generator with radial head-outward alignment & underside self-shadow.
// Used for layered hair locks (mechones), volumetric eyebrow tufts, curled lashes, ear helix, and lapels.
function createSweptLockGeometry(points, widthStart, widthMid, widthEnd, thickStart, thickMid, thickEnd, lenSegs, radSegs, rootHex, midHex, tipHex, centerRef, underShadeAmt) {
  const curve = new THREE.CatmullRomCurve3(points);
  const segL = Math.max(3, lenSegs || 6);
  const segR = Math.max(4, radSegs || 6);
  const ringVerts = segR + 1;
  const totalVerts = (segL + 1) * ringVerts + 2; // +2 endcap centers
  const positions = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  const cRoot = new THREE.Color(rootHex);
  const cMid = new THREE.Color(midHex);
  const cTip = new THREE.Color(tipHex);
  const tmpCol = new THREE.Color();
  const cRef = centerRef || new THREE.Vector3(0, 0.13, 0.005);
  const shadeAmt = underShadeAmt === undefined ? 0.24 : underShadeAmt;

  const p = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const out = new THREE.Vector3();
  const side = new THREE.Vector3();
  const prevOut = new THREE.Vector3(0, 1, 0);

  let vIdx = 0;
  for (let i = 0; i <= segL; i++) {
    const t = i / segL;
    curve.getPoint(t, p);
    curve.getTangent(t, tan).normalize();

    out.subVectors(p, cRef);
    out.addScaledVector(tan, -out.dot(tan));
    if (out.lengthSq() < 1e-6) {
      out.copy(prevOut);
      out.addScaledVector(tan, -out.dot(tan));
      if (out.lengthSq() < 1e-6) out.set(0, 0, -1);
    }
    out.normalize();
    if (i > 0 && out.dot(prevOut) < 0) out.negate();
    prevOut.copy(out);
    side.crossVectors(tan, out).normalize();

    // Smooth quadratic width & thickness taper along t
    const w = t < 0.5
      ? widthStart + (widthMid - widthStart) * (t * 2)
      : widthMid + (widthEnd - widthMid) * ((t - 0.5) * 2);
    const th = t < 0.5
      ? thickStart + (thickMid - thickStart) * (t * 2)
      : thickMid + (thickEnd - thickMid) * ((t - 0.5) * 2);

    if (t < 0.5) tmpCol.copy(cRoot).lerp(cMid, t * 2);
    else tmpCol.copy(cMid).lerp(cTip, (t - 0.5) * 2);

    for (let j = 0; j <= segR; j++) {
      const a = (j / segR) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const vx = p.x + side.x * (ca * w) + out.x * (sa * th);
      const vy = p.y + side.y * (ca * w) + out.y * (sa * th);
      const vz = p.z + side.z * (ca * w) + out.z * (sa * th);
      positions[vIdx * 3] = vx;
      positions[vIdx * 3 + 1] = vy;
      positions[vIdx * 3 + 2] = vz;
      uvs[vIdx * 2] = j / segR;
      uvs[vIdx * 2 + 1] = t;

      // Darken underside (sa < 0) facing scalp for natural self-shadow
      const under = sa < 0 ? (1.0 - shadeAmt * (-sa)) : (1.0 + 0.04 * sa);
      colors[vIdx * 3] = clamp(tmpCol.r * under, 0, 1);
      colors[vIdx * 3 + 1] = clamp(tmpCol.g * under, 0, 1);
      colors[vIdx * 3 + 2] = clamp(tmpCol.b * under, 0, 1);
      vIdx++;
    }
  }

  // Start & end cap centers
  const startCapIdx = vIdx;
  curve.getPoint(0, p);
  positions[vIdx * 3] = p.x;
  positions[vIdx * 3 + 1] = p.y;
  positions[vIdx * 3 + 2] = p.z;
  colors[vIdx * 3] = cRoot.r * 0.85;
  colors[vIdx * 3 + 1] = cRoot.g * 0.85;
  colors[vIdx * 3 + 2] = cRoot.b * 0.85;
  vIdx++;

  const endCapIdx = vIdx;
  curve.getPoint(1, p);
  positions[vIdx * 3] = p.x;
  positions[vIdx * 3 + 1] = p.y;
  positions[vIdx * 3 + 2] = p.z;
  colors[vIdx * 3] = cTip.r;
  colors[vIdx * 3 + 1] = cTip.g;
  colors[vIdx * 3 + 2] = cTip.b;
  vIdx++;

  const indices = [];
  for (let i = 0; i < segL; i++) {
    const row0 = i * ringVerts;
    const row1 = (i + 1) * ringVerts;
    for (let j = 0; j < segR; j++) {
      const a = row0 + j;
      const b = row1 + j;
      const c = row1 + j + 1;
      const d = row0 + j + 1;
      indices.push(a, b, c, a, c, d);
    }
  }
  // End caps
  for (let j = 0; j < segR; j++) {
    indices.push(startCapIdx, j + 1, j);
    const lastRow = segL * ringVerts;
    indices.push(endCapIdx, lastRow + j, lastRow + j + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// High-resolution sculpted craniofacial mesh with strong geometric sexual dimorphism:
// - Male: flatter forehead, pronounced occiput, prominent supraorbital brow ridge, wide angular
//   mandible with visible gonial angle, square prominent chin, lean buccal plane, warm facial AO.
// - Female: softer vertical forehead, higher fuller cheekbones, narrower tapering jaw, softer chin.
function createSculptedHeadGeometry(isFemale, fScale, desktop, skinHex) {
  const segW = desktop ? 40 : 22;
  const segH = desktop ? 30 : 16;
  const geo = new THREE.SphereGeometry(1, segW, segH);
  const pos = geo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const baseCol = new THREE.Color(skinHex);
  const tmpCol = new THREE.Color();

  const skullCy = isFemale ? 0.132 : 0.130;
  const rx = isFemale ? 0.073 : 0.079;
  const ry = isFemale ? 0.087 : 0.091;
  const rz = isFemale ? 0.085 : 0.092;
  const eyeX = isFemale ? 0.0268 : 0.0285;
  const eyeY = isFemale ? 0.130 : 0.128;

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    const ax = Math.abs(ux);
    const sx = Math.sign(ux);

    let x = ux * rx;
    let y = skullCy + uy * ry;
    let z = 0.004 + uz * rz;

    // 1. Cranial vault sexual dimorphism (flatter male forehead + pronounced male occiput)
    if (!isFemale) {
      // Flatter, slightly broader planar male forehead above brow ridge
      if (uy > 0.20 && uz < -0.15) {
        const fhMask = clamp((uy - 0.20) / 0.65, 0, 1) * clamp((-uz - 0.15) / 0.85, 0, 1);
        z += 0.0052 * fhMask * Math.exp(-Math.pow(ax / 0.70, 2));
        x += sx * 0.0024 * fhMask * Math.exp(-Math.pow((ax - 0.55) / 0.25, 2));
      }
      // Pronounced occipital bun / back skull contour
      if (uz > 0.25) {
        const occMask = clamp((uz - 0.25) / 0.75, 0, 1) * Math.exp(-Math.pow((uy - 0.02) / 0.44, 2));
        z += 0.0085 * occMask;
      }
    } else {
      // Slightly gentler vertical female forehead & rounder upper vault
      if (uy > 0.24 && uz < -0.20) {
        const fhF = clamp((uy - 0.24) / 0.65, 0, 1) * clamp((-uz - 0.20) / 0.80, 0, 1);
        z -= 0.0018 * fhF * Math.exp(-Math.pow(ax / 0.55, 2));
      }
    }

    // 2. Lower face: mandible width, visible male gonial angle, square chin vs narrow soft female jaw
    let jawShadow = 0;
    let beardPlaneShade = 0;
    if (uy < 0.12) {
      const tLow = clamp((0.12 - uy) / 1.12, 0, 1);
      // Male keeps broader jaw lower down; female tapers smoothly to delicate chin
      const jawTaper = isFemale
        ? (1.0 - 0.37 * Math.pow(tLow, 1.24))
        : (1.0 - 0.17 * Math.pow(tLow, 1.58));
      x *= jawTaper;

      if (!isFemale) {
        // Pronounced masculine gonial angle (posterior-lateral jaw corner visible in front & 3/4 view)
        const gonial = Math.exp(-Math.pow((uy + 0.54) / 0.20, 2)) *
                       Math.exp(-Math.pow((ax - 0.76) / 0.24, 2)) *
                       clamp((0.38 - uz) / 0.85, 0, 1);
        x += sx * 0.0092 * gonial;
        y -= 0.0038 * gonial;
        z -= 0.0022 * gonial;

        // Crisp square male mandibular ramus ridge connecting gonial corner to square chin
        const jawLine = Math.exp(-Math.pow((uy + 0.68) / 0.16, 2)) *
                        clamp((-uz + 0.22) / 0.95, 0, 1) *
                        Math.exp(-Math.pow((ax - 0.46) / 0.34, 2));
        x += sx * 0.0052 * jawLine;
        z -= 0.0046 * jawLine;
      }

      // Chin projection & mental shape
      if (uz < 0.10) {
        const frontMask = clamp((-uz + 0.10) / 1.10, 0, 1);
        if (!isFemale) {
          // Broad, square, forward-projected male chin (mental protuberance)
          const chinBroad = Math.exp(-Math.pow((uy + 0.76) / 0.24, 2)) *
                            Math.exp(-Math.pow(ax / 0.44, 4)) * Math.pow(frontMask, 1.25);
          z -= 0.0175 * chinBroad;
          y -= 0.0030 * chinBroad;
          // Square chin corner shoulders at |x| ~ 0.016
          const chinCorner = Math.exp(-Math.pow((uy + 0.82) / 0.16, 2)) *
                             Math.exp(-Math.pow((ax - 0.24) / 0.16, 2)) * frontMask;
          x += sx * 0.0042 * chinCorner;
          z -= 0.0042 * chinCorner;
          // Crisp mentolabial groove right below lower lip
          const cleft = Math.exp(-Math.pow((y - 0.064) / 0.0065, 2)) *
                        Math.exp(-Math.pow(x / 0.022, 2)) * Math.pow(frontMask, 1.4);
          z += 0.0036 * cleft;
          // Subtle mature lower-face plane contrast (clean-shaven masculine jaw definition)
          beardPlaneShade = Math.exp(-Math.pow((uy + 0.62) / 0.30, 2)) *
                            clamp((-uz + 0.20) / 1.0, 0, 1) * 0.55;
        } else {
          // Soft, narrow, gently rounded female chin
          const chinF = Math.exp(-Math.pow((uy + 0.74) / 0.30, 2)) *
                        Math.exp(-Math.pow(ax / 0.32, 2)) * Math.pow(frontMask, 1.35);
          z -= 0.0110 * chinF;
          const chinTipF = Math.exp(-Math.pow((uy + 0.90) / 0.15, 2)) *
                           Math.exp(-Math.pow(ax / 0.24, 2)) * frontMask;
          z -= 0.0032 * chinTipF;
        }
      }

      // Submental tuck & rear occipital base cleanly meeting the neck
      if (uz > 0.12) {
        const backMask = clamp((uz - 0.12) / 0.88, 0, 1);
        z -= (isFemale ? 0.014 : 0.017) * Math.pow(tLow, 1.2) * backMask;
      }
      if (uy < -0.78) {
        jawShadow = clamp((-uy - 0.78) / 0.22, 0, 1);
      }
    }

    // 3. Facial planes on front hemisphere (brow ridge, orbits, cheekbones, buccal hollow, philtrum)
    let socketShade = 0;
    let cheekWarmth = 0;
    let browUnderShade = 0;
    let foldShade = 0;

    if (uz < 0.12) {
      const frontW = clamp((-uz + 0.05) / 1.0, 0, 1);

      // Temple hollowing lateral to forehead/brows
      const temple = Math.exp(-Math.pow((ax - 0.82) / 0.18, 2)) *
                     Math.exp(-Math.pow((uy - 0.18) / 0.22, 2)) * frontW;
      x -= sx * (isFemale ? 0.0024 : 0.0036) * temple;

      // Deep sculpted orbital eye sockets
      const dxEye = (Math.abs(x) - eyeX) / (isFemale ? 0.0168 : 0.0172);
      const dyEye = (y - eyeY) / (isFemale ? 0.0132 : 0.0124);
      const orbit = Math.exp(-(dxEye * dxEye + dyEye * dyEye)) * Math.pow(frontW, 1.45);
      z += (isFemale ? 0.0098 : 0.0118) * orbit;
      socketShade = orbit;

      // Supraorbital brow ridge & glabella relief (strongly pronounced on male, gentle on female)
      const browY = isFemale ? 0.147 : 0.143;
      const brow = Math.exp(-Math.pow((y - browY) / (isFemale ? 0.010 : 0.0095), 2)) *
                   Math.exp(-Math.pow(x / (isFemale ? 0.044 : 0.050), 2)) * Math.pow(frontW, 1.35);
      z -= (isFemale ? 0.0020 : 0.0076) * brow;
      // Shadow right beneath the overhanging male brow ridge
      if (!isFemale) {
        browUnderShade = Math.exp(-Math.pow((y - 0.1365) / 0.0065, 2)) *
                         Math.exp(-Math.pow(x / 0.044, 2)) * Math.pow(frontW, 1.4);
      }

      // Cheekbones (zygomatic arch): higher & rounder on female; broader & sculpted with buccal hollow on male
      const chkX = isFemale ? 0.039 : 0.045;
      const chkY = isFemale ? 0.114 : 0.107;
      const dxChk = (Math.abs(x) - chkX) / 0.0175;
      const dyChk = (y - chkY) / 0.0155;
      const cheek = Math.exp(-(dxChk * dxChk + dyChk * dyChk)) * frontW;
      z -= (isFemale ? 0.0052 : 0.0040) * cheek;
      x += sx * (isFemale ? 0.0030 : 0.0042) * cheek;
      cheekWarmth = cheek;

      // Subtle lean male buccal hollow below zygomatic arch
      if (!isFemale) {
        const dxBuc = (Math.abs(x) - 0.046) / 0.015;
        const dyBuc = (y - 0.088) / 0.014;
        const buccal = Math.exp(-(dxBuc * dxBuc + dyBuc * dyBuc)) * frontW;
        x -= sx * 0.0028 * buccal;
        z += 0.0026 * buccal;
        foldShade += buccal * 0.38;
      }

      // Subtle nasolabial & mouth barrel curve so lips rest naturally on facial planes
      const mouthPadY = isFemale ? 0.080 : 0.078;
      const mouthPad = Math.exp(-Math.pow((y - mouthPadY) / 0.016, 2)) *
                       Math.exp(-Math.pow(x / 0.028, 2)) * Math.pow(frontW, 1.5);
      z -= (isFemale ? 0.0042 : 0.0038) * mouthPad;

      // Philtrum dimple between nose base and upper lip Cupid's bow
      const philtrum = Math.exp(-Math.pow((y - (mouthPadY + 0.010)) / 0.005, 2)) *
                       Math.exp(-Math.pow(x / 0.0042, 2)) * Math.pow(frontW, 1.6);
      z += 0.0018 * philtrum;
      foldShade += philtrum * 0.35;
    }

    pos.setXYZ(i, x * fScale, y * fScale, z * fScale);

    // Rich warm per-vertex facial coloring (orbital AO, brow shadow, cheek blood warmth, under-chin shadow)
    const shade = 1.0 - 0.14 * socketShade - 0.09 * browUnderShade - 0.11 * jawShadow - 0.06 * foldShade - 0.045 * beardPlaneShade;
    tmpCol.copy(baseCol);
    const blush = isFemale ? 0.036 : 0.022;
    tmpCol.r = clamp(tmpCol.r * shade + blush * cheekWarmth - 0.010 * beardPlaneShade, 0, 1);
    tmpCol.g = clamp(tmpCol.g * shade + 0.004 * cheekWarmth - 0.006 * beardPlaneShade, 0, 1);
    tmpCol.b = clamp(tmpCol.b * shade - 0.008 * cheekWarmth + 0.004 * beardPlaneShade, 0, 1);
    cols[i * 3] = tmpCol.r;
    cols[i * 3 + 1] = tmpCol.g;
    cols[i * 3 + 2] = tmpCol.b;
  }

  pos.needsUpdate = true;
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  return geo;
}

// Layer 1 Hair Scalp Cap: sculpted hairline with clear male temporal recessions (entradas temporales)
// vs soft higher rounded feminine hairline, plus dark root-shadow along perimeter.
function createSculptedHairCapGeometry(isFemale, fScale, desktop, hairBaseHex) {
  const segW = desktop ? 36 : 20;
  const segH = desktop ? 16 : 10;
  const geo = new THREE.SphereGeometry(1, segW, segH, 0, Math.PI * 2, 0, Math.PI * (isFemale ? 0.50 : 0.54));
  const pos = geo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const baseCol = new THREE.Color(hairBaseHex);
  const rootCol = new THREE.Color(tintHex(hairBaseHex, -16));
  const crownCol = new THREE.Color(tintHex(hairBaseHex, 10));
  const tmpCol = new THREE.Color();

  const rx = (isFemale ? 0.077 : 0.082) * fScale;
  const ry = (isFemale ? 0.089 : 0.091) * fScale;
  const rz = (isFemale ? 0.089 : 0.0955) * fScale;
  const tilt = isFemale ? 0.36 : 0.32;
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    const ax = Math.abs(ux);

    let x = ux * rx;
    let y = uy * ry;
    let z = uz * rz;

    // Slight male occipital follow on back of cap
    if (!isFemale && uz > 0.25) {
      z += 0.0055 * fScale * clamp((uz - 0.25) / 0.75, 0, 1);
    }

    // Tilt cap backward so forehead is cleanly open and occiput is covered
    const ty = y * ct - z * st;
    const tz = y * st + z * ct;
    y = ty + (isFemale ? 0.146 : 0.144) * fScale;
    z = tz + (isFemale ? 0.008 : 0.009) * fScale;

    // Contoured hairline along front rim (uz < -0.05)
    const rimWeight = clamp((0.42 - uy) / 0.45, 0, 1);
    const frontWeight = clamp((-uz - 0.05) / 0.85, 0, 1);
    if (rimWeight > 0 && frontWeight > 0) {
      if (isFemale) {
        // Soft high rounded feminine hairline with delicate off-center part curve
        const partCurve = 0.0050 * Math.exp(-Math.pow((ux + 0.22) / 0.18, 2)) +
                          0.0030 * Math.exp(-Math.pow(ux / 0.55, 2));
        y += partCurve * fScale * rimWeight * frontWeight;
        z += 0.0052 * fScale * rimWeight * frontWeight;
      } else {
        // Natural masculine hairline with smooth temporal recessions (entradas temporales at |ux| ~ 0.55)
        const temporalRecess = 0.0135 * Math.exp(-Math.pow((ax - 0.56) / 0.22, 2));
        const centralForelock = -0.0038 * Math.exp(-Math.pow(ux / 0.34, 2));
        y += (temporalRecess + centralForelock) * fScale * rimWeight * frontWeight;
        z += (0.0042 + 0.0080 * Math.exp(-Math.pow((ax - 0.56) / 0.22, 2))) * fScale * rimWeight * frontWeight;
      }
    }

    const wave = Math.sin(ux * 10.0 + uz * 6.0) * 0.0010 * fScale * (1.0 - rimWeight * 0.7);
    y += wave;

    pos.setXYZ(i, x, y, z);

    const rootMix = clamp(rimWeight * 0.65 + (1.0 - clamp(uy, 0, 1)) * 0.20, 0, 1);
    const crownMix = clamp((uy - 0.55) / 0.45, 0, 1) * 0.40;
    tmpCol.copy(baseCol).lerp(rootCol, rootMix).lerp(crownCol, crownMix);
    cols[i * 3] = tmpCol.r;
    cols[i * 3 + 1] = tmpCol.g;
    cols[i * 3 + 2] = tmpCol.b;
  }

  pos.needsUpdate = true;
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  return geo;
}

// Interpolate lathe torso radius R(y) directly from its profile points
function sampleTorsoRadius(pts, y) {
  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    if (y >= p0.y && y <= p1.y) {
      const span = p1.y - p0.y;
      const t = span > 1e-6 ? (y - p0.y) / span : 0;
      return p0.x + (p1.x - p0.x) * t;
    }
  }
  return pts[pts.length - 1].x;
}

// Build a curved dress-shirt V-insert conforming exactly to the torso lathe surface (zero Z-fighting!)
function createCurvedShirtBibGeometry(pts, zScale, vBottomY, vTopY, halfAngleTop, radialOff, segX, segY, shirtHex) {
  const sX = Math.max(4, segX || 10);
  const sY = Math.max(4, segY || 10);
  const cols = sX + 1;
  const rows = sY + 1;
  const totalVerts = rows * cols;
  const positions = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const baseCol = new THREE.Color(shirtHex);
  const edgeCol = new THREE.Color(tintHex(shirtHex, -16));
  const tmpCol = new THREE.Color();

  let k = 0;
  for (let r = 0; r <= sY; r++) {
    const v = r / sY; // 0 = V bottom -> 1 = collar top
    const y = vBottomY + (vTopY - vBottomY) * v;
    const rad = sampleTorsoRadius(pts, y) + radialOff;
    const halfAng = Math.max(0.02, halfAngleTop * Math.pow(v, 0.92));
    for (let c = 0; c <= sX; c++) {
      const u = (c / sX) * 2 - 1; // -1..+1
      const phi = u * halfAng;
      const x = rad * Math.sin(phi);
      const z = -rad * zScale * Math.cos(phi);
      positions[k * 3] = x;
      positions[k * 3 + 1] = y;
      positions[k * 3 + 2] = z;
      uvs[k * 2] = c / sX;
      uvs[k * 2 + 1] = v;
      // Subtle ambient shadow right inside lapel edges
      const edgeMix = Math.pow(Math.abs(u), 2.4) * 0.75;
      tmpCol.copy(baseCol).lerp(edgeCol, edgeMix);
      colors[k * 3] = tmpCol.r;
      colors[k * 3 + 1] = tmpCol.g;
      colors[k * 3 + 2] = tmpCol.b;
      k++;
    }
  }
  const indices = [];
  for (let r = 0; r < sY; r++) {
    for (let c = 0; c < sX; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      // Outward facing toward -Z (cross of +X and +Y is +Z, so reverse to face -Z!)
      indices.push(a, d, e, a, e, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Sculpted anatomical neck cylinder with integrated subtle male Adam's apple + SCM muscle ridges
function createSculptedNeckGeometry(isFemale, neckTopR, neckBotR, neckH, neckBotY, desktop, skinHex) {
  const segR = desktop ? 24 : 12;
  const segH = desktop ? 10 : 6;
  const geo = new THREE.CylinderGeometry(neckTopR, neckBotR, neckH, segR, segH);
  const pos = geo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const baseCol = new THREE.Color(skinHex);
  const tmpCol = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i); // -neckH/2 .. +neckH/2
    let z = pos.getZ(i);
    const v = clamp((y + neckH * 0.5) / neckH, 0, 1); // 0 = base, 1 = top
    const ang = Math.atan2(x, -z); // 0 = straight forward (-Z)
    const frontW = Math.max(0, Math.cos(ang));

    // Gentle oval cross-section (slightly wider side-to-side on male)
    x *= isFemale ? 1.0 : 1.05;
    z *= isFemale ? 0.98 : 0.96;

    let shade = 1.0 - 0.10 * Math.pow(v, 2.0) * frontW; // soft under-chin cast shadow at top of neck

    // Subtle integrated Adam's apple (thyroid cartilage) on male neck
    if (!isFemale && frontW > 0.3) {
      const adams = Math.exp(-Math.pow((v - 0.52) / 0.14, 2)) * Math.exp(-Math.pow(ang / 0.36, 2));
      z -= 0.0044 * adams;
      const subShadow = Math.exp(-Math.pow((v - 0.36) / 0.11, 2)) * Math.exp(-Math.pow(ang / 0.42, 2));
      shade -= 0.06 * subShadow;
    }

    // Subtle sternocleidomastoid (SCM) muscle ridges descending obliquely from behind ears to sternal notch
    const absAng = Math.abs(ang);
    const scmTargetAng = 0.28 + 0.85 * v;
    const scm = Math.exp(-Math.pow((absAng - scmTargetAng) / 0.22, 2)) * Math.sin(v * Math.PI);
    const scmAmp = isFemale ? 0.0018 : 0.0034;
    const rLen = Math.hypot(x, z) || 1e-4;
    x += (x / rLen) * scmAmp * scm;
    z += (z / rLen) * scmAmp * scm;

    // Subtle hollow in anterior suprasternal triangle between SCM muscles
    const hollow = Math.exp(-Math.pow((v - 0.16) / 0.16, 2)) * Math.exp(-Math.pow(ang / 0.30, 2));
    z += 0.0032 * hollow;
    shade -= 0.08 * hollow;

    pos.setXYZ(i, x, y, z);
    tmpCol.copy(baseCol);
    tmpCol.r = clamp(tmpCol.r * shade, 0, 1);
    tmpCol.g = clamp(tmpCol.g * shade, 0, 1);
    tmpCol.b = clamp(tmpCol.b * shade, 0, 1);
    cols[i * 3] = tmpCol.r;
    cols[i * 3 + 1] = tmpCol.g;
    cols[i * 3 + 2] = tmpCol.b;
  }

  pos.needsUpdate = true;
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  return geo;
}

// Tailored anatomical torso lathe:
// - Male: clear athletic V-taper (broad chest -> trim waist -> narrow hips)
// - Female: refined tailored blazer curve (narrow shoulders/upper chest -> nipped waist -> balanced hips)
function createTorsoGeometry(sex, desktop) {
  const isFemale = sex === 'female';
  const hipR = isFemale ? 0.158 : 0.143;
  const waistR = isFemale ? 0.120 : 0.145;
  const chestR = isFemale ? 0.148 : 0.186;
  const topY = isFemale ? 0.506 : 0.528;
  const zScale = isFemale ? 0.58 : 0.59;
  const pts = isFemale
    ? [
        new THREE.Vector2(0.0, 0.045),
        new THREE.Vector2(hipR * 0.96, 0.062),
        new THREE.Vector2(hipR, 0.105),
        new THREE.Vector2(hipR * 0.85, 0.158),
        new THREE.Vector2(waistR, 0.222),
        new THREE.Vector2(chestR * 0.88, 0.296),
        new THREE.Vector2(chestR * 0.99, 0.365),
        new THREE.Vector2(chestR * 0.96, 0.422),
        new THREE.Vector2(chestR * 0.90, 0.464),
        new THREE.Vector2(chestR * 0.62, 0.492),
        new THREE.Vector2(0.048, topY),
        new THREE.Vector2(0.0, topY)
      ]
    : [
        new THREE.Vector2(0.0, 0.045),
        new THREE.Vector2(hipR * 0.95, 0.065),
        new THREE.Vector2(hipR, 0.112),
        new THREE.Vector2(waistR * 0.98, 0.175),
        new THREE.Vector2(waistR, 0.238),
        new THREE.Vector2(chestR * 0.86, 0.312),
        new THREE.Vector2(chestR * 0.96, 0.386),
        new THREE.Vector2(chestR * 1.00, 0.442),
        new THREE.Vector2(chestR * 1.02, 0.486),
        new THREE.Vector2(chestR * 0.74, 0.514),
        new THREE.Vector2(0.064, topY),
        new THREE.Vector2(0.0, topY)
      ];
  const geo = new THREE.LatheGeometry(pts, desktop ? 24 : 14);
  geo.scale(1.0, 1.0, zScale);
  geo.computeVertexNormals();
  return { geo, pts, zScale, chestR, waistR, hipR, topY };
}

// High-detail procedural human avatars (SPK3D-10):
// - Unmistakable geometric sexual dimorphism (craniofacial structure, V-taper shoulder/hip ratio,
//   neck/Adam's apple/trapezius, layered hair with male temporal recessions vs female framing locks)
// - Named silhouette meshes (_shoulders, _hips), >= 6 named facial meshes, >= 3 named hair layers
// - GPU scene-graph hierarchy for head gaze & jaw mouth-sync (zero per-frame JS vertex skinning!)
// - Professional exam attire: tailored blazer with 3D notched lapels, dress shirt with collar/placket/
//   buttons/cuffs with thickness, tailored trousers, leather dress shoes with soles & laces.
function buildAvatar(cfg, sharedGeos, shadows, mobile) {
  const desktop = !mobile;
  const sex = cfg.name === 'assessor' ? 'male' : normalizeSex(cfg.sex);
  const isFemale = sex === 'female';
  const clothColor = cfg.clothPalette ? (cfg.clothPalette[sex] || cfg.clothColor) : cfg.clothColor;
  const shirtColor = cfg.shirtPalette ? (cfg.shirtPalette[sex] || cfg.shirtColor) : (cfg.shirtColor || (isFemale ? 0xf2ede7 : 0xeeece6));
  const trouserColor = cfg.trouserColor || (isFemale ? 0x252a34 : 0x1f232c);
  const shoeColor = cfg.shoeColor || 0x201815;
  const ownedGeos = [];
  const ownedMats = [];

  const root = new THREE.Group();
  root.name = cfg.name;

  const torsoGroup = new THREE.Group();
  torsoGroup.name = cfg.name + '_torso';
  root.add(torsoGroup);

  const torsoInfo = createTorsoGeometry(sex, desktop);
  const torsoTopY = torsoInfo.topY;
  const shoulderLocalY = isFemale ? 0.466 : 0.488;
  const headPivotY = isFemale ? 0.522 : 0.544;
  const fScale = isFemale ? 0.935 : 1.015;
  const mouthLocalY = (isFemale ? 0.080 : 0.077) * fScale;
  const mouthLocalZ = (isFemale ? -0.078 : -0.084) * fScale;

  // Head & jaw hierarchy (all facial & hair meshes rotate natively on GPU)
  const headGroup = new THREE.Group();
  headGroup.name = cfg.name + '_head';
  headGroup.position.set(0, headPivotY, 0);
  headGroup.rotation.order = 'YXZ';
  torsoGroup.add(headGroup);

  // Mouth amplitude telemetry proxy (preserves exact __debug.state().mouthOpen contract)
  const mouthProxy = new THREE.Object3D();
  mouthProxy.name = 'mouth';
  mouthProxy.position.set(0, mouthLocalY, mouthLocalZ);
  mouthProxy.scale.y = MOUTH_BASE_SCALE;
  headGroup.add(mouthProxy);

  // Hinged jaw pivot so lower lip opens smoothly along the lower face without detaching onto the chin
  const jawPivotY = 0.092 * fScale;
  const jawPivotZ = -0.050 * fScale;
  const jawGroup = new THREE.Group();
  jawGroup.name = cfg.name + '_jaw';
  jawGroup.position.set(0, jawPivotY, jawPivotZ);
  headGroup.add(jawGroup);

  // Materials: warm variable-roughness skin, darker satin hair, matte wool/cotton suiting, glossy cornea
  const skinFaceMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.50,
    metalness: 0.0,
    sheen: 0.22,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color(0xffbfa0),
    clearcoat: 0.06,
    clearcoatRoughness: 0.58
  });
  const skinBodyMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.0,
    sheen: 0.14,
    sheenRoughness: 0.80,
    sheenColor: new THREE.Color(0xffc9ae)
  });
  const lipMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.34,
    metalness: 0.0,
    clearcoat: 0.18,
    clearcoatRoughness: 0.36,
    sheen: 0.12,
    sheenColor: new THREE.Color(0xe89088)
  });
  const clothMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.89,
    metalness: 0.02
  });
  const hairMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.39,
    metalness: 0.03,
    clearcoat: 0.08,
    clearcoatRoughness: 0.48,
    sheen: 0.24,
    sheenRoughness: 0.50,
    sheenColor: new THREE.Color(0x9a8878)
  });
  const eyeMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.06,
    metalness: 0.02,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04
  });
  ownedMats.push(skinFaceMat, skinBodyMat, lipMat, clothMat, hairMat, eyeMat);

  // =========================================================================
  // 1. SILHOUETTE MESHES: SHOULDERS (_shoulders) & HIPS (_hips) + CLOTHING (_clothing)
  //    Male ratio >= 1.35 (~1.44); Female ratio <= 1.10 (~1.03) measured via Box3
  // =========================================================================
  const jacketLight = tintHex(clothColor, 10);
  const jacketShade = tintHex(clothColor, -14);
  const jacketDeep = tintHex(clothColor, -24);
  const shirtShadow = tintHex(shirtColor, -14);
  const shirtBright = tintHex(shirtColor, 6);
  const buttonColor = isFemale ? 0xd8d2c8 : 0x262930;
  const shirtBtnColor = 0xf4f1ea;
  const beltColor = 0x1b1613;
  const soleColor = 0x141416;
  const laceColor = 0x100e0d;
  const sockColor = 0x1c2026;

  // 1a. Named SHOULDERS mesh (tailored blazer shoulder yoke + clothed trapezius slope + smooth deltoid caps)
  const shoulderItems = [];
  const deltoidX = isFemale ? 0.136 : 0.172;
  const deltoidRx = isFemale ? 0.032 : 0.041; // Male outer = 0.213 (w=0.426); Female outer = 0.168 (w=0.336)
  const deltoidRy = isFemale ? 0.038 : 0.044;
  const deltoidRz = isFemale ? 0.040 : 0.047;
  const pose = cfg.armPose;
  const shL = new THREE.Vector3(-deltoidX, shoulderLocalY - 0.012, pose.shL.z);
  const shR = new THREE.Vector3(deltoidX, shoulderLocalY - 0.012, pose.shR.z);

  // Continuous tailored shoulder yoke arch bridging across upper BACK & shoulders (cleanly behind front shirt V!)
  shoulderItems.push({
    geo: createSweptLockGeometry(
      [
        new THREE.Vector3(-deltoidX - deltoidRx * 0.30, shoulderLocalY - 0.010, 0.004),
        new THREE.Vector3(-deltoidX * 0.56, shoulderLocalY + (isFemale ? 0.014 : 0.024), 0.016),
        new THREE.Vector3(0, torsoTopY - 0.004, 0.032),
        new THREE.Vector3(deltoidX * 0.56, shoulderLocalY + (isFemale ? 0.014 : 0.024), 0.016),
        new THREE.Vector3(deltoidX + deltoidRx * 0.30, shoulderLocalY - 0.010, 0.004)
      ],
      deltoidRz * 0.84, deltoidRz * 0.58, deltoidRz * 0.84,
      isFemale ? 0.024 : 0.028, isFemale ? 0.022 : 0.026, isFemale ? 0.024 : 0.028,
      desktop ? 14 : 8, desktop ? 10 : 6,
      clothColor, jacketLight, clothColor,
      new THREE.Vector3(0, 0.32, 0.02), 0.14
    ),
    color: clothColor
  });
  // Structured tailored blazer shoulder caps blended seamlessly into sleeve heads
  for (let s = -1; s <= 1; s += 2) {
    shoulderItems.push({
      geo: new THREE.SphereGeometry(1, desktop ? 12 : 8, desktop ? 9 : 6),
      matrix: makeMatrix(s * deltoidX, shoulderLocalY - 0.008, 0.002, 0, 0, s * (isFemale ? -0.22 : -0.10), deltoidRx, deltoidRy, deltoidRz),
      color: clothColor
    });
  }
  const shouldersGeo = mergeGeometries(shoulderItems, true);
  shouldersGeo.computeBoundingBox();
  ownedGeos.push(shouldersGeo);
  const shouldersMesh = new THREE.Mesh(shouldersGeo, clothMat);
  shouldersMesh.name = cfg.name + '_shoulders';
  shouldersMesh.castShadow = shadows;
  shouldersMesh.receiveShadow = shadows;
  torsoGroup.add(shouldersMesh);

  // 1b. Named HIPS mesh (tailored trouser pelvis/hip seat, counter-rotated for level seating)
  const lowerCompM = makeMatrix(0, 0, 0, -(cfg.leanX || 0), 0, 0);
  const lowerM = (px, py, pz, rx, ry, rz, sx, sy, sz) =>
    new THREE.Matrix4().multiplyMatrices(lowerCompM, makeMatrix(px, py, pz, rx, ry, rz, sx, sy, sz));
  const lowerLimb = (p0, p1, r0, r1, segs, caps) => {
    const seg = makeLimbSegment(p0, p1, r0, r1, segs, caps, 0);
    seg.matrix.premultiply(lowerCompM);
    return seg;
  };

  const hipOuterR = isFemale ? 0.163 : 0.145; // Male w=0.290 (ratio 0.426/0.290=1.47); Female w=0.326 (ratio 0.336/0.326=1.03)
  const hipsItems = [
    {
      geo: new THREE.CylinderGeometry(hipOuterR * 0.98, hipOuterR, 0.105, desktop ? 22 : 12),
      matrix: lowerM(0, 0.048, 0.005, 0, 0, 0, 1.0, 1.0, isFemale ? 0.66 : 0.65),
      color: trouserColor
    },
    {
      geo: new THREE.CylinderGeometry(hipOuterR * 0.96, hipOuterR * 0.98, 0.028, desktop ? 20 : 12),
      matrix: lowerM(0, 0.110, 0.003, 0, 0, 0, 1.0, 1.0, isFemale ? 0.63 : 0.63),
      color: beltColor
    }
  ];
  const hipsGeo = mergeGeometries(hipsItems, true);
  hipsGeo.computeBoundingBox();
  ownedGeos.push(hipsGeo);
  const hipsMesh = new THREE.Mesh(hipsGeo, clothMat);
  hipsMesh.name = cfg.name + '_hips';
  hipsMesh.castShadow = shadows;
  hipsMesh.receiveShadow = shadows;
  torsoGroup.add(hipsMesh);

  // Measure real bounding-box widths in torsoGroup local space
  const shoulderWidth = shouldersGeo.boundingBox.max.x - shouldersGeo.boundingBox.min.x;
  const hipWidth = hipsGeo.boundingBox.max.x - hipsGeo.boundingBox.min.x;

  // 1c. Tailored Professional Exam Clothing (_clothing):
  //     Blazer body, 3D notched lapels, crisp dress shirt V-bib + placket + buttons + thick collar,
  //     sleeves + blazer cuffs + crisp protruding shirt cuffs, trousers + knees, dress shoes with soles & laces
  const clothItems = [];
  clothItems.push({ geo: torsoInfo.geo, color: clothColor });

  // Tailored blazer upper-back & jacket hem skirt
  clothItems.push({
    geo: new THREE.CylinderGeometry(torsoInfo.waistR * 0.99, torsoInfo.hipR * 1.03, 0.115, desktop ? 20 : 12),
    matrix: makeMatrix(0, 0.165, 0.003, 0, 0, 0, 1.0, 1.0, isFemale ? 0.60 : 0.61),
    color: clothColor
  });

  // Helper placing points cleanly on the curved outer torso surface at radial offset dr
  const torsoSurfPt = (y, phi, dr) => {
    const rad = sampleTorsoRadius(torsoInfo.pts, y) + (dr || 0);
    return new THREE.Vector3(
      rad * Math.sin(phi),
      y,
      -rad * torsoInfo.zScale * Math.cos(phi)
    );
  };

  // Curved dress-shirt V-insert conforming smoothly to the chest contour (ZERO floating or Z-fighting!)
  const vBottomY = isFemale ? 0.272 : 0.282;
  const vTopY = torsoTopY - 0.012;
  const vHalfAngleTop = isFemale ? 0.44 : 0.45;
  clothItems.push({
    geo: createCurvedShirtBibGeometry(
      torsoInfo.pts, torsoInfo.zScale, vBottomY, vTopY, vHalfAngleTop, 0.0040,
      desktop ? 10 : 6, desktop ? 10 : 6, shirtColor
    ),
    color: shirtColor
  });

  // Shirt standing collar with real thickness wrapping smoothly around neck base
  const colR = isFemale ? 0.047 : 0.060;
  const colY = torsoTopY + 0.006;
  const colSegs = desktop ? 18 : 10;
  clothItems.push({
    geo: new THREE.CylinderGeometry(colR * 1.00, colR * 1.12, 0.032, colSegs, 1, false, -Math.PI * 0.80, Math.PI * 1.60),
    matrix: makeMatrix(0, colY, 0.008),
    color: shirtBright
  });

  // Tailored blazer back-collar roll wrapping cleanly around the BACK & SIDES of the shirt collar (open in front!)
  const collarBackPts = [];
  const cbN = desktop ? 9 : 5;
  for (let i = 0; i <= cbN; i++) {
    const t = i / cbN; // 0 = left front collar -> 0.5 = center back -> 1 = right front collar
    const ang = -Math.PI * 0.68 + t * Math.PI * 1.36; // 0 = +Z (back), +-0.68*PI = front sides
    const rRoll = colR * 1.18;
    collarBackPts.push(new THREE.Vector3(
      Math.sin(ang) * rRoll,
      colY - 0.003 - 0.010 * Math.pow(Math.abs(t - 0.5) * 2, 1.8),
      0.008 + Math.cos(ang) * rRoll
    ));
  }
  clothItems.push({
    geo: createSweptLockGeometry(
      collarBackPts,
      0.010, 0.013, 0.010,
      0.009, 0.011, 0.009,
      desktop ? 12 : 6, desktop ? 6 : 4,
      jacketShade, clothColor, jacketShade,
      new THREE.Vector3(0, colY - 0.02, 0.008), 0.18
    ),
    color: clothColor
  });

  // Folded crisp shirt collar points with real thickness tucked neatly beneath blazer lapels
  for (let s = -1; s <= 1; s += 2) {
    const cp = torsoSurfPt(vTopY - 0.004, s * 0.24, 0.007);
    clothItems.push({
      geo: new THREE.BoxGeometry(isFemale ? 0.036 : 0.044, 0.022, 0.0065),
      matrix: makeMatrix(cp.x, colY - 0.015, cp.z, 0.36, -s * 0.34, -s * 0.36),
      color: shirtBright
    });
  }

  // Shirt vertical placket (tapeta de camisa) following chest curve + 3 buttons
  const placketPts = [];
  for (let i = 0; i <= 4; i++) {
    const y = vBottomY + 0.008 + (vTopY - vBottomY - 0.014) * (i / 4);
    placketPts.push(torsoSurfPt(y, 0, 0.0065));
  }
  clothItems.push({
    geo: createSweptLockGeometry(
      placketPts,
      0.010, 0.010, 0.010,
      0.0032, 0.0032, 0.0032,
      desktop ? 8 : 4, 4,
      shirtShadow, shirtShadow, shirtShadow,
      new THREE.Vector3(0, 0.38, 0.05), 0.12
    ),
    color: shirtShadow
  });
  for (let b = 0; b < 3; b++) {
    const by = vBottomY + 0.036 + b * ((vTopY - vBottomY - 0.058) * 0.45);
    const bp = torsoSurfPt(by, 0, 0.0098);
    clothItems.push({
      geo: new THREE.CylinderGeometry(0.0040, 0.0040, 0.0032, desktop ? 8 : 6),
      matrix: makeMatrix(bp.x, bp.y, bp.z, Math.PI * 0.5, 0, 0),
      color: shirtBtnColor
    });
  }

  // Optional crisp tailored necktie for male examiner following exact chest curve
  if (!isFemale && cfg.tieColor) {
    const tieDark = tintHex(cfg.tieColor, -14);
    const knotPt = torsoSurfPt(vTopY - 0.008, 0, 0.010);
    clothItems.push({
      geo: new THREE.CylinderGeometry(0.0105, 0.0075, 0.020, 6),
      matrix: makeMatrix(knotPt.x, knotPt.y + 0.002, knotPt.z, 0.18, 0, 0, 1.12, 1.0, 0.65),
      color: tieDark
    });
    const tiePts = [];
    for (let i = 0; i <= 4; i++) {
      const y = vTopY - 0.016 - (vTopY - vBottomY - 0.020) * (i / 4);
      tiePts.push(torsoSurfPt(y, 0, 0.0105));
    }
    clothItems.push({
      geo: createSweptLockGeometry(
        tiePts,
        0.008, 0.013, 0.014,
        0.0035, 0.0038, 0.0035,
        desktop ? 8 : 4, 4,
        tieDark, cfg.tieColor, cfg.tieColor,
        new THREE.Vector3(0, 0.38, 0.05), 0.14
      ),
      color: cfg.tieColor
    });
  }

  // 3D Tailored Blazer Notched Lapels (solapas del saco) hugging the exact curved shirt V-border
  const lapelW = isFemale ? 0.022 : 0.028;
  for (let s = -1; s <= 1; s += 2) {
    const lapelPts = [];
    const lSteps = 5;
    for (let i = 0; i <= lSteps; i++) {
      const u = i / lSteps; // 0 = top collar side -> 1 = V button stance
      const v = 1.0 - u;
      const y = vBottomY + (vTopY - vBottomY) * v;
      const phi = s * (Math.max(0.04, vHalfAngleTop * Math.pow(v, 0.92)) + 0.07 * (0.4 + 0.6 * v));
      const pSurf = torsoSurfPt(y, phi, 0.0078);
      if (i === 0) {
        pSurf.y = colY - 0.010;
      }
      lapelPts.push(pSurf);
    }
    clothItems.push({
      geo: createSweptLockGeometry(
        lapelPts,
        lapelW * 0.56, lapelW, lapelW * 0.42,
        0.0068, 0.0082, 0.0056,
        desktop ? 10 : 6, desktop ? 6 : 4,
        jacketLight, jacketLight, clothColor,
        new THREE.Vector3(0, 0.38, 0.04), 0.24
      ),
      color: jacketLight
    });
    // Crisp tailored lapel notch detail on upper chest
    if (desktop) {
      const nPt = torsoSurfPt(vTopY - 0.052, s * (vHalfAngleTop * 0.85 + 0.14), 0.0085);
      clothItems.push({
        geo: new THREE.BoxGeometry(lapelW * 0.72, 0.012, 0.007),
        matrix: makeMatrix(nPt.x, nPt.y, nPt.z, 0.08, -s * 0.26, s * 0.46),
        color: jacketShade
      });
    }
  }
  // Jacket center closure seam + 2 tailored blazer buttons + left breast pocket welt
  const seamPts = [
    torsoSurfPt(vBottomY - 0.004, 0, 0.0045),
    torsoSurfPt(vBottomY - 0.085, 0, 0.0045),
    torsoSurfPt(vBottomY - 0.165, 0, 0.0045)
  ];
  clothItems.push({
    geo: createSweptLockGeometry(
      seamPts, 0.0032, 0.0032, 0.0032, 0.0025, 0.0025, 0.0025, 4, 4,
      jacketDeep, jacketDeep, jacketDeep, new THREE.Vector3(0, 0.20, 0.05), 0.1
    ),
    color: jacketDeep
  });
  for (let jb = 0; jb < 2; jb++) {
    const jbPt = torsoSurfPt(vBottomY - 0.018 - jb * 0.070, 0.08, 0.0075);
    clothItems.push({
      geo: new THREE.CylinderGeometry(0.0068, 0.0068, 0.0042, desktop ? 10 : 6),
      matrix: makeMatrix(jbPt.x, jbPt.y, jbPt.z, Math.PI * 0.5, 0, 0),
      color: buttonColor
    });
  }
  // Left breast pocket welt sitting cleanly on chest curve
  const pktPt = torsoSurfPt(isFemale ? 0.365 : 0.388, 0.54, 0.0065);
  clothItems.push({
    geo: new THREE.BoxGeometry(0.052, 0.0085, 0.0055),
    matrix: makeMatrix(pktPt.x, pktPt.y, pktPt.z, 0.04, -0.46, 0.08),
    color: jacketShade
  });

  // 1d. Tailored blazer sleeves, elbows, blazer cuffs + crisp protruding shirt cuffs with thickness
  const limbSegs = desktop ? 10 : 6;
  const capSegs = desktop ? 3 : 2;
  const rBicepTop = isFemale ? 0.035 : 0.046;
  const rElbow = isFemale ? 0.030 : 0.038;
  const rJacketCuff = isFemale ? 0.026 : 0.032;
  const rShirtCuff = isFemale ? 0.0235 : 0.0285;
  const wrists = [];

  const elScaleX = isFemale ? 0.88 : 1.02;
  const elL = new THREE.Vector3(pose.elL.x * elScaleX, pose.elL.y, pose.elL.z);
  const elR = new THREE.Vector3(pose.elR.x * elScaleX, pose.elR.y, pose.elR.z);
  const sides = [
    { side: -1, sh: shL, el: elL, hd: pose.hdL },
    { side: 1, sh: shR, el: elR, hd: pose.hdR }
  ];
  for (let sIdx = 0; sIdx < sides.length; sIdx++) {
    const ar = sides[sIdx];
    const bicep = makeLimbSegment(ar.sh, ar.el, rBicepTop, rElbow, limbSegs, capSegs, 0);
    clothItems.push({ geo: bicep.geo, matrix: bicep.matrix, color: clothColor });
    clothItems.push({
      geo: new THREE.SphereGeometry(rElbow * 1.03, desktop ? 8 : 6, desktop ? 6 : 5),
      matrix: makeMatrix(ar.el.x, ar.el.y, ar.el.z),
      color: jacketShade
    });
    // Blazer sleeve ends 5.4 cm behind palm center
    const forearm = makeLimbSegment(ar.el, ar.hd, rElbow * 0.98, rJacketCuff, limbSegs, capSegs, 0.056);
    clothItems.push({ geo: forearm.geo, matrix: forearm.matrix, color: clothColor });

    // Thick tailored blazer sleeve cuff rim
    const cuffQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), forearm.unit);
    const jacketCuffPos = forearm.endPos.clone().addScaledVector(forearm.unit, -0.014);
    clothItems.push({
      geo: new THREE.CylinderGeometry(rJacketCuff * 1.07, rJacketCuff * 1.11, 0.032, desktop ? 10 : 6),
      matrix: new THREE.Matrix4().compose(jacketCuffPos, cuffQuat, new THREE.Vector3(1, 1, 1)),
      color: jacketShade
    });
    // Crisp white/blue dress shirt cuff peeking 1.4 cm past blazer cuff with real thickness
    const shirtCuffPos = forearm.endPos.clone().addScaledVector(forearm.unit, 0.008);
    clothItems.push({
      geo: new THREE.CylinderGeometry(rShirtCuff * 1.04, rShirtCuff * 1.06, 0.022, desktop ? 10 : 6),
      matrix: new THREE.Matrix4().compose(shirtCuffPos, cuffQuat, new THREE.Vector3(1, 1, 1)),
      color: shirtBright
    });
    const wristEnd = forearm.endPos.clone().addScaledVector(forearm.unit, 0.016);
    wrists.push({
      side: ar.side,
      cuffEnd: wristEnd,
      palmPos: ar.hd,
      dir: forearm.unit
    });
  }

  // 1e. Seated tailored trousers, knee break, socks, and leather dress shoes with soles, heels & laces
  const legX = isFemale ? 0.088 : 0.098;
  const kneeZ = -0.355;
  const kneeY = 0.025;
  const ankleY = -0.380;
  const ankleZ = -0.345;
  const shoeFloorY = -0.452; // root y=0.46 -> world y=0.008 (rug surface)
  const trouserShade = tintHex(trouserColor, -10);
  const shoeHighlight = tintHex(shoeColor, 14);

  for (let s = -1; s <= 1; s += 2) {
    const xHip = s * legX;
    const xKnee = s * (legX + 0.008);
    const hipPt = new THREE.Vector3(xHip, 0.048, -0.02);
    const kneePt = new THREE.Vector3(xKnee, kneeY, kneeZ);
    const anklePt = new THREE.Vector3(xKnee, ankleY, ankleZ);

    const thigh = lowerLimb(hipPt, kneePt, isFemale ? 0.066 : 0.072, isFemale ? 0.052 : 0.057, limbSegs, capSegs);
    clothItems.push({ geo: thigh.geo, matrix: thigh.matrix, color: trouserColor });

    clothItems.push(
      {
        geo: new THREE.SphereGeometry(isFemale ? 0.052 : 0.057, desktop ? 8 : 6, desktop ? 6 : 5),
        matrix: lowerM(xKnee, kneeY, kneeZ, 0, 0, 0, 0.96, 0.96, 1.04),
        color: trouserColor
      },
      {
        geo: new THREE.BoxGeometry(isFemale ? 0.094 : 0.102, 0.022, 0.034),
        matrix: lowerM(xKnee, kneeY - 0.022, kneeZ - 0.034, 0.42, 0, 0),
        color: trouserShade
      }
    );

    const shin = lowerLimb(kneePt, anklePt, isFemale ? 0.049 : 0.054, isFemale ? 0.039 : 0.044, limbSegs, capSegs);
    clothItems.push({ geo: shin.geo, matrix: shin.matrix, color: trouserColor });
    clothItems.push({
      geo: new THREE.CylinderGeometry(isFemale ? 0.042 : 0.047, isFemale ? 0.044 : 0.049, 0.024, desktop ? 10 : 6),
      matrix: lowerM(xKnee, ankleY + 0.012, ankleZ),
      color: trouserShade
    });
    clothItems.push({
      geo: new THREE.CylinderGeometry(0.029, 0.031, 0.052, desktop ? 8 : 6),
      matrix: lowerM(xKnee, ankleY - 0.022, ankleZ),
      color: sockColor
    });

    // Dress shoe: sculpted upper vamp + rounded toe cap + thick protruding welt/sole + heel + hinted laces
    const shoeW = isFemale ? 0.072 : 0.086;
    const shoeLen = isFemale ? 0.194 : 0.218;
    const shoeCenterZ = ankleZ - 0.056;
    clothItems.push(
      // Quarter & vamp upper
      {
        geo: new THREE.BoxGeometry(shoeW, 0.042, shoeLen * 0.70),
        matrix: lowerM(xKnee, shoeFloorY + 0.032, shoeCenterZ + 0.022),
        color: shoeColor
      },
      // Rounded/almond sculpted toe box
      {
        geo: new THREE.SphereGeometry(shoeW * 0.50, desktop ? 10 : 6, desktop ? 7 : 5),
        matrix: lowerM(xKnee, shoeFloorY + 0.025, shoeCenterZ - shoeLen * 0.33, 0, 0, 0, 1.0, 0.56, 1.18),
        color: shoeHighlight
      },
      // Instep tongue vamp ridge
      {
        geo: new THREE.BoxGeometry(shoeW * 0.56, 0.014, shoeLen * 0.32),
        matrix: lowerM(xKnee, shoeFloorY + 0.050, shoeCenterZ - shoeLen * 0.05, 0.26, 0, 0),
        color: shoeHighlight
      },
      // Thick stitched welt + forefoot/midfoot sole
      {
        geo: new THREE.BoxGeometry(shoeW * 1.10, 0.013, shoeLen * 0.78),
        matrix: lowerM(xKnee, shoeFloorY + 0.0065, shoeCenterZ - shoeLen * 0.12),
        color: soleColor
      },
      // Raised dress heel block
      {
        geo: new THREE.BoxGeometry(shoeW * 0.98, 0.020, shoeLen * 0.28),
        matrix: lowerM(xKnee, shoeFloorY + 0.010, shoeCenterZ + shoeLen * 0.36),
        color: soleColor
      }
    );
    // Hinted shoelaces (4 crisp bars desktop, 3 phone) across the vamp instep
    const laceCount = desktop ? 4 : 3;
    for (let lc = 0; lc < laceCount; lc++) {
      const lz = shoeCenterZ - shoeLen * (0.14 - lc * 0.068);
      const ly = shoeFloorY + 0.049 + lc * 0.0042;
      clothItems.push({
        geo: new THREE.CylinderGeometry(0.0020, 0.0020, shoeW * 0.44, 5),
        matrix: lowerM(xKnee, ly, lz, 0, 0, Math.PI * 0.5),
        color: laceColor
      });
    }
  }

  // Optional clipboard for assessor merged into clothMesh
  if (cfg.clipboard) {
    const cbBase = makeMatrix(0.02, 0.28, -0.34, -0.98, 0.08, 0.04);
    const cbM = (px, py, pz) => new THREE.Matrix4().multiplyMatrices(cbBase, makeMatrix(px, py, pz));
    clothItems.push(
      { geo: new THREE.BoxGeometry(0.24, 0.32, 0.012), matrix: cbM(0, 0, 0), color: 0x6f533c },
      { geo: new THREE.BoxGeometry(0.21, 0.28, 0.005), matrix: cbM(0, -0.006, 0.008), color: 0xf4f1ea },
      { geo: new THREE.BoxGeometry(0.08, 0.022, 0.014), matrix: cbM(0, 0.145, 0.012), color: 0x8d939c }
    );
  }

  const clothGeo = mergeGeometries(clothItems, true);
  ownedGeos.push(clothGeo);
  const clothMesh = new THREE.Mesh(clothGeo, clothMat);
  clothMesh.name = cfg.name + '_clothing';
  clothMesh.castShadow = shadows;
  clothMesh.receiveShadow = shadows;
  torsoGroup.add(clothMesh);

  // =========================================================================
  // 2. BODY SKIN MESH (_skin_body): Neck (wider male + Adam's apple + SCM + trapezius + clavicles)
  //    + wrists + anatomical hands (larger & knuckled on male; nail beds, creases, opposable thumb)
  // =========================================================================
  const bodySkinItems = [];
  const skinHex = cfg.skinColor;
  const skinShade = tintHex(skinHex, -12);
  const skinSoftShade = tintHex(skinHex, -5);
  const skinDeepShade = tintHex(skinHex, -26);
  const skinWarm = tintHex(skinHex, 6);

  // 2a. Sculpted anatomical neck (wider male with integrated Adam's apple + SCM ridges; slender female)
  //     Cleanly seated inside shirt collar (zero skin poking through blazer shoulders!)
  const neckBotY = torsoTopY - 0.026;
  const neckTopY = headPivotY + 0.084 * fScale;
  const neckH = neckTopY - neckBotY;
  const neckCenterY = (neckBotY + neckTopY) * 0.5;
  const neckTopR = isFemale ? 0.039 : 0.053;
  const neckBotR = isFemale ? 0.045 : 0.059;
  const neckGeo = createSculptedNeckGeometry(isFemale, neckTopR, neckBotR, neckH, neckBotY, desktop, skinHex);
  bodySkinItems.push({
    geo: neckGeo,
    matrix: makeMatrix(0, neckCenterY, 0.011),
    color: skinHex
  });

  // Subtle clavicles (collarbones) & suprasternal notch tucked naturally inside open shirt collar V
  const clavY = torsoTopY + 0.002;
  const clavZ = isFemale ? -0.035 : -0.044;
  const clavR = isFemale ? 0.0030 : 0.0038;
  const clavLen = isFemale ? 0.034 : 0.042;
  bodySkinItems.push(
    {
      geo: new THREE.CapsuleGeometry(clavR, clavLen, 1, desktop ? 7 : 5),
      matrix: makeMatrix(-0.020, clavY, clavZ, 0.08, 0.42, 1.48),
      color: skinWarm
    },
    {
      geo: new THREE.CapsuleGeometry(clavR, clavLen, 1, desktop ? 7 : 5),
      matrix: makeMatrix(0.020, clavY, clavZ, 0.08, -0.42, -1.48),
      color: skinWarm
    },
    {
      geo: new THREE.SphereGeometry(1, 7, 5),
      matrix: makeMatrix(0, clavY - 0.004, clavZ + 0.006, 0, 0, 0, 0.013, 0.010, 0.008),
      color: skinShade
    }
  );

  // 2b. Wrists & anatomical hands (noticeably larger & knuckled on male)
  const handScale = isFemale ? 0.86 : 1.04;
  for (let w = 0; w < wrists.length; w++) {
    const wr = wrists[w];
    const handYaw = -wr.side * 0.12;
    appendWristTransition(bodySkinItems, wr.cuffEnd, wr.palmPos, handYaw, handScale, desktop, skinHex);
    appendHandItems(bodySkinItems, wr.side, wr.palmPos, handYaw, handScale, desktop, skinHex, !isFemale);
  }

  const bodySkinGeo = mergeGeometries(bodySkinItems, true);
  ownedGeos.push(bodySkinGeo);
  const bodySkinMesh = new THREE.Mesh(bodySkinGeo, skinBodyMat);
  bodySkinMesh.name = cfg.name + '_skin_body';
  bodySkinMesh.castShadow = shadows;
  bodySkinMesh.receiveShadow = shadows;
  torsoGroup.add(bodySkinMesh);

  // =========================================================================
  // 3. NAMED FACIAL FEATURE MESHES (8 on desktop, 6 on phone — all real THREE.Mesh!)
  // =========================================================================
  const headM = (px, py, pz, rx, ry, rz, sx, sy, sz) =>
    makeMatrix(px * fScale, py * fScale, pz * fScale, rx, ry, rz, sx, sy, sz);
  const headCenter = new THREE.Vector3(0, 0.130 * fScale, 0.005 * fScale);

  const skullCy = isFemale ? 0.132 : 0.130;
  const skullRy = isFemale ? 0.087 : 0.091;
  const chinBottomLocalY = (skullCy - skullRy - (isFemale ? 0.0 : 0.003)) * fScale;
  const skullTopLocalY = (skullCy + skullRy) * fScale;
  const headHeight = skullTopLocalY - chinBottomLocalY;

  const eyeX = (isFemale ? 0.0268 : 0.0285) * fScale;
  const eyeY = (isFemale ? 0.130 : 0.128) * fScale;
  const eyeZ = (isFemale ? -0.0665 : -0.0715) * fScale;
  const scleraR = (isFemale ? 0.0110 : 0.0112) * fScale;
  const hairBaseHex = cfg.hairColor;
  const hairDeepHex = tintHex(hairBaseHex, -16);
  const hairLightHex = tintHex(hairBaseHex, 14);

  // Helper to build ear geometry (helix rim, antihelix, concha bowl, tragus, earlobe)
  const buildEarItems = () => {
    const earItems = [];
    const earX = (isFemale ? 0.072 : 0.0785) * fScale;
    const earY = 0.120 * fScale;
    const earZ = 0.009 * fScale;
    for (let s = -1; s <= 1; s += 2) {
      // C-shaped outer helix rim wrapping top & rear of ear
      const helixPts = [
        new THREE.Vector3(s * (earX + 0.001 * fScale), earY + 0.007 * fScale, earZ - 0.007 * fScale),
        new THREE.Vector3(s * (earX + 0.005 * fScale), earY + 0.018 * fScale, earZ - 0.002 * fScale),
        new THREE.Vector3(s * (earX + 0.006 * fScale), earY + 0.012 * fScale, earZ + 0.010 * fScale),
        new THREE.Vector3(s * (earX + 0.0045 * fScale), earY - 0.004 * fScale, earZ + 0.010 * fScale),
        new THREE.Vector3(s * (earX + 0.0015 * fScale), earY - 0.015 * fScale, earZ + 0.002 * fScale)
      ];
      earItems.push({
        geo: createSweptLockGeometry(
          helixPts,
          0.0024 * fScale, 0.0032 * fScale, 0.0028 * fScale,
          0.0020 * fScale, 0.0026 * fScale, 0.0024 * fScale,
          desktop ? 10 : 6, desktop ? 6 : 4,
          skinHex, skinWarm, skinHex,
          headCenter, 0.18
        ),
        color: skinHex
      });
      // Inner antihelix ridge
      if (desktop) {
        const antiPts = [
          new THREE.Vector3(s * (earX + 0.0025 * fScale), earY + 0.011 * fScale, earZ - 0.001 * fScale),
          new THREE.Vector3(s * (earX + 0.0032 * fScale), earY + 0.004 * fScale, earZ + 0.005 * fScale),
          new THREE.Vector3(s * (earX + 0.0022 * fScale), earY - 0.007 * fScale, earZ + 0.004 * fScale)
        ];
        earItems.push({
          geo: createSweptLockGeometry(
            antiPts,
            0.0018 * fScale, 0.0022 * fScale, 0.0016 * fScale,
            0.0016 * fScale, 0.0018 * fScale, 0.0014 * fScale,
            6, 5, skinSoftShade, skinHex, skinSoftShade, headCenter, 0.16
          ),
          color: skinSoftShade
        });
      }
      // Deep shaded concha bowl
      earItems.push({
        geo: new THREE.SphereGeometry(1, desktop ? 7 : 5, desktop ? 5 : 3),
        matrix: makeMatrix(s * (earX + 0.0018 * fScale), earY, earZ + 0.001 * fScale, 0.06, s * 0.16, 0, 0.0032 * fScale, 0.0115 * fScale, 0.0072 * fScale),
        color: skinDeepShade
      });
      // Anterior tragus tab + soft rounded earlobe (lóbulo)
      earItems.push(
        {
          geo: new THREE.SphereGeometry(1, 5, 4),
          matrix: makeMatrix(s * (earX + 0.0026 * fScale), earY - 0.002 * fScale, earZ - 0.0055 * fScale, 0, 0, 0, 0.0024 * fScale, 0.0040 * fScale, 0.0026 * fScale),
          color: skinHex
        },
        {
          geo: new THREE.SphereGeometry(1, desktop ? 7 : 5, desktop ? 5 : 4),
          matrix: makeMatrix(s * (earX + 0.0010 * fScale), earY - 0.0155 * fScale, earZ - 0.0005 * fScale, 0, s * 0.12, 0, 0.0044 * fScale, 0.0064 * fScale, 0.0056 * fScale),
          color: skinWarm
        }
      );
    }
    return earItems;
  };

  // 3a. Facial Mesh #1: Sculpted Cranium & Face (_face_head) + lower eyelid rims + inner caruncles
  const faceHeadItems = [
    { geo: createSculptedHeadGeometry(isFemale, fScale, desktop, skinHex), color: skinHex }
  ];
  const caruncleHex = 0xc97b74;
  for (let s = -1; s <= 1; s += 2) {
    // Lower eyelid margin hugging eyeball cleanly
    faceHeadItems.push({
      geo: new THREE.CapsuleGeometry(0.0020 * fScale, 0.0155 * fScale, 1, desktop ? 6 : 4),
      matrix: makeMatrix(s * eyeX, eyeY - 0.0084 * fScale, eyeZ - 0.0054 * fScale, 0, -s * 0.16, Math.PI * 0.5 + s * 0.06, 1.0, 1.0, 0.68),
      color: skinSoftShade
    });
    // Subtle pink inner tear duct (caruncle) tucked neatly into medial eye corner
    if (desktop) {
      faceHeadItems.push({
        geo: new THREE.SphereGeometry(0.0014 * fScale, 5, 4),
        matrix: makeMatrix(s * (eyeX - 0.0100 * fScale), eyeY - 0.0014 * fScale, eyeZ - 0.0052 * fScale, 0, 0, 0, 1.0, 0.72, 0.72),
        color: caruncleHex
      });
    }
    // On phone tier (blink disabled), merge sculpted thick static upper eyelid into _face_head to keep draw calls <= 60
    if (!desktop) {
      const lidR = scleraR * 1.13;
      faceHeadItems.push(
        {
          geo: new THREE.SphereGeometry(lidR, 9, 4, 0, Math.PI * 2, 0, Math.PI * 0.52),
          matrix: makeMatrix(s * eyeX, eyeY + 0.0006 * fScale, eyeZ, EYELID_OPEN_X, 0, s * 0.07, 1.10, 0.98, 0.96),
          color: skinShade
        },
        {
          geo: new THREE.SphereGeometry(lidR * 1.02, 8, 1, 0, Math.PI * 2, Math.PI * 0.46, Math.PI * 0.08),
          matrix: makeMatrix(s * eyeX, eyeY + 0.0006 * fScale, eyeZ, EYELID_OPEN_X, 0, s * 0.07, 1.10, 0.98, 0.96),
          color: hairDeepHex
        }
      );
    }
  }
  // On phone, ears merge into _face_head; on desktop, ears get their own named mesh _face_ears
  const earItemsBuilt = buildEarItems();
  if (!desktop) {
    for (let i = 0; i < earItemsBuilt.length; i++) faceHeadItems.push(earItemsBuilt[i]);
  }
  const faceHeadGeo = mergeGeometries(faceHeadItems, true);
  ownedGeos.push(faceHeadGeo);
  const faceHeadMesh = new THREE.Mesh(faceHeadGeo, skinFaceMat);
  faceHeadMesh.name = cfg.name + '_face_head';
  faceHeadMesh.castShadow = shadows;
  faceHeadMesh.receiveShadow = shadows;
  headGroup.add(faceHeadMesh);

  // Desktop Facial Mesh #7: Dedicated Sculpted Ears (_face_ears)
  if (desktop) {
    const earsGeo = mergeGeometries(earItemsBuilt, true);
    ownedGeos.push(earsGeo);
    const earsMesh = new THREE.Mesh(earsGeo, skinFaceMat);
    earsMesh.name = cfg.name + '_face_ears';
    earsMesh.castShadow = shadows;
    earsMesh.receiveShadow = shadows;
    headGroup.add(earsMesh);
  }

  // 3b. Facial Mesh #2: Sculpted Nose (_face_nose) — straight wide-base male vs delicate female, wings & nostrils
  const noseItems = [];
  const noseTopZ = isFemale ? -0.080 : -0.087;
  const noseTipZ = isFemale ? -0.096 : -0.104;
  const noseTipY = isFemale ? 0.1065 : 0.1030;
  const noseBridgePts = [
    new THREE.Vector3(0, 0.137 * fScale, noseTopZ * fScale),
    new THREE.Vector3(0, 0.123 * fScale, ((noseTopZ + noseTipZ) * 0.49 + (isFemale ? 0.0014 : -0.0004)) * fScale),
    new THREE.Vector3(0, (noseTipY + 0.002) * fScale, (noseTipZ + 0.001) * fScale)
  ];
  noseItems.push(
    // Straight sculpted nasal dorsum/bridge
    {
      geo: createSweptLockGeometry(
        noseBridgePts,
        (isFemale ? 0.0044 : 0.0060) * fScale,
        (isFemale ? 0.0052 : 0.0068) * fScale,
        (isFemale ? 0.0064 : 0.0084) * fScale,
        (isFemale ? 0.0048 : 0.0062) * fScale,
        (isFemale ? 0.0058 : 0.0074) * fScale,
        (isFemale ? 0.0062 : 0.0076) * fScale,
        desktop ? 8 : 5, desktop ? 8 : 5,
        skinSoftShade, skinHex, skinWarm,
        headCenter, 0.12
      ),
      color: skinHex
    },
    // Sculpted nasal tip (firmer/broader on male, softer/smaller on female)
    {
      geo: new THREE.SphereGeometry(1, desktop ? 10 : 6, desktop ? 8 : 5),
      matrix: headM(0, noseTipY, noseTipZ + 0.002, 0, 0, 0, (isFemale ? 0.0070 : 0.0088) * fScale, (isFemale ? 0.0058 : 0.0066) * fScale, (isFemale ? 0.0068 : 0.0078) * fScale),
      color: skinWarm
    },
    // Central columella dividing nostrils underneath nose tip
    {
      geo: new THREE.CapsuleGeometry((isFemale ? 0.0022 : 0.0028) * fScale, 0.0068 * fScale, 1, 5),
      matrix: headM(0, noseTipY - 0.0040, noseTipZ + 0.0078, Math.PI * 0.5 - 0.20, 0, 0),
      color: skinShade
    }
  );
  // Left & right nasal wings (alas nasales) + recessed dark nostrils (fosas nasales)
  const wingX = isFemale ? 0.0078 : 0.0104;
  const nostrilHex = 0x3a2018;
  for (let s = -1; s <= 1; s += 2) {
    noseItems.push(
      // Alar wing flaring out on each side of nasal base
      {
        geo: new THREE.SphereGeometry(1, desktop ? 8 : 5, desktop ? 6 : 4),
        matrix: headM(s * wingX, noseTipY - 0.0022, noseTipZ + 0.0082, 0.10, -s * 0.28, 0, (isFemale ? 0.0046 : 0.0062) * fScale, (isFemale ? 0.0044 : 0.0052) * fScale, (isFemale ? 0.0058 : 0.0072) * fScale),
        color: skinSoftShade
      },
      // Dark recessed nostril opening tucked cleanly beneath the alar wing
      {
        geo: new THREE.SphereGeometry(1, desktop ? 7 : 5, desktop ? 5 : 3),
        matrix: headM(s * (wingX * 0.56), noseTipY - 0.0052, noseTipZ + 0.0076, 0.22, -s * 0.24, 0, (isFemale ? 0.0024 : 0.0033) * fScale, (isFemale ? 0.0014 : 0.0018) * fScale, (isFemale ? 0.0036 : 0.0046) * fScale),
        color: nostrilHex
      }
    );
  }
  const noseGeo = mergeGeometries(noseItems, true);
  ownedGeos.push(noseGeo);
  const noseMesh = new THREE.Mesh(noseGeo, skinFaceMat);
  noseMesh.name = cfg.name + '_face_nose';
  noseMesh.castShadow = shadows;
  noseMesh.receiveShadow = shadows;
  headGroup.add(noseMesh);

  // 3c. Facial Mesh #3: Sculpted Upper Lip (_face_lips) — vermilion Cupid's bow + commissures (thinner on male)
  //     Cleanly closed neutral expression at rest (zero teeth/cavity peeking out!)
  const lipUpperHex = isFemale ? 0xb8666a : 0xb48473;
  const lipLowerHex = isFemale ? 0xc9797d : 0xc0907f;
  const lipBorderHex = isFemale ? 0xa5585c : 0xa57869;
  const commissureHex = tintHex(skinHex, -26);
  const lipW = (isFemale ? 0.0220 : 0.0250) * fScale;
  const upLipY = mouthLocalY + (isFemale ? 0.0015 : 0.0010) * fScale;
  const upLipZ = mouthLocalZ - (isFemale ? 0.0020 : 0.0016) * fScale;
  const upThick = (isFemale ? 0.0033 : 0.0021) * fScale;
  const upDepth = (isFemale ? 0.0034 : 0.0023) * fScale;

  const upperLipPts = [
    new THREE.Vector3(-lipW, upLipY - 0.0015 * fScale, upLipZ + 0.0072 * fScale),
    new THREE.Vector3(-lipW * 0.50, upLipY + 0.0008 * fScale, upLipZ + 0.0014 * fScale),
    new THREE.Vector3(-lipW * 0.16, upLipY + (isFemale ? 0.0020 : 0.0010) * fScale, upLipZ - 0.0012 * fScale),
    new THREE.Vector3(0, upLipY + (isFemale ? 0.0007 : 0.0003) * fScale, upLipZ - 0.0014 * fScale), // Cupid's bow center dip
    new THREE.Vector3(lipW * 0.16, upLipY + (isFemale ? 0.0020 : 0.0010) * fScale, upLipZ - 0.0012 * fScale),
    new THREE.Vector3(lipW * 0.50, upLipY + 0.0008 * fScale, upLipZ + 0.0014 * fScale),
    new THREE.Vector3(lipW, upLipY - 0.0015 * fScale, upLipZ + 0.0072 * fScale)
  ];
  const upperLipItems = [
    {
      geo: createSweptLockGeometry(
        upperLipPts,
        upThick * 0.36, upThick, upThick * 0.36,
        upDepth * 0.44, upDepth, upDepth * 0.44,
        desktop ? 14 : 8, desktop ? 7 : 5,
        lipBorderHex, lipUpperHex, lipBorderHex,
        headCenter, 0.10
      ),
      color: lipUpperHex
    }
  ];
  // Defined mouth corners / commissures (comisuras) shading cleanly into cheeks
  for (let s = -1; s <= 1; s += 2) {
    upperLipItems.push({
      geo: new THREE.SphereGeometry(1, 6, 4),
      matrix: makeMatrix(s * (lipW + 0.0008 * fScale), upLipY - 0.0016 * fScale, upLipZ + 0.0070 * fScale, 0, 0, 0, 0.0022 * fScale, 0.0014 * fScale, 0.0020 * fScale),
      color: commissureHex
    });
  }
  const upperLipGeo = mergeGeometries(upperLipItems, true);
  ownedGeos.push(upperLipGeo);
  const upperLipMesh = new THREE.Mesh(upperLipGeo, lipMat);
  upperLipMesh.name = cfg.name + '_face_lips';
  upperLipMesh.userData.baseY = upperLipMesh.position.y;
  upperLipMesh.userData.baseZ = upperLipMesh.position.z;
  headGroup.add(upperLipMesh);

  // 3d. Facial Mesh #4: Sculpted Lower Lip & Recessed Oral Cavity (_face_mouth inside jawGroup — TTS animated!)
  const loThick = (isFemale ? 0.0038 : 0.0024) * fScale;
  const loDepth = (isFemale ? 0.0040 : 0.0026) * fScale;
  const loLipY = (mouthLocalY - (isFemale ? 0.0017 : 0.0012) * fScale) - jawPivotY;
  const loLipZ = (mouthLocalZ - (isFemale ? 0.0015 : 0.0011) * fScale) - jawPivotZ;
  const lowerLipPts = [
    new THREE.Vector3(-lipW * 0.94, loLipY + 0.0016 * fScale, loLipZ + 0.0072 * fScale),
    new THREE.Vector3(-lipW * 0.44, loLipY - 0.0005 * fScale, loLipZ + 0.0014 * fScale),
    new THREE.Vector3(0, loLipY - 0.0012 * fScale, loLipZ - 0.0008 * fScale),
    new THREE.Vector3(lipW * 0.44, loLipY - 0.0005 * fScale, loLipZ + 0.0014 * fScale),
    new THREE.Vector3(lipW * 0.94, loLipY + 0.0016 * fScale, loLipZ + 0.0072 * fScale)
  ];
  const mouthCavityHex = 0x261012;
  const teethHex = 0xe4dfd5;
  const lowerLipItems = [
    {
      geo: createSweptLockGeometry(
        lowerLipPts,
        loThick * 0.36, loThick, loThick * 0.36,
        loDepth * 0.42, loDepth, loDepth * 0.42,
        desktop ? 12 : 7, desktop ? 7 : 5,
        lipBorderHex, lipLowerHex, lipBorderHex,
        new THREE.Vector3(0, 0.02 * fScale, 0.02 * fScale), 0.10
      ),
      color: lipLowerHex
    },
    // Recessed dark inner oral cavity (tucked well behind closed lips; revealed cleanly when jaw opens on TTS)
    {
      geo: new THREE.SphereGeometry(1, desktop ? 8 : 5, desktop ? 6 : 4),
      matrix: makeMatrix(0, loLipY + 0.0044 * fScale, loLipZ + (isFemale ? 0.0094 : 0.0080) * fScale, 0, 0, 0, lipW * 0.66, 0.0064 * fScale, 0.0044 * fScale),
      color: mouthCavityHex
    },
    // Subtle rounded lower teeth tucked strictly inside cavity (never poking corners out!)
    {
      geo: new THREE.SphereGeometry(1, 6, 4),
      matrix: makeMatrix(0, loLipY + 0.0016 * fScale, loLipZ + 0.0070 * fScale, 0, 0, 0, lipW * 0.46, 0.0020 * fScale, 0.0022 * fScale),
      color: teethHex
    }
  ];
  const lowerLipGeo = mergeGeometries(lowerLipItems, true);
  ownedGeos.push(lowerLipGeo);
  const lowerLipMesh = new THREE.Mesh(lowerLipGeo, lipMat);
  lowerLipMesh.name = cfg.name + '_face_mouth';
  lowerLipMesh.userData.baseY = lowerLipMesh.position.y;
  lowerLipMesh.userData.baseZ = lowerLipMesh.position.z;
  jawGroup.add(lowerLipMesh);

  // 3e. Facial Mesh #5: Volumetric Shingled Eyebrows (_face_eyebrows — overlapping hair tufts, NEVER a box or zigzag!)
  //     Male: thicker, denser, lower along brow ridge, firm straight horizontal line
  //     Female: finer, sleeker, higher, gracefully arched
  const browItems = [];
  const browRootHex = tintHex(hairBaseHex, -18);
  const browTipHex = tintHex(hairBaseHex, -4);
  const browCurveY = u => isFemale
    ? (0.1462 + 0.0062 * Math.sin(Math.pow(u, 0.85) * Math.PI * 0.88) - 0.0016 * u * u)
    : (0.1414 + 0.0022 * Math.sin(u * Math.PI * 0.86) - 0.0014 * Math.max(0, u - 0.68));
  const browCurveZ = u => (isFemale ? -0.0802 : -0.0886) + 0.0135 * u * u;
  const tuftCount = desktop ? 11 : 6;

  for (let s = -1; s <= 1; s += 2) {
    // Soft tapered core strand anchoring the overlapping hair tufts seamlessly
    const corePts = [];
    for (let c = 0; c <= 5; c++) {
      const u = c / 5;
      corePts.push(new THREE.Vector3(
        s * (0.0110 + u * 0.0335) * fScale,
        browCurveY(u) * fScale,
        (browCurveZ(u) + 0.0006) * fScale
      ));
    }
    browItems.push({
      geo: createSweptLockGeometry(
        corePts,
        (isFemale ? 0.0012 : 0.0024) * fScale,
        (isFemale ? 0.0014 : 0.0028) * fScale,
        (isFemale ? 0.0006 : 0.0011) * fScale,
        (isFemale ? 0.0009 : 0.0017) * fScale,
        (isFemale ? 0.0011 : 0.0019) * fScale,
        (isFemale ? 0.0005 : 0.0008) * fScale,
        desktop ? 8 : 5, 4,
        browRootHex, hairBaseHex, browTipHex,
        headCenter, 0.16
      ),
      color: browRootHex
    });

    // Smoothly shingled overlapping directional hair tufts sweeping gently outward along the brow arch
    for (let k = 0; k < tuftCount; k++) {
      const u0 = k / (tuftCount + 1);
      const u1 = Math.min(1.0, u0 + 0.24);
      const um = (u0 + u1) * 0.5;
      const bx0 = s * (0.0110 + u0 * 0.0335) * fScale;
      const bxm = s * (0.0110 + um * 0.0335) * fScale;
      const bx1 = s * (0.0110 + u1 * 0.0335) * fScale;
      const taper = 1.0 - 0.50 * Math.pow(u0, 1.4);
      const wTuft = (isFemale ? 0.0010 : 0.0020) * taper * fScale;
      const tTuft = (isFemale ? 0.0009 : 0.0017) * taper * fScale;
      const yLift = (isFemale ? 0.0005 : 0.0011) * (1.0 - u0 * 0.6) * fScale;

      browItems.push({
        geo: createSweptLockGeometry(
          [
            new THREE.Vector3(bx0, (browCurveY(u0) - 0.0004) * fScale, (browCurveZ(u0) + 0.0005) * fScale),
            new THREE.Vector3(bxm, browCurveY(um) * fScale + yLift * 0.5, (browCurveZ(um) - 0.0007) * fScale),
            new THREE.Vector3(bx1, browCurveY(u1) * fScale + yLift, (browCurveZ(u1) - 0.0002) * fScale)
          ],
          wTuft * 0.80, wTuft, wTuft * 0.30,
          tTuft * 0.80, tTuft, tTuft * 0.30,
          3, 4,
          browRootHex, hairBaseHex, browTipHex,
          headCenter, 0.18
        ),
        color: browRootHex
      });
    }
  }
  const browGeo = mergeGeometries(browItems, true);
  ownedGeos.push(browGeo);
  const browMesh = new THREE.Mesh(browGeo, hairMat);
  browMesh.name = cfg.name + '_face_eyebrows';
  browMesh.castShadow = shadows;
  headGroup.add(browMesh);

  // 3f. Facial Mesh #6: Detailed Eyes (_eyes inside eyesGroup) — shaded sclera, iris with limbal ring,
  //     inner iris collarette, pupil, and crisp corneal specular catchlight!
  const eyesGroup = new THREE.Group();
  eyesGroup.position.set(0, eyeY, 0);
  eyesGroup.rotation.order = 'YXZ';
  headGroup.add(eyesGroup);

  const eyeItems = [];
  const irisHex = cfg.irisColor || 0x4b3b2c;
  const limbalHex = tintHex(irisHex, -44);
  const irisInnerHex = tintHex(irisHex, 24);

  for (let s = -1; s <= 1; s += 2) {
    const ex = s * eyeX;
    // Shaded warm-ivory sclera eyeball (subtle darker peripheral corners so eyes never look chalk-flat)
    const scGeo = new THREE.SphereGeometry(scleraR, desktop ? 14 : 9, desktop ? 10 : 6);
    const scPos = scGeo.attributes.position;
    const scCols = new Float32Array(scPos.count * 3);
    const scFront = new THREE.Color(0xf5f1ea);
    const scEdge = new THREE.Color(0xd2c4bc);
    const tmpC = new THREE.Color();
    for (let i = 0; i < scPos.count; i++) {
      const nz = -scPos.getZ(i) / scleraR; // +1 straight forward
      const edgeMix = clamp((0.68 - nz) / 0.85, 0, 1);
      tmpC.copy(scFront).lerp(scEdge, edgeMix);
      scCols[i * 3] = tmpC.r;
      scCols[i * 3 + 1] = tmpC.g;
      scCols[i * 3 + 2] = tmpC.b;
    }
    scGeo.setAttribute('color', new THREE.BufferAttribute(scCols, 3));
    eyeItems.push({
      geo: scGeo,
      matrix: makeMatrix(ex, 0, eyeZ, 0, 0, 0, 1.06, 0.95, 0.94),
      color: 0xf5f1ea
    });
    // Outer dark iris limbal ring (anillo limbal)
    eyeItems.push({
      geo: new THREE.SphereGeometry(scleraR * 1.022, desktop ? 14 : 9, 2, 0, Math.PI * 2, 0, 0.56),
      matrix: makeMatrix(ex, 0, eyeZ, -Math.PI * 0.5, 0, 0, 1.06, 0.95, 0.94),
      color: limbalHex
    });
    // Mid iris ring (rich iris color)
    eyeItems.push({
      geo: new THREE.SphereGeometry(scleraR * 1.036, desktop ? 14 : 9, 2, 0, Math.PI * 2, 0, 0.48),
      matrix: makeMatrix(ex, 0, eyeZ, -Math.PI * 0.5, 0, 0, 1.06, 0.95, 0.94),
      color: irisHex
    });
    // Inner iris collarette ring (subtle warm glow around pupil)
    eyeItems.push({
      geo: new THREE.SphereGeometry(scleraR * 1.046, desktop ? 12 : 8, 2, 0, Math.PI * 2, 0, 0.34),
      matrix: makeMatrix(ex, 0, eyeZ, -Math.PI * 0.5, 0, 0, 1.06, 0.95, 0.94),
      color: irisInnerHex
    });
    // Deep black pupil
    eyeItems.push({
      geo: new THREE.SphereGeometry(scleraR * 1.058, desktop ? 10 : 7, 2, 0, Math.PI * 2, 0, 0.24),
      matrix: makeMatrix(ex, 0, eyeZ, -Math.PI * 0.5, 0, 0, 1.06, 0.95, 0.94),
      color: 0x0a0b0e
    });
    // Crisp corneal specular catchlight (brillo especular toward left window key light)
    eyeItems.push({
      geo: new THREE.SphereGeometry(scleraR * 0.145, 6, 4),
      matrix: makeMatrix(ex - 0.0022 * fScale, 0.0023 * fScale, eyeZ - scleraR * 0.97, 0, 0, 0, 1.0, 1.0, 0.45),
      color: 0xffffff
    });
  }
  const eyesGeo = mergeGeometries(eyeItems, true);
  ownedGeos.push(eyesGeo);
  const eyesMesh = new THREE.Mesh(eyesGeo, eyeMat);
  eyesMesh.name = cfg.name + '_eyes';
  eyesGroup.add(eyesMesh);

  // 3g. Desktop Facial Mesh #8: Thick Sculpted Upper Eyelids + Eyelashes (_eyelids inside eyelidPivot)
  let eyelidPivot = null;
  if (desktop) {
    eyelidPivot = new THREE.Group();
    eyelidPivot.name = cfg.name + '_eyelids_pivot';
    eyelidPivot.position.set(0, 0, eyeZ);
    eyelidPivot.rotation.x = EYELID_OPEN_X;
    eyesGroup.add(eyelidPivot);

    const lidItems = [];
    const lidR = scleraR * 1.12;
    const lidSkinHex = tintHex(skinHex, -10);
    const lidCreaseHex = tintHex(skinHex, -24);
    const lashHex = tintHex(hairBaseHex, -26);

    for (let s = -1; s <= 1; s += 2) {
      // Thick outer upper eyelid shell + fleshy lid margin rim (real lid thickness!)
      lidItems.push(
        {
          geo: new THREE.SphereGeometry(lidR, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.50),
          matrix: makeMatrix(s * eyeX, 0, 0, 0, 0, s * 0.06, 1.12, 0.98, 0.98),
          color: lidSkinHex
        },
        // Thickened lower lid margin roll (gives visible eyelid thickness over cornea)
        {
          geo: new THREE.TorusGeometry(lidR * 1.005, 0.0014 * fScale, 6, 14, Math.PI * 0.96),
          matrix: makeMatrix(s * eyeX, -0.0004 * fScale, -0.0005 * fScale, Math.PI * 0.5, 0, Math.PI * 1.02 + s * 0.06, 1.10, 0.98, 0.96),
          color: lidSkinHex
        },
        // Upper tarsal eyelid crease fold
        {
          geo: new THREE.TorusGeometry(lidR * 1.04, 0.0010 * fScale, 5, 12, Math.PI * 0.84),
          matrix: makeMatrix(s * eyeX, 0.0036 * fScale, -0.0004 * fScale, Math.PI * 0.36, 0, Math.PI * 1.08 + s * 0.06, 1.12, 0.98, 0.94),
          color: lidCreaseHex
        },
        // Dark upper lashline strip along outer lid margin
        {
          geo: new THREE.TorusGeometry(lidR * 1.022, (isFemale ? 0.0011 : 0.00085) * fScale, 5, 14, Math.PI * 0.92),
          matrix: makeMatrix(s * eyeX, -0.0010 * fScale, -0.0010 * fScale, Math.PI * 0.5, 0, Math.PI * 1.04 + s * 0.06, 1.10, 0.98, 0.96),
          color: lashHex
        }
      );
      // Softly feathered, longer upturned outer eyelashes on female avatars
      if (isFemale) {
        const lashCount = 7;
        for (let l = 0; l < lashCount; l++) {
          const u = l / (lashCount - 1); // 0 = inner, 1 = outer corner
          const ang = -Math.PI * 0.14 + u * Math.PI * 0.52;
          const lx = s * eyeX + s * Math.sin(ang) * lidR * 1.08;
          const lz = -Math.cos(ang) * lidR * 0.98;
          const lashLen = (0.0018 + 0.0026 * Math.pow(u, 1.2)) * fScale;
          lidItems.push({
            geo: createSweptLockGeometry(
              [
                new THREE.Vector3(lx, -0.0010 * fScale, lz),
                new THREE.Vector3(lx + s * lashLen * 0.52, -0.0002 * fScale, lz - lashLen * 0.65),
                new THREE.Vector3(lx + s * lashLen * 0.92, 0.0016 * fScale, lz - lashLen * 0.85)
              ],
              0.00048 * fScale, 0.00035 * fScale, 0.00012 * fScale,
              0.00040 * fScale, 0.00028 * fScale, 0.00010 * fScale,
              3, 4, lashHex, lashHex, lashHex,
              new THREE.Vector3(s * eyeX, 0, 0), 0.08
            ),
            color: lashHex
          });
        }
      }
    }
    const lidGeo = mergeGeometries(lidItems, true);
    ownedGeos.push(lidGeo);
    const eyelidsMesh = new THREE.Mesh(lidGeo, skinFaceMat);
    eyelidsMesh.name = cfg.name + '_eyelids';
    eyelidPivot.add(eyelidsMesh);
  }

  // =========================================================================
  // 4. MULTI-LAYER SCULPTED HAIR (3 named meshes male; 4 named meshes female)
  //    Each lock has separated geometry, tapered tips, and underside self-shadow
  // =========================================================================
  const silverAccent = cfg.hairStyle === 'executive' ? tintHex(hairBaseHex, 42) : hairLightHex;
  const lockLenSegs = desktop ? 7 : 4;
  const lockRadSegs = desktop ? 6 : 4;

  // LAYER 1: Sculpted scalp base cap with natural hairline & male temporal recessions (_hair_base)
  const hairBaseGeo = createSculptedHairCapGeometry(isFemale, fScale, desktop, hairBaseHex);
  ownedGeos.push(hairBaseGeo);
  const hairBaseMesh = new THREE.Mesh(hairBaseGeo, hairMat);
  hairBaseMesh.name = cfg.name + '_hair_base';
  hairBaseMesh.castShadow = shadows;
  hairBaseMesh.receiveShadow = shadows;
  headGroup.add(hairBaseMesh);
  const hairTopLocalY = (isFemale ? 0.236 : 0.238) * fScale;

  // LAYER 2: Mid-layer sculpted volume, sides, tapered male sideburns & occipital taper (_hair_mid)
  const hairMidItems = [];
  if (isFemale) {
    // Full, soft feminine crown & side volume locks (NOT a helmet or earmuffs!)
    for (let s = -1; s <= 1; s += 2) {
      const sideSpecs = desktop
        ? [
            { zOff: -0.022, yMid: 0.145, yEnd: 0.042, zEnd: -0.012, w: 0.018 },
            { zOff:  0.002, yMid: 0.142, yEnd: 0.032, zEnd:  0.014, w: 0.021 },
            { zOff:  0.028, yMid: 0.136, yEnd: 0.028, zEnd:  0.038, w: 0.022 },
            { zOff:  0.052, yMid: 0.128, yEnd: 0.032, zEnd:  0.058, w: 0.020 }
          ]
        : [
            { zOff: -0.016, yMid: 0.144, yEnd: 0.042, zEnd: -0.008, w: 0.022 },
            { zOff:  0.020, yMid: 0.138, yEnd: 0.030, zEnd:  0.030, w: 0.024 }
          ];
      for (let i = 0; i < sideSpecs.length; i++) {
        const sp = sideSpecs[i];
        const pts = [
          new THREE.Vector3(s * 0.022 * fScale, 0.214 * fScale, (sp.zOff - 0.006) * fScale),
          new THREE.Vector3(s * 0.072 * fScale, (sp.yMid + 0.032) * fScale, sp.zOff * fScale),
          new THREE.Vector3(s * 0.082 * fScale, sp.yMid * fScale, (sp.zOff + 0.005) * fScale),
          new THREE.Vector3(s * 0.076 * fScale, (sp.yMid + sp.yEnd) * 0.5 * fScale, sp.zEnd * fScale),
          new THREE.Vector3(s * 0.068 * fScale, sp.yEnd * fScale, (sp.zEnd + 0.004) * fScale)
        ];
        hairMidItems.push({
          geo: createSweptLockGeometry(
            pts,
            sp.w * 0.55 * fScale, sp.w * fScale, sp.w * 0.45 * fScale,
            0.008 * fScale, 0.013 * fScale, 0.006 * fScale,
            lockLenSegs, lockRadSegs,
            hairDeepHex, hairBaseHex, hairLightHex,
            headCenter, 0.28
          ),
          color: hairBaseHex
        });
      }
    }
    // Back upper crown volume
    const backMidCount = desktop ? 5 : 3;
    for (let i = 0; i < backMidCount; i++) {
      const u = (i / (backMidCount - 1)) * 2 - 1;
      const bx = u * 0.056 * fScale;
      const pts = [
        new THREE.Vector3(bx * 0.55, 0.210 * fScale, 0.036 * fScale),
        new THREE.Vector3(bx * 0.92, 0.168 * fScale, (0.088 - 0.014 * u * u) * fScale),
        new THREE.Vector3(bx, 0.105 * fScale, (0.094 - 0.014 * u * u) * fScale),
        new THREE.Vector3(bx * 0.94, 0.056 * fScale, (0.082 - 0.010 * u * u) * fScale)
      ];
      hairMidItems.push({
        geo: createSweptLockGeometry(
          pts,
          0.014 * fScale, 0.022 * fScale, 0.015 * fScale,
          0.009 * fScale, 0.013 * fScale, 0.008 * fScale,
          lockLenSegs, lockRadSegs,
          hairDeepHex, hairBaseHex, hairDeepHex,
          headCenter, 0.26
        ),
        color: hairDeepHex
      });
    }
  } else {
    // Male short layered sides, crisp tapered sideburns, and clean occipital taper
    for (let s = -1; s <= 1; s += 2) {
      const sideCount = desktop ? 4 : 2;
      for (let i = 0; i < sideCount; i++) {
        const u = sideCount > 1 ? i / (sideCount - 1) : 0.5;
        const zA = (-0.018 + u * 0.072) * fScale;
        const yBot = (0.132 - u * 0.028) * fScale;
        const pts = [
          new THREE.Vector3(s * 0.056 * fScale, (0.194 - u * 0.014) * fScale, zA - 0.008 * fScale),
          new THREE.Vector3(s * 0.079 * fScale, (0.168 - u * 0.016) * fScale, zA),
          new THREE.Vector3(s * 0.078 * fScale, yBot, zA + 0.008 * fScale)
        ];
        const colTip = (cfg.hairStyle === 'executive' && i === 0) ? silverAccent : hairDeepHex;
        hairMidItems.push({
          geo: createSweptLockGeometry(
            pts,
            0.012 * fScale, 0.016 * fScale, 0.008 * fScale,
            0.006 * fScale, 0.0085 * fScale, 0.0035 * fScale,
            desktop ? 5 : 4, lockRadSegs,
            hairDeepHex, hairBaseHex, colTip,
            headCenter, 0.28
          ),
          color: hairDeepHex
        });
      }
      // Crisp masculine tapered sideburn tucked neatly in front of ear
      hairMidItems.push({
        geo: createSweptLockGeometry(
          [
            new THREE.Vector3(s * 0.075 * fScale, 0.148 * fScale, -0.009 * fScale),
            new THREE.Vector3(s * 0.076 * fScale, 0.132 * fScale, -0.008 * fScale),
            new THREE.Vector3(s * 0.074 * fScale, 0.114 * fScale, -0.006 * fScale)
          ],
          0.0075 * fScale, 0.0062 * fScale, 0.0022 * fScale,
          0.0036 * fScale, 0.0030 * fScale, 0.0014 * fScale,
          4, 5,
          hairDeepHex, hairBaseHex, hairDeepHex,
          headCenter, 0.25
        ),
        color: hairDeepHex
      });
    }
    // Layered occipital back taper hugging male occiput down to nape
    const occCount = desktop ? 6 : 4;
    for (let i = 0; i < occCount; i++) {
      const u = (i / (occCount - 1)) * 2 - 1;
      const bx = u * 0.062 * fScale;
      const zCurve = 0.098 - 0.022 * u * u;
      const pts = [
        new THREE.Vector3(bx * 0.72, 0.184 * fScale, (zCurve - 0.010) * fScale),
        new THREE.Vector3(bx, 0.136 * fScale, (zCurve + 0.004) * fScale),
        new THREE.Vector3(bx * 0.88, 0.088 * fScale, (zCurve - 0.016) * fScale)
      ];
      hairMidItems.push({
        geo: createSweptLockGeometry(
          pts,
          0.014 * fScale, 0.017 * fScale, 0.009 * fScale,
          0.007 * fScale, 0.009 * fScale, 0.004 * fScale,
          desktop ? 5 : 4, lockRadSegs,
          hairDeepHex, hairBaseHex, hairDeepHex,
          headCenter, 0.28
        ),
        color: hairDeepHex
      });
    }
  }
  const hairMidGeo = mergeGeometries(hairMidItems, true);
  ownedGeos.push(hairMidGeo);
  const hairMidMesh = new THREE.Mesh(hairMidGeo, hairMat);
  hairMidMesh.name = cfg.name + '_hair_mid';
  hairMidMesh.castShadow = shadows;
  hairMidMesh.receiveShadow = shadows;
  headGroup.add(hairMidMesh);

  // LAYER 3: Separated sculpted outer locks / mechones sweeping across crown & framing face (_hair_top)
  const hairTopItems = [];
  if (isFemale) {
    // Soft silky overlapping side-parted framing tresses sweeping cleanly off the forehead & curving past cheeks
    const partX = -0.022 * fScale;
    const lockSpecs = desktop
      ? [
          // Left side framing locks sweeping softly past left temple & curving inward toward jaw/collarbone
          { x0: partX, z0: -0.036, x1: -0.058, y1: 0.194, z1: -0.044, x2: -0.080, y2: 0.128, z2: -0.024, x3: -0.068, y3: 0.036, z3: -0.016, w: 0.022 },
          { x0: partX - 0.004, z0: -0.016, x1: -0.068, y1: 0.192, z1: -0.018, x2: -0.086, y2: 0.122, z2: -0.004, x3: -0.074, y3: 0.020, z3: -0.002, w: 0.024 },
          { x0: partX - 0.004, z0:  0.008, x1: -0.072, y1: 0.188, z1:  0.010, x2: -0.088, y2: 0.114, z2:  0.018, x3: -0.076, y3: 0.008, z3:  0.018, w: 0.024 },
          // Right side-swept curtain wave sweeping smoothly off right forehead & curving past right cheek
          { x0: partX, z0: -0.042, x1:  0.024, y1: 0.204, z1: -0.056, x2:  0.068, y2: 0.158, z2: -0.042, x3:  0.070, y3: 0.046, z3: -0.022, w: 0.023 },
          { x0: partX + 0.004, z0: -0.024, x1:  0.048, y1: 0.202, z1: -0.034, x2:  0.082, y2: 0.136, z2: -0.014, x3:  0.074, y3: 0.028, z3: -0.008, w: 0.025 },
          { x0: partX + 0.006, z0: -0.004, x1:  0.064, y1: 0.196, z1: -0.006, x2:  0.088, y2: 0.122, z2:  0.008, x3:  0.078, y3: 0.014, z3:  0.010, w: 0.025 },
          { x0: partX + 0.004, z0:  0.020, x1:  0.070, y1: 0.190, z1:  0.022, x2:  0.088, y2: 0.110, z2:  0.028, x3:  0.076, y3: 0.006, z3:  0.028, w: 0.024 },
          // Crown top volume locks with soft feminine lift
          { x0: partX, z0:  0.022, x1: -0.046, y1: 0.218, z1:  0.030, x2: -0.076, y2: 0.162, z2:  0.046, x3: -0.074, y3: 0.078, z3:  0.052, w: 0.024 },
          { x0: partX + 0.006, z0:  0.026, x1:  0.046, y1: 0.218, z1:  0.034, x2:  0.078, y2: 0.162, z2:  0.048, x3:  0.076, y3: 0.076, z3:  0.054, w: 0.024 }
        ]
      : [
          { x0: partX, z0: -0.034, x1: -0.060, y1: 0.192, z1: -0.040, x2: -0.080, y2: 0.124, z2: -0.018, x3: -0.070, y3: 0.030, z3: -0.012, w: 0.026 },
          { x0: partX, z0:  0.004, x1: -0.070, y1: 0.188, z1:  0.008, x2: -0.086, y2: 0.116, z2:  0.018, x3: -0.076, y3: 0.018, z3:  0.020, w: 0.026 },
          { x0: partX, z0: -0.038, x1:  0.032, y1: 0.202, z1: -0.050, x2:  0.074, y2: 0.148, z2: -0.032, x3:  0.072, y3: 0.038, z3: -0.016, w: 0.026 },
          { x0: partX, z0: -0.006, x1:  0.062, y1: 0.194, z1: -0.004, x2:  0.086, y2: 0.120, z2:  0.010, x3:  0.076, y3: 0.016, z3:  0.014, w: 0.026 },
          { x0: partX, z0:  0.024, x1:  0.044, y1: 0.214, z1:  0.034, x2:  0.076, y2: 0.158, z2:  0.050, x3:  0.074, y3: 0.076, z3:  0.056, w: 0.026 }
        ];
    for (let i = 0; i < lockSpecs.length; i++) {
      const lk = lockSpecs[i];
      const pts = [
        new THREE.Vector3(lk.x0, 0.222 * fScale, lk.z0 * fScale),
        new THREE.Vector3(lk.x1 * fScale, lk.y1 * fScale, lk.z1 * fScale),
        new THREE.Vector3(lk.x2 * fScale, lk.y2 * fScale, lk.z2 * fScale),
        new THREE.Vector3(lk.x3 * fScale, lk.y3 * fScale, lk.z3 * fScale)
      ];
      hairTopItems.push({
        geo: createSweptLockGeometry(
          pts,
          lk.w * 0.56 * fScale, lk.w * fScale, lk.w * 0.34 * fScale,
          0.0055 * fScale, 0.0078 * fScale, 0.0032 * fScale,
          lockLenSegs, lockRadSegs,
          hairDeepHex, hairBaseHex, hairLightHex,
          headCenter, 0.24
        ),
        color: hairBaseHex
      });
    }
  } else {
    // Male short layered textured top locks (brushed flat ribbons sweeping from side part with clean hairline!)
    const partSign = cfg.hairStyle === 'executive' ? -1 : 1;
    const topLockCount = desktop ? 11 : 6;
    for (let i = 0; i < topLockCount; i++) {
      const u = i / (topLockCount - 1); // 0 = front forelock -> 1 = rear crown
      const z0 = (-0.056 + u * 0.116) * fScale;
      const lift = (1.0 - Math.abs(u - 0.35)) * (cfg.hairStyle === 'layered' ? 0.010 : 0.006) * fScale;
      const yBase = (0.204 + 0.020 * Math.sin(u * Math.PI * 0.85)) * fScale;
      const xStart = partSign * (-0.044 + (i % 2) * 0.004) * fScale;
      const xMid = partSign * (0.006 + (i % 3) * 0.004) * fScale;
      const xEnd = partSign * (0.058 - 0.008 * Math.abs(u - 0.5)) * fScale;
      const zSweep = z0 - (1.0 - u) * 0.008 * fScale;
      const pts = [
        new THREE.Vector3(xStart, (yBase - 0.015 * fScale), z0 + 0.004 * fScale),
        new THREE.Vector3(xStart * 0.35 + xMid * 0.65, yBase + lift, zSweep - 0.003 * fScale),
        new THREE.Vector3(xMid * 0.35 + xEnd * 0.65, yBase + lift * 0.65 - 0.007 * fScale, zSweep),
        new THREE.Vector3(xEnd, yBase - 0.026 * fScale, z0 + 0.008 * fScale)
      ];
      const lockW = (desktop ? 0.0155 : 0.0195) * fScale;
      const lockH = (desktop ? 0.0058 : 0.0072) * fScale;
      const tipCol = (i % 3 === 0) ? hairLightHex : ((cfg.hairStyle === 'executive' && i % 4 === 1) ? silverAccent : hairBaseHex);
      hairTopItems.push({
        geo: createSweptLockGeometry(
          pts,
          lockW * 0.68, lockW, lockW * 0.42,
          lockH * 0.68, lockH, lockH * 0.42,
          lockLenSegs, lockRadSegs,
          hairDeepHex, hairBaseHex, tipCol,
          headCenter, 0.22
        ),
        color: hairBaseHex
      });
    }
    // 2-3 short counter-swept locks on the short side of the male part
    const minorCount = desktop ? 3 : 2;
    for (let m = 0; m < minorCount; m++) {
      const u = minorCount > 1 ? m / (minorCount - 1) : 0.5;
      const zM = (-0.044 + u * 0.076) * fScale;
      const pts = [
        new THREE.Vector3(partSign * -0.044 * fScale, 0.198 * fScale, zM),
        new THREE.Vector3(partSign * -0.068 * fScale, 0.184 * fScale, zM + 0.004 * fScale),
        new THREE.Vector3(partSign * -0.077 * fScale, 0.156 * fScale, zM + 0.010 * fScale)
      ];
      hairTopItems.push({
        geo: createSweptLockGeometry(
          pts,
          0.010 * fScale, 0.013 * fScale, 0.006 * fScale,
          0.006 * fScale, 0.0075 * fScale, 0.003 * fScale,
          5, lockRadSegs,
          hairDeepHex, hairBaseHex, hairLightHex,
          headCenter, 0.28
        ),
        color: hairBaseHex
      });
    }
  }
  const hairTopGeo = mergeGeometries(hairTopItems, true);
  ownedGeos.push(hairTopGeo);
  const hairTopMesh = new THREE.Mesh(hairTopGeo, hairMat);
  hairTopMesh.name = cfg.name + '_hair_top';
  hairTopMesh.castShadow = shadows;
  hairTopMesh.receiveShadow = shadows;
  headGroup.add(hairTopMesh);

  // LAYER 4 (Female ONLY): Flowing shoulder-length back & side-shoulder drape locks (_hair_drape)
  // Stays strictly clear of chair backrest (z < 0.12) and adds +1 mesh over male for cast_mesh_delta
  if (isFemale) {
    const drapeItems = [];
    const drapeCount = desktop ? 9 : 5;
    for (let i = 0; i < drapeCount; i++) {
      const u = (i / (drapeCount - 1)) * 2 - 1; // -1 left -> +1 right
      const ax = Math.abs(u);
      const xTop = u * 0.068 * fScale;
      const xBot = u * 0.088 * fScale;
      const zTop = (0.078 - 0.056 * ax * ax) * fScale;
      const zBot = (0.086 - 0.078 * ax * ax) * fScale;
      const yBot = (-0.048 + 0.016 * ax) * fScale;
      const pts = [
        new THREE.Vector3(xTop * 0.85, 0.145 * fScale, zTop - 0.006 * fScale),
        new THREE.Vector3(xTop, 0.085 * fScale, zTop + 0.008 * fScale),
        new THREE.Vector3((xTop + xBot) * 0.5, 0.015 * fScale, (zTop + zBot) * 0.5 + 0.008 * fScale),
        new THREE.Vector3(xBot, yBot, zBot)
      ];
      drapeItems.push({
        geo: createSweptLockGeometry(
          pts,
          0.016 * fScale, 0.022 * fScale, 0.010 * fScale,
          0.009 * fScale, 0.012 * fScale, 0.005 * fScale,
          lockLenSegs, lockRadSegs,
          hairDeepHex, hairBaseHex, hairLightHex,
          new THREE.Vector3(0, 0.04 * fScale, -0.02 * fScale), 0.30
        ),
        color: hairBaseHex
      });
    }
    const drapeGeo = mergeGeometries(drapeItems, true);
    ownedGeos.push(drapeGeo);
    const drapeMesh = new THREE.Mesh(drapeGeo, hairMat);
    drapeMesh.name = cfg.name + '_hair_drape';
    drapeMesh.castShadow = shadows;
    drapeMesh.receiveShadow = shadows;
    headGroup.add(drapeMesh);
  }

  // Apply world seating transform and initial gaze/mouth poses
  root.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
  root.rotation.y = cfg.rotY;
  if (cfg.leanX) {
    torsoGroup.rotation.x = cfg.leanX;
  }

  const initYaw = cfg.name === 'assessor' ? ASSESSOR_YAW_BASE : 0;
  const initPitch = cfg.name === 'assessor' ? ASSESSOR_PITCH_DOWN : 0;
  headGroup.rotation.set(initPitch, initYaw, 0);
  mouthProxy.scale.y = MOUTH_BASE_SCALE;

  const hipWorldY = cfg.pos[1];
  const shoulderWorldY = hipWorldY + shoulderLocalY;
  const headTopWorldY = hipWorldY + headPivotY + Math.max(skullTopLocalY, hairTopLocalY);

  root.userData = {
    name: cfg.name,
    sex,
    fingers: desktop ? 5 : 0,
    head: headGroup,
    eyes: eyesGroup,
    eyelidPivot,
    mouth: mouthProxy,
    jaw: jawGroup,
    upperLipMesh,
    lowerLipMesh,
    torso: torsoGroup,
    skinRig: null,
    mouthBaseY: mouthLocalY,
    phaseOffset: cfg.phaseOffset,
    yaw: initYaw,
    yawVel: 0,
    pitch: initPitch,
    pitchVel: 0,
    roll: 0,
    rollVel: 0,
    eyeYaw: 0,
    eyePitch: 0,
    mouthOpen: 0,
    blinkEnabled: desktop,
    blink: 0,
    blinkPhase: 'open',
    blinkElapsed: 0,
    blinkTimer: desktop ? (1.2 + Math.random() * 2.8) : 0,
    metrics: {
      hips: Math.round(hipWorldY * 10000) / 10000,
      shoulder: Math.round(shoulderWorldY * 10000) / 10000,
      headTop: Math.round(headTopWorldY * 10000) / 10000,
      headHeight: Math.round(headHeight * 10000) / 10000,
      shoulderWidth: Math.round(shoulderWidth * 10000) / 10000,
      hipWidth: Math.round(hipWidth * 10000) / 10000
    },
    ownedGeos,
    ownedMats
  };

  return root;
}

function disposeAvatar(avatarRoot) {
  if (!avatarRoot || !avatarRoot.userData) return;
  const geos = avatarRoot.userData.ownedGeos || [];
  const mats = avatarRoot.userData.ownedMats || [];
  if (avatarRoot.userData.skeleton && typeof avatarRoot.userData.skeleton.dispose === 'function') {
    try { avatarRoot.userData.skeleton.dispose(); } catch (e) {}
  }
  for (let i = 0; i < geos.length; i++) {
    try { geos[i].dispose(); } catch (e) {}
  }
  for (let i = 0; i < mats.length; i++) {
    try { mats[i].dispose(); } catch (e) {}
  }
}

function buildCandidateSelf(sharedGeos, shadows, mobile) {
  const desktop = !mobile;
  // First-person seated candidate ("you"): hips at (0.22, 0.46, 1.06), chair backrest behind camera,
  // forearms & hands resting palm-down on the near edge of the table (Y_PAD = 0.748, Y_WOOD = 0.740)
  // without penetrating the surface or blocking Part 2/3 materials.
  const root = new THREE.Group();
  root.name = 'you';
  root.position.set(0.22, 0.46, 1.06);
  root.rotation.y = 0;

  const skinHex = 0xd6a688;
  const clothHex = 0x2e3b4f;
  const cuffHex = tintHex(clothHex, -10);
  const shirtCuffHex = 0xeeece6;

  const skinMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.56,
    metalness: 0.0,
    sheen: 0.16,
    sheenRoughness: 0.78,
    sheenColor: new THREE.Color(0xffc6a8)
  });
  const clothMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.02
  });

  // Hand resting plane at local y = 0.289 -> world y = 0.749 (1 mm above desk pad 0.748, 9 mm above wood 0.740)
  const pose = {
    shL: new THREE.Vector3(-0.20, 0.44, -0.02),
    elL: new THREE.Vector3(-0.25, 0.318, -0.44),
    hdL: new THREE.Vector3(-0.175, 0.289, -0.715),
    shR: new THREE.Vector3(0.20, 0.44, -0.02),
    elR: new THREE.Vector3(0.25, 0.318, -0.44),
    hdR: new THREE.Vector3(0.175, 0.289, -0.715)
  };

  const limbSegs = desktop ? 10 : 7;
  const capSegs = desktop ? 3 : 2;
  const clothItems = [];
  const palmSkinItems = [];
  const handScale = 1.0;

  const arms = [
    { side: -1, tag: 'left', sh: pose.shL, el: pose.elL, hd: pose.hdL },
    { side: 1, tag: 'right', sh: pose.shR, el: pose.elR, hd: pose.hdR }
  ];
  const fingerOrder = ['thumb', 'index', 'middle', 'ring', 'pinky'];

  for (let i = 0; i < arms.length; i++) {
    const a = arms[i];
    const handYaw = -a.side * 0.10;
    const wristTarget = new THREE.Vector3(a.hd.x, a.hd.y + 0.014, a.hd.z + 0.032);
    const up = makeLimbSegment(a.sh, a.el, 0.044, 0.036, limbSegs, capSegs, 0);
    clothItems.push({ geo: up.geo, matrix: up.matrix, color: clothHex });
    clothItems.push({
      geo: new THREE.SphereGeometry(0.037, desktop ? 8 : 6, desktop ? 6 : 5),
      matrix: makeMatrix(a.el.x, a.el.y, a.el.z),
      color: tintHex(clothHex, -10)
    });
    const lo = makeLimbSegment(a.el, wristTarget, 0.035, 0.029, limbSegs, capSegs, 0.036);
    clothItems.push({ geo: lo.geo, matrix: lo.matrix, color: clothHex });
    const cuffQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), lo.unit);
    const jacketCuffPos = lo.endPos.clone().addScaledVector(lo.unit, -0.012);
    clothItems.push({
      geo: new THREE.CylinderGeometry(0.0310, 0.0320, 0.030, desktop ? 10 : 7),
      matrix: new THREE.Matrix4().compose(jacketCuffPos, cuffQuat, new THREE.Vector3(1, 1, 1)),
      color: cuffHex
    });
    const shirtCuffPos = lo.endPos.clone().addScaledVector(lo.unit, 0.008);
    clothItems.push({
      geo: new THREE.CylinderGeometry(0.0278, 0.0286, 0.020, desktop ? 10 : 7),
      matrix: new THREE.Matrix4().compose(shirtCuffPos, cuffQuat, new THREE.Vector3(1, 1, 1)),
      color: shirtCuffHex
    });

    // Smooth wrist transition + sculpted palm + 5 anatomical fingers (nail beds, knuckle creases, opposable thumb)
    const wristStart = lo.endPos.clone().addScaledVector(lo.unit, 0.014);
    appendWristTransition(palmSkinItems, wristStart, a.hd, handYaw, handScale, desktop, skinHex);
    const handParts = buildHandPartLists(a.side, a.hd, handYaw, handScale, desktop, skinHex, true, true);
    for (let p = 0; p < handParts.palmItems.length; p++) {
      palmSkinItems.push(handParts.palmItems[p]);
    }

    // Separate named finger meshes (5 per side) for candidate's foreground hands
    const handGrp = new THREE.Group();
    handGrp.name = 'you_hand_' + a.tag;
    for (let f = 0; f < fingerOrder.length; f++) {
      const fName = fingerOrder[f];
      const fGeo = mergeGeometries(handParts.fingers[fName], true);
      const fMesh = new THREE.Mesh(fGeo, skinMat);
      fMesh.name = 'you_hand_' + a.tag + '_finger_' + fName;
      fMesh.castShadow = shadows;
      fMesh.receiveShadow = shadows;
      handGrp.add(fMesh);
    }
    root.add(handGrp);
  }

  const clothMesh = new THREE.Mesh(mergeGeometries(clothItems, true), clothMat);
  clothMesh.name = 'you_clothing';
  clothMesh.castShadow = shadows;
  clothMesh.receiveShadow = shadows;
  root.add(clothMesh);

  const skinMesh = new THREE.Mesh(mergeGeometries(palmSkinItems, true), skinMat);
  skinMesh.name = 'you_hands_palm';
  skinMesh.castShadow = shadows;
  skinMesh.receiveShadow = shadows;
  root.add(skinMesh);

  root.userData = { name: 'you', fingers: 5 };
  return root;
}

// Build architectural shell, furniture, table dressing, and contact shadows with heavy batching
function buildExamRoom(s, mobile, shadows) {
  const desktop = !mobile;
  roomPropNames = [];
  roomPropByName = {};

  // Room bounds: 5.2 m wide (-2.6..+2.6), 5.4 m deep (-2.55..+2.85), 2.7 m high
  const RW = 5.2;
  const RD = 5.4;
  const RH = 2.7;
  const Z_BACK = -2.55;
  const Z_FRONT = 2.85;
  const Z_MID = (Z_BACK + Z_FRONT) * 0.5;
  const X_L = -2.6;
  const X_R = 2.6;
  const DADO_H = 0.90;

  // PBR-ready materials (start untextured on frame 0; progressive loader attaches CC0 maps in place)
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0xa48c74,
    roughness: 0.78,
    metalness: 0.0,
    normalScale: new THREE.Vector2(0.8, 0.8)
  });
  const wallUpperMat = new THREE.MeshStandardMaterial({
    color: 0xe6e1d7,
    roughness: 0.9,
    metalness: 0.0,
    normalScale: new THREE.Vector2(0.55, 0.55)
  });
  const wallDadoMat = new THREE.MeshStandardMaterial({
    color: 0xc8c2b5,
    roughness: 0.88,
    metalness: 0.0,
    normalScale: new THREE.Vector2(0.55, 0.55)
  });
  const tableWoodMat = new THREE.MeshStandardMaterial({
    color: 0x6f4d36,
    roughness: 0.55,
    metalness: 0.04,
    normalScale: new THREE.Vector2(0.65, 0.65)
  });
  const fabricMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.0,
    normalScale: new THREE.Vector2(0.70, 0.70)
  });

  roomMats = {
    floor: floorMat,
    wallUpper: wallUpperMat,
    wallDado: wallDadoMat,
    tableWood: tableWoodMat,
    rugFabric: fabricMat,
    chairFabric: fabricMat
  };

  // Shared procedural atlas (1 single CanvasTexture for clock + whiteboard + certificate + contact shadows)
  roomAtlasTex = createRoomPropsAtlas();
  const atlasOpaqueMat = new THREE.MeshStandardMaterial({
    map: roomAtlasTex,
    roughness: 0.72,
    metalness: 0.0
  });
  const emissiveMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true
  });
  const mattePropsMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: desktop ? 0.84 : 0.74,
    metalness: 0.03
  });
  const satinPropsMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.08
  });
  const metalPropsMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.36,
    metalness: 0.65
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xdff0f5,
    roughness: 0.25,
    metalness: 0.08,
    transparent: true,
    opacity: 0.32,
    depthWrite: false
  });

  // 1. Floor (wood planks tiled ~4x4 m with slight UV rotation so seams never align with the rug)
  const floorGeo = tileUVs(new THREE.PlaneGeometry(RW, RD), RW / 4.0, RD / 4.0, 0.055);
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.name = 'room_floor';
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.set(0, 0, Z_MID);
  floorMesh.receiveShadow = shadows;
  s.add(floorMesh);

  // 2. Walls: upper plaster (y = 0.90..2.70, repeat 2 x 1.5 per wall) + lower dado (y = 0..0.90)
  const upperH = RH - DADO_H;
  const upperY = DADO_H + upperH * 0.5;
  const dadoY = DADO_H * 0.5;

  const upperWallsGeo = mergeGeometries([
    { geo: tileUVs(new THREE.PlaneGeometry(RW, upperH), 2.0, 1.5), matrix: makeMatrix(0, upperY, Z_BACK, 0, 0, 0) },
    { geo: tileUVs(new THREE.PlaneGeometry(RD, upperH), 2.0, 1.5), matrix: makeMatrix(X_L, upperY, Z_MID, 0, Math.PI * 0.5, 0) },
    { geo: tileUVs(new THREE.PlaneGeometry(RD, upperH), 2.0, 1.5), matrix: makeMatrix(X_R, upperY, Z_MID, 0, -Math.PI * 0.5, 0) },
    { geo: tileUVs(new THREE.PlaneGeometry(RW, upperH), 2.0, 1.5), matrix: makeMatrix(0, upperY, Z_FRONT, 0, Math.PI, 0) }
  ], false);
  const upperWallsMesh = new THREE.Mesh(upperWallsGeo, wallUpperMat);
  upperWallsMesh.name = 'room_walls_upper';
  upperWallsMesh.receiveShadow = shadows;
  s.add(upperWallsMesh);

  const lowerDadoGeo = mergeGeometries([
    { geo: tileUVs(new THREE.PlaneGeometry(RW, DADO_H), 2.0, 0.75), matrix: makeMatrix(0, dadoY, Z_BACK, 0, 0, 0) },
    { geo: tileUVs(new THREE.PlaneGeometry(RD, DADO_H), 2.0, 0.75), matrix: makeMatrix(X_L, dadoY, Z_MID, 0, Math.PI * 0.5, 0) },
    { geo: tileUVs(new THREE.PlaneGeometry(RD, DADO_H), 2.0, 0.75), matrix: makeMatrix(X_R, dadoY, Z_MID, 0, -Math.PI * 0.5, 0) },
    { geo: tileUVs(new THREE.PlaneGeometry(RW, DADO_H), 2.0, 0.75), matrix: makeMatrix(0, dadoY, Z_FRONT, 0, Math.PI, 0) }
  ], false);
  const lowerDadoMesh = new THREE.Mesh(lowerDadoGeo, wallDadoMat);
  lowerDadoMesh.name = 'room_walls_dado';
  lowerDadoMesh.receiveShadow = shadows;
  s.add(lowerDadoMesh);
  registerProp('walls_dado');

  // Batch collectors for architectural trim, matte props, satin props, metal props, dark wood, fabric, emissive, contact shadows
  const trimItems = [];
  const matteItems = [];
  const satinItems = [];
  const metalItems = [];
  const darkWoodItems = [];
  const fabricItems = [];
  const emissiveItems = [];
  const atlasItems = [];
  const contactItems = [];

  // 3. Ceiling + recessed light panels (merged into matteItems & emissiveItems for minimal draw calls)
  matteItems.push({
    geo: new THREE.PlaneGeometry(RW, RD),
    matrix: makeMatrix(0, RH, Z_MID, Math.PI * 0.5, 0, 0),
    color: 0xf0ede6
  });

  emissiveItems.push({
    geo: new THREE.PlaneGeometry(1.18, 0.50),
    matrix: makeMatrix(0, RH - 0.012, -1.05, Math.PI * 0.5, 0, 0),
    color: 0xfffbf4
  });
  registerProp('ceiling_light_1');
  if (desktop) {
    emissiveItems.push({
      geo: new THREE.PlaneGeometry(1.18, 0.50),
      matrix: makeMatrix(0, RH - 0.012, 0.35, Math.PI * 0.5, 0, 0),
      color: 0xfffbf4
    });
    registerProp('ceiling_light_2');
  }

  function addContactShadow(cx, cy, cz, w, d, rotY) {
    if (!desktop) return;
    const g = remapUVs(new THREE.PlaneGeometry(w, d), 0.52, 0.02, 0.98, 0.48);
    contactItems.push({
      geo: g,
      matrix: makeMatrix(cx, cy, cz, -Math.PI * 0.5, rotY || 0, 0)
    });
  }

  // Skirting boards + dado/chair rail on all four walls
  trimItems.push(
    { geo: new THREE.BoxGeometry(RW, 0.11, 0.022), matrix: makeMatrix(0, 0.055, Z_BACK + 0.011) },
    { geo: new THREE.BoxGeometry(RW, 0.11, 0.022), matrix: makeMatrix(0, 0.055, Z_FRONT - 0.011) },
    { geo: new THREE.BoxGeometry(0.022, 0.11, RD), matrix: makeMatrix(X_L + 0.011, 0.055, Z_MID) },
    { geo: new THREE.BoxGeometry(0.022, 0.11, RD), matrix: makeMatrix(X_R - 0.011, 0.055, Z_MID) },
    // Chair / dado rail at y = 0.90
    { geo: new THREE.BoxGeometry(RW, 0.042, 0.028), matrix: makeMatrix(0, DADO_H, Z_BACK + 0.014) },
    { geo: new THREE.BoxGeometry(RW, 0.042, 0.028), matrix: makeMatrix(0, DADO_H, Z_FRONT - 0.014) },
    { geo: new THREE.BoxGeometry(0.028, 0.042, RD), matrix: makeMatrix(X_L + 0.014, DADO_H, Z_MID) },
    { geo: new THREE.BoxGeometry(0.028, 0.042, RD), matrix: makeMatrix(X_R - 0.014, DADO_H, Z_MID) }
  );
  registerProp('skirting_boards', 4);
  registerProp('chair_rail', 4);

  // Thin ceiling cornice + recessed light panel bezels (desktop)
  if (desktop) {
    trimItems.push(
      { geo: new THREE.BoxGeometry(RW, 0.065, 0.045), matrix: makeMatrix(0, RH - 0.032, Z_BACK + 0.022) },
      { geo: new THREE.BoxGeometry(RW, 0.065, 0.045), matrix: makeMatrix(0, RH - 0.032, Z_FRONT - 0.022) },
      { geo: new THREE.BoxGeometry(0.045, 0.065, RD), matrix: makeMatrix(X_L + 0.022, RH - 0.032, Z_MID) },
      { geo: new THREE.BoxGeometry(0.045, 0.065, RD), matrix: makeMatrix(X_R - 0.022, RH - 0.032, Z_MID) }
    );
    // Light panel bezels
    const lpZ = [-1.05, 0.35];
    for (let i = 0; i < lpZ.length; i++) {
      trimItems.push(
        { geo: new THREE.BoxGeometry(1.24, 0.024, 0.03), matrix: makeMatrix(0, RH - 0.012, lpZ[i] - 0.265) },
        { geo: new THREE.BoxGeometry(1.24, 0.024, 0.03), matrix: makeMatrix(0, RH - 0.012, lpZ[i] + 0.265) },
        { geo: new THREE.BoxGeometry(0.03, 0.024, 0.56), matrix: makeMatrix(-0.605, RH - 0.012, lpZ[i]) },
        { geo: new THREE.BoxGeometry(0.03, 0.024, 0.56), matrix: makeMatrix(0.605, RH - 0.012, lpZ[i]) }
      );
    }
    registerProp('cornice', 4);
  }

  // 4. Left-wall Window (z = -0.35, width 1.66, y = 0.96..2.30) + sill, reveal, blinds, pull cord, daylight plane
  const winZ = -0.35;
  const winW = 1.66;
  const winH = 1.34;
  const winCY = 0.96 + winH * 0.5;
  emissiveItems.push({
    geo: new THREE.PlaneGeometry(winW - 0.08, winH - 0.08),
    matrix: makeMatrix(X_L + 0.015, winCY, winZ, 0, Math.PI * 0.5, 0),
    color: 0xf4f9ff
  });

  // Frame, reveal, mullion, and protruding sill
  trimItems.push(
    { geo: new THREE.BoxGeometry(0.11, 0.065, winW + 0.14), matrix: makeMatrix(X_L + 0.055, 0.96 + winH + 0.025, winZ) },
    { geo: new THREE.BoxGeometry(0.14, 0.042, winW + 0.20), matrix: makeMatrix(X_L + 0.070, 0.942, winZ) },
    { geo: new THREE.BoxGeometry(0.11, winH + 0.06, 0.07), matrix: makeMatrix(X_L + 0.055, winCY, winZ - winW * 0.5 - 0.025) },
    { geo: new THREE.BoxGeometry(0.11, winH + 0.06, 0.07), matrix: makeMatrix(X_L + 0.055, winCY, winZ + winW * 0.5 + 0.025) },
    { geo: new THREE.BoxGeometry(0.05, winH, 0.036), matrix: makeMatrix(X_L + 0.038, winCY, winZ) },
    // Headrail for Venetian blinds
    { geo: new THREE.BoxGeometry(0.055, 0.045, winW - 0.06), matrix: makeMatrix(X_L + 0.075, 0.96 + winH - 0.03, winZ) }
  );
  registerProp('window_frame');

  if (desktop) {
    // Six horizontal blind slats across the upper window + pull cord with weight
    for (let i = 0; i < 6; i++) {
      const sy = 2.18 - i * 0.082;
      satinItems.push({
        geo: new THREE.BoxGeometry(0.038, 0.008, winW - 0.10),
        matrix: makeMatrix(X_L + 0.078, sy, winZ, 0, 0, 0.28),
        color: 0xf2f0ea
      });
    }
    satinItems.push(
      { geo: new THREE.CylinderGeometry(0.003, 0.003, 0.88, 6), matrix: makeMatrix(X_L + 0.095, 1.72, winZ + winW * 0.5 - 0.09), color: 0xe6e2d8 },
      { geo: new THREE.CylinderGeometry(0.009, 0.007, 0.034, 8), matrix: makeMatrix(X_L + 0.095, 1.27, winZ + winW * 0.5 - 0.09), color: 0xd9d3c6 }
    );
    registerProp('window_blind', 6);
    registerProp('blind_pull_cord');
  } else {
    // Phone tier: single blind plane
    satinItems.push({
      geo: new THREE.BoxGeometry(0.012, 0.46, winW - 0.10),
      matrix: makeMatrix(X_L + 0.076, 2.02, winZ),
      color: 0xf0eee8
    });
    registerProp('window_blind');
  }

  // 5. Radiator under the window (with valve and two brackets)
  const radZ = winZ;
  satinItems.push(
    { geo: new THREE.BoxGeometry(0.085, 0.56, 1.12), matrix: makeMatrix(X_L + 0.072, 0.44, radZ), color: 0xf1efe9 }
  );
  if (desktop) {
    for (let r = -5; r <= 5; r++) {
      satinItems.push({
        geo: new THREE.BoxGeometry(0.096, 0.52, 0.026),
        matrix: makeMatrix(X_L + 0.076, 0.44, radZ + r * 0.096),
        color: 0xe6e3dc
      });
    }
    // Two brackets + feed pipe + thermostatic valve
    metalItems.push(
      { geo: new THREE.BoxGeometry(0.06, 0.025, 0.04), matrix: makeMatrix(X_L + 0.03, 0.66, radZ - 0.40), color: 0x9aa0a8 },
      { geo: new THREE.BoxGeometry(0.06, 0.025, 0.04), matrix: makeMatrix(X_L + 0.03, 0.66, radZ + 0.40), color: 0x9aa0a8 },
      { geo: new THREE.CylinderGeometry(0.011, 0.011, 0.22, 8), matrix: makeMatrix(X_L + 0.072, 0.11, radZ + 0.61), color: 0xaeb4bc },
      { geo: new THREE.CylinderGeometry(0.011, 0.011, 0.22, 8), matrix: makeMatrix(X_L + 0.072, 0.11, radZ - 0.61), color: 0xaeb4bc }
    );
    satinItems.push({
      geo: new THREE.CylinderGeometry(0.022, 0.018, 0.068, 10),
      matrix: makeMatrix(X_L + 0.072, 0.24, radZ + 0.61),
      color: 0xf7f6f2
    });
    registerProp('radiator_valve');
  }
  registerProp('radiator');

  // 6. Back Wall Door (x = 1.56, w = 0.86, h = 2.04) with frame, recessed panels, hinges, handle
  const doorX = 1.56;
  const doorW = 0.86;
  const doorH = 2.04;
  trimItems.push(
    { geo: new THREE.BoxGeometry(doorW + 0.14, 0.07, 0.055), matrix: makeMatrix(doorX, doorH + 0.035, Z_BACK + 0.027) },
    { geo: new THREE.BoxGeometry(0.07, doorH + 0.06, 0.055), matrix: makeMatrix(doorX - doorW * 0.5 - 0.035, doorH * 0.5, Z_BACK + 0.027) },
    { geo: new THREE.BoxGeometry(0.07, doorH + 0.06, 0.055), matrix: makeMatrix(doorX + doorW * 0.5 + 0.035, doorH * 0.5, Z_BACK + 0.027) }
  );
  satinItems.push(
    { geo: new THREE.BoxGeometry(doorW, doorH, 0.036), matrix: makeMatrix(doorX, doorH * 0.5, Z_BACK + 0.020), color: 0x9b7958 },
    // Upper and lower recessed trim panels
    { geo: new THREE.BoxGeometry(0.56, 0.78, 0.012), matrix: makeMatrix(doorX, 1.44, Z_BACK + 0.038), color: 0x8b6a4b },
    { geo: new THREE.BoxGeometry(0.56, 0.64, 0.012), matrix: makeMatrix(doorX, 0.54, Z_BACK + 0.038), color: 0x8b6a4b }
  );
  // Lever handle + escutcheon + 3 hinges
  metalItems.push(
    { geo: new THREE.BoxGeometry(0.036, 0.14, 0.010), matrix: makeMatrix(doorX - 0.34, 1.00, Z_BACK + 0.044), color: 0xc8cdd4 },
    { geo: new THREE.BoxGeometry(0.11, 0.018, 0.018), matrix: makeMatrix(doorX - 0.295, 1.03, Z_BACK + 0.082), color: 0xd0d5dc },
    { geo: new THREE.CylinderGeometry(0.009, 0.009, 0.042, 8), matrix: makeMatrix(doorX - 0.34, 1.03, Z_BACK + 0.062, Math.PI * 0.5, 0, 0), color: 0xbac0c8 }
  );
  const hingeYs = [0.34, 1.02, 1.72];
  for (let i = 0; i < hingeYs.length; i++) {
    metalItems.push({
      geo: new THREE.CylinderGeometry(0.008, 0.008, 0.085, 8),
      matrix: makeMatrix(doorX + doorW * 0.5 - 0.004, hingeYs[i], Z_BACK + 0.042),
      color: 0xb7bec7
    });
  }
  registerProp('room_door');

  // Light switch, wall socket, and waste bin near the door (desktop)
  if (desktop) {
    satinItems.push(
      { geo: new THREE.BoxGeometry(0.085, 0.085, 0.014), matrix: makeMatrix(0.98, 1.18, Z_BACK + 0.007), color: 0xf4f3ef },
      { geo: new THREE.BoxGeometry(0.016, 0.030, 0.012), matrix: makeMatrix(0.98, 1.18, Z_BACK + 0.016, 0.18, 0, 0), color: 0xe6e4de },
      // Twin wall socket at y = 0.34
      { geo: new THREE.BoxGeometry(0.145, 0.085, 0.016), matrix: makeMatrix(0.98, 0.34, Z_BACK + 0.008), color: 0xf4f3ef }
    );
    matteItems.push(
      { geo: new THREE.BoxGeometry(0.018, 0.022, 0.006), matrix: makeMatrix(0.945, 0.34, Z_BACK + 0.018), color: 0x3a3d42 },
      { geo: new THREE.BoxGeometry(0.018, 0.022, 0.006), matrix: makeMatrix(1.015, 0.34, Z_BACK + 0.018), color: 0x3a3d42 }
    );
    registerProp('light_switch');
    registerProp('wall_socket');

    // Waste bin by the door
    metalItems.push(
      { geo: new THREE.CylinderGeometry(0.135, 0.105, 0.32, 14, 1, true), matrix: makeMatrix(0.98, 0.16, Z_BACK + 0.24), color: 0x4b515a },
      { geo: new THREE.CylinderGeometry(0.105, 0.105, 0.01, 14), matrix: makeMatrix(0.98, 0.005, Z_BACK + 0.24), color: 0x3c4148 },
      { geo: new THREE.TorusGeometry(0.135, 0.007, 6, 16), matrix: makeMatrix(0.98, 0.32, Z_BACK + 0.24, Math.PI * 0.5, 0, 0), color: 0x626973 }
    );
    addContactShadow(0.98, 0.003, Z_BACK + 0.24, 0.38, 0.38);
    registerProp('waste_bin');
  }

  // 7. Back Wall: Wall Clock at 10:15, Whiteboard with Timetable, Framed Certificate, Cork Noticeboard
  // Wall clock (x = 0.56, y = 2.02, z = Z_BACK + 0.02)
  metalItems.push({
    geo: new THREE.CylinderGeometry(0.158, 0.158, 0.032, 20),
    matrix: makeMatrix(0.56, 2.02, Z_BACK + 0.016, Math.PI * 0.5, 0, 0),
    color: 0x2c3036
  });
  atlasItems.push({
    geo: remapUVs(new THREE.CircleGeometry(0.144, 24), 0.02, 0.52, 0.48, 0.98),
    matrix: makeMatrix(0.56, 2.02, Z_BACK + 0.034)
  });
  registerProp('wall_clock');

  // Whiteboard with exam timetable (x = -0.22, y = 1.64, 0.96 x 0.62 m)
  const wbX = -0.22;
  const wbY = 1.64;
  metalItems.push(
    { geo: new THREE.BoxGeometry(1.00, 0.026, 0.024), matrix: makeMatrix(wbX, wbY + 0.32, Z_BACK + 0.016), color: 0xaab1ba },
    { geo: new THREE.BoxGeometry(1.00, 0.026, 0.024), matrix: makeMatrix(wbX, wbY - 0.32, Z_BACK + 0.016), color: 0xaab1ba },
    { geo: new THREE.BoxGeometry(0.026, 0.66, 0.024), matrix: makeMatrix(wbX - 0.49, wbY, Z_BACK + 0.016), color: 0xaab1ba },
    { geo: new THREE.BoxGeometry(0.026, 0.66, 0.024), matrix: makeMatrix(wbX + 0.49, wbY, Z_BACK + 0.016), color: 0xaab1ba },
    // Marker tray
    { geo: new THREE.BoxGeometry(0.42, 0.014, 0.055), matrix: makeMatrix(wbX, wbY - 0.335, Z_BACK + 0.036), color: 0x9aa2ac }
  );
  atlasItems.push({
    geo: remapUVs(new THREE.PlaneGeometry(0.95, 0.61), 0.51, 0.51, 0.99, 0.99),
    matrix: makeMatrix(wbX, wbY, Z_BACK + 0.022)
  });
  if (desktop) {
    satinItems.push(
      { geo: new THREE.CylinderGeometry(0.008, 0.008, 0.12, 6), matrix: makeMatrix(wbX - 0.08, wbY - 0.322, Z_BACK + 0.048, 0, 0, Math.PI * 0.5), color: 0x20477a },
      { geo: new THREE.CylinderGeometry(0.008, 0.008, 0.12, 6), matrix: makeMatrix(wbX + 0.08, wbY - 0.322, Z_BACK + 0.048, 0, 0, Math.PI * 0.5), color: 0x24272b }
    );
  }
  registerProp('whiteboard');

  // Framed certificate (x = 0.56, y = 1.48, desktop)
  if (desktop) {
    darkWoodItems.push(
      { geo: new THREE.BoxGeometry(0.39, 0.49, 0.022), matrix: makeMatrix(0.56, 1.48, Z_BACK + 0.011) }
    );
    atlasItems.push({
      geo: remapUVs(new THREE.PlaneGeometry(0.33, 0.43), 0.02, 0.02, 0.48, 0.48),
      matrix: makeMatrix(0.56, 1.48, Z_BACK + 0.024)
    });
    registerProp('framed_certificate');
  }

  // Cork noticeboard (x = -1.32, y = 1.54, 0.88 x 0.60 m) + 5 pinned sheets + 2 sticky notes + red pin
  const cbX = -1.32;
  const cbY = 1.54;
  darkWoodItems.push(
    { geo: new THREE.BoxGeometry(0.92, 0.032, 0.028), matrix: makeMatrix(cbX, cbY + 0.31, Z_BACK + 0.014) },
    { geo: new THREE.BoxGeometry(0.92, 0.032, 0.028), matrix: makeMatrix(cbX, cbY - 0.31, Z_BACK + 0.014) },
    { geo: new THREE.BoxGeometry(0.032, 0.64, 0.028), matrix: makeMatrix(cbX - 0.445, cbY, Z_BACK + 0.014) },
    { geo: new THREE.BoxGeometry(0.032, 0.64, 0.028), matrix: makeMatrix(cbX + 0.445, cbY, Z_BACK + 0.014) }
  );
  matteItems.push({
    geo: new THREE.BoxGeometry(0.86, 0.59, 0.014),
    matrix: makeMatrix(cbX, cbY, Z_BACK + 0.010),
    color: 0xb68657
  });
  registerProp('cork_noticeboard');

  if (desktop) {
    const sheets = [
      { x: -0.27, y: 0.12, w: 0.17, h: 0.22, rz: 0.03, col: 0xf7f5ee },
      { x: -0.06, y: 0.11, w: 0.18, h: 0.23, rz: -0.02, col: 0xf2f4f8 },
      { x: 0.17, y: 0.13, w: 0.16, h: 0.21, rz: 0.02, col: 0xf8f6f0 },
      { x: -0.22, y: -0.13, w: 0.20, h: 0.18, rz: -0.03, col: 0xf6f3eb },
      { x: 0.04, y: -0.14, w: 0.17, h: 0.20, rz: 0.04, col: 0xf4f6f2 }
    ];
    for (let i = 0; i < sheets.length; i++) {
      const sh = sheets[i];
      matteItems.push({
        geo: new THREE.BoxGeometry(sh.w, sh.h, 0.003),
        matrix: makeMatrix(cbX + sh.x, cbY + sh.y, Z_BACK + 0.020, 0, 0, sh.rz),
        color: sh.col
      });
      // Subtle printed text header bars on each pinned sheet
      matteItems.push({
        geo: new THREE.BoxGeometry(sh.w * 0.72, 0.014, 0.002),
        matrix: makeMatrix(cbX + sh.x, cbY + sh.y + sh.h * 0.28, Z_BACK + 0.0225, 0, 0, sh.rz),
        color: 0x3b4d66
      });
    }
    registerProp('noticeboard_sheets', 5);

    // Two sticky notes (yellow and mint)
    matteItems.push(
      { geo: new THREE.BoxGeometry(0.082, 0.082, 0.003), matrix: makeMatrix(cbX + 0.28, cbY - 0.08, Z_BACK + 0.021, 0, 0, -0.08), color: 0xf2dc74 },
      { geo: new THREE.BoxGeometry(0.082, 0.082, 0.003), matrix: makeMatrix(cbX + 0.31, cbY - 0.18, Z_BACK + 0.022, 0, 0, 0.06), color: 0xaed9be }
    );
    registerProp('sticky_notes', 2);

    // Red pushpin + silver pins
    satinItems.push({
      geo: new THREE.SphereGeometry(0.009, 8, 6),
      matrix: makeMatrix(cbX - 0.27, cbY + 0.21, Z_BACK + 0.026),
      color: 0xc92a2a
    });
    for (let i = 1; i < sheets.length; i++) {
      satinItems.push({
        geo: new THREE.SphereGeometry(0.007, 6, 5),
        matrix: makeMatrix(cbX + sheets[i].x, cbY + sheets[i].y + sheets[i].h * 0.42, Z_BACK + 0.025),
        color: i === 2 ? 0x2c5aa0 : 0xd4a437
      });
    }
    registerProp('red_pushpin');
  }

  // 8. Potted plant in far-left corner (-2.14, 0, -2.14) with terracotta pot, soil, stems, layered leaves
  const plX = -2.14;
  const plZ = -2.14;
  matteItems.push(
    { geo: new THREE.CylinderGeometry(0.165, 0.12, 0.30, 14), matrix: makeMatrix(plX, 0.15, plZ), color: 0xa65c42 },
    { geo: new THREE.CylinderGeometry(0.176, 0.170, 0.036, 14), matrix: makeMatrix(plX, 0.295, plZ), color: 0xb1664b },
    // Dark soil inside pot
    { geo: new THREE.CylinderGeometry(0.152, 0.152, 0.02, 12), matrix: makeMatrix(plX, 0.285, plZ), color: 0x3b2c22 }
  );
  const leafCount = desktop ? 12 : 6;
  for (let i = 0; i < leafCount; i++) {
    const a = (i / leafCount) * Math.PI * 2 + (i % 2) * 0.25;
    const tier = i % 3;
    const stemH = 0.28 + tier * 0.14;
    const lean = 0.34 + tier * 0.14;
    const lx = plX + Math.cos(a) * (0.08 + tier * 0.055);
    const lz = plZ + Math.sin(a) * (0.08 + tier * 0.055);
    const ly = 0.30 + stemH;
    matteItems.push({
      geo: new THREE.CylinderGeometry(0.006, 0.009, stemH, 5),
      matrix: makeMatrix(plX + Math.cos(a) * 0.04, 0.29 + stemH * 0.45, plZ + Math.sin(a) * 0.04, Math.sin(a) * 0.2, 0, -Math.cos(a) * 0.2),
      color: 0x3b5c34
    });
    satinItems.push({
      geo: new THREE.BoxGeometry(0.12, 0.008, 0.21),
      matrix: makeMatrix(lx, ly, lz, lean, -a + Math.PI * 0.5, 0),
      color: i % 2 === 0 ? 0x3e6b3a : 0x4b7d42
    });
  }
  addContactShadow(plX, 0.003, plZ, 0.50, 0.50);
  registerProp('potted_plant');

  // 9. Side table with stack of exam papers along left wall (-2.18, 0, -1.48)
  const stX = -2.18;
  const stZ = -1.48;
  darkWoodItems.push(
    { geo: new THREE.BoxGeometry(0.46, 0.028, 0.58), matrix: makeMatrix(stX, 0.62, stZ) },
    { geo: new THREE.BoxGeometry(0.40, 0.018, 0.52), matrix: makeMatrix(stX, 0.20, stZ) },
    { geo: new THREE.BoxGeometry(0.032, 0.606, 0.032), matrix: makeMatrix(stX - 0.19, 0.303, stZ - 0.25) },
    { geo: new THREE.BoxGeometry(0.032, 0.606, 0.032), matrix: makeMatrix(stX + 0.19, 0.303, stZ - 0.25) },
    { geo: new THREE.BoxGeometry(0.032, 0.606, 0.032), matrix: makeMatrix(stX - 0.19, 0.303, stZ + 0.25) },
    { geo: new THREE.BoxGeometry(0.032, 0.606, 0.032), matrix: makeMatrix(stX + 0.19, 0.303, stZ + 0.25) }
  );
  addContactShadow(stX, 0.003, stZ, 0.68, 0.78);
  registerProp('side_table');

  if (desktop) {
    for (let p = 0; p < 5; p++) {
      matteItems.push({
        geo: new THREE.BoxGeometry(0.22, 0.007, 0.30),
        matrix: makeMatrix(stX + (p % 2 ? 0.004 : -0.004), 0.638 + p * 0.0075, stZ, 0, (p - 2) * 0.04, 0),
        color: p % 2 === 0 ? 0xf6f4ed : 0xefece2
      });
    }
    addContactShadow(stX, 0.635, stZ, 0.28, 0.36);
  } else {
    matteItems.push({
      geo: new THREE.BoxGeometry(0.22, 0.036, 0.30),
      matrix: makeMatrix(stX, 0.652, stZ, 0, 0.04, 0),
      color: 0xf4f1e8
    });
  }
  registerProp('exam_paper_stack');

  // 10. Coat rack in far-right corner (2.22, 0, -2.10) with 2 coats + bag (desktop) or 1 coat (phone)
  const crX = 2.22;
  const crZ = -2.10;
  darkWoodItems.push(
    { geo: new THREE.CylinderGeometry(0.022, 0.028, 1.72, 10), matrix: makeMatrix(crX, 0.86, crZ) },
    { geo: new THREE.CylinderGeometry(0.22, 0.24, 0.032, 14), matrix: makeMatrix(crX, 0.016, crZ) }
  );
  // Four upper hooks
  for (let h = 0; h < 4; h++) {
    const a = h * Math.PI * 0.5 + 0.4;
    metalItems.push({
      geo: new THREE.CylinderGeometry(0.007, 0.007, 0.14, 6),
      matrix: makeMatrix(crX + Math.cos(a) * 0.06, 1.66, crZ + Math.sin(a) * 0.06, Math.sin(a) * 0.65, 0, -Math.cos(a) * 0.65),
      color: 0x3b3f46
    });
  }
  addContactShadow(crX, 0.003, crZ, 0.60, 0.60);
  registerProp('coat_rack');

  // Coat 1 (navy wool coat draped cleanly down left side of rack)
  matteItems.push(
    { geo: new THREE.CylinderGeometry(0.08, 0.145, 0.82, 10), matrix: makeMatrix(crX - 0.09, 1.24, crZ + 0.04, 0.05, 0, 0.10), color: 0x2a3950 },
    { geo: new THREE.SphereGeometry(0.082, 10, 8), matrix: makeMatrix(crX - 0.07, 1.65, crZ + 0.03), color: 0x2a3950 }
  );
  registerProp('coat_1');

  if (desktop) {
    // Coat 2 (warm olive trench coat on opposite hook)
    matteItems.push(
      { geo: new THREE.CylinderGeometry(0.075, 0.138, 0.78, 10), matrix: makeMatrix(crX + 0.09, 1.22, crZ - 0.03, -0.04, 0, -0.08), color: 0x5d6448 },
      { geo: new THREE.SphereGeometry(0.078, 10, 8), matrix: makeMatrix(crX + 0.07, 1.61, crZ - 0.02), color: 0x5d6448 }
    );
    registerProp('coat_2');
    // Hanging leather/canvas satchel bag on lower peg
    matteItems.push(
      { geo: new THREE.BoxGeometry(0.11, 0.28, 0.24), matrix: makeMatrix(crX - 0.05, 1.06, crZ + 0.14, 0.08, 0.25, 0), color: 0x6b4730 },
      { geo: new THREE.BoxGeometry(0.025, 0.26, 0.02), matrix: makeMatrix(crX - 0.05, 1.32, crZ + 0.12, 0.15, 0.25, 0), color: 0x4f3322 }
    );
    registerProp('hanging_bag');
  }

  // 11. Bookshelf along Right Wall (x = 2.38, z = -0.85, 3 shelves, 9 book spines, smaller plant)
  if (desktop) {
    const bsX = 2.38;
    const bsZ = -0.85;
    darkWoodItems.push(
      // Left/right uprights & back panel
      { geo: new THREE.BoxGeometry(0.32, 1.30, 0.028), matrix: makeMatrix(bsX, 0.65, bsZ - 0.44) },
      { geo: new THREE.BoxGeometry(0.32, 1.30, 0.028), matrix: makeMatrix(bsX, 0.65, bsZ + 0.44) },
      { geo: new THREE.BoxGeometry(0.018, 1.30, 0.90), matrix: makeMatrix(bsX + 0.15, 0.65, bsZ) },
      // Top + 3 shelves
      { geo: new THREE.BoxGeometry(0.32, 0.028, 0.90), matrix: makeMatrix(bsX, 1.30, bsZ) },
      { geo: new THREE.BoxGeometry(0.30, 0.024, 0.86), matrix: makeMatrix(bsX, 0.90, bsZ) },
      { geo: new THREE.BoxGeometry(0.30, 0.024, 0.86), matrix: makeMatrix(bsX, 0.50, bsZ) },
      { geo: new THREE.BoxGeometry(0.30, 0.024, 0.86), matrix: makeMatrix(bsX, 0.10, bsZ) }
    );
    addContactShadow(bsX, 0.003, bsZ, 0.46, 1.06);
    registerProp('bookshelf');

    // 9 varied book spines (one merged vertex-colored batch) across the three shelves
    const books = [
      { y: 0.912, z: -0.34, h: 0.26, t: 0.042, col: 0x264166 },
      { y: 0.912, z: -0.29, h: 0.24, t: 0.036, col: 0x7c2d2d },
      { y: 0.912, z: -0.24, h: 0.27, t: 0.046, col: 0x2e5842 },
      { y: 0.912, z: -0.18, h: 0.23, t: 0.038, col: 0x9b7938 },
      { y: 0.912, z: -0.13, h: 0.25, t: 0.040, col: 0x3b4252 },
      { y: 0.512, z: -0.30, h: 0.27, t: 0.048, col: 0x4c3b5c },
      { y: 0.512, z: -0.24, h: 0.24, t: 0.040, col: 0x2a5469 },
      { y: 0.512, z: -0.18, h: 0.26, t: 0.042, col: 0x824a34 },
      { y: 0.512, z: -0.12, h: 0.22, t: 0.036, col: 0x3d5c45 }
    ];
    for (let b = 0; b < books.length; b++) {
      const bk = books[b];
      matteItems.push({
        geo: new THREE.BoxGeometry(0.20, bk.h, bk.t),
        matrix: makeMatrix(bsX - 0.02, bk.y + bk.h * 0.5, bsZ + bk.z),
        color: bk.col
      });
    }
    registerProp('book_spines', books.length);

    // Second smaller potted plant on top of bookshelf
    const spX = bsX - 0.02;
    const spY = 1.314;
    const spZ = bsZ + 0.22;
    matteItems.push(
      { geo: new THREE.CylinderGeometry(0.068, 0.052, 0.11, 10), matrix: makeMatrix(spX, spY + 0.055, spZ), color: 0xe3dfd5 },
      { geo: new THREE.CylinderGeometry(0.062, 0.062, 0.012, 10), matrix: makeMatrix(spX, spY + 0.105, spZ), color: 0x3b2c22 }
    );
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      satinItems.push({
        geo: new THREE.BoxGeometry(0.045, 0.006, 0.095),
        matrix: makeMatrix(spX + Math.cos(a) * 0.04, spY + 0.15 + (i % 2) * 0.03, spZ + Math.sin(a) * 0.04, 0.5, -a + Math.PI * 0.5, 0),
        color: 0x45753d
      });
    }
    registerProp('shelf_plant');
  }

  // 12. Rug 2.60 x 1.90 under the table with visible woven border (batched with chairs into room_fabric)
  const rugGeo = tileUVs(new THREE.BoxGeometry(2.44, 0.008, 1.74), 4.0, 3.0);
  fabricItems.push({
    geo: rugGeo,
    matrix: makeMatrix(0, 0.004, -0.06),
    color: 0xb0b5bc
  });

  // Visible dark woven border framing the 2.60 x 1.90 rug
  matteItems.push(
    { geo: new THREE.BoxGeometry(2.60, 0.009, 0.085), matrix: makeMatrix(0, 0.0045, -0.06 - 0.907), color: 0x3f4754 },
    { geo: new THREE.BoxGeometry(2.60, 0.009, 0.085), matrix: makeMatrix(0, 0.0045, -0.06 + 0.907), color: 0x3f4754 },
    { geo: new THREE.BoxGeometry(0.085, 0.009, 1.74), matrix: makeMatrix(-1.257, 0.0045, -0.06), color: 0x3f4754 },
    { geo: new THREE.BoxGeometry(0.085, 0.009, 1.74), matrix: makeMatrix(1.257, 0.0045, -0.06), color: 0x3f4754 }
  );
  registerProp('rug');

  // 13. Exam Table: 1.60 x 0.80, top at y = 0.74, with apron and four sturdy legs
  // UV scale on tabletop keeps dark wood grain finely scaled (< 1 cm per streak)
  const tableTopGeo = tileUVs(new THREE.BoxGeometry(1.60, 0.036, 0.80), 3.2, 1.6);
  darkWoodItems.push(
    { geo: tableTopGeo, matrix: makeMatrix(0, 0.722, 0) },
    // Recessed apron rails under tabletop
    { geo: new THREE.BoxGeometry(1.42, 0.062, 0.024), matrix: makeMatrix(0, 0.673, -0.31) },
    { geo: new THREE.BoxGeometry(1.42, 0.062, 0.024), matrix: makeMatrix(0, 0.673, 0.31) },
    { geo: new THREE.BoxGeometry(0.024, 0.062, 0.60), matrix: makeMatrix(-0.71, 0.673, 0) },
    { geo: new THREE.BoxGeometry(0.024, 0.062, 0.60), matrix: makeMatrix(0.71, 0.673, 0) },
    // Four sturdy legs touching y = 0 exactly
    { geo: new THREE.BoxGeometry(0.052, 0.704, 0.052), matrix: makeMatrix(-0.71, 0.352, -0.31) },
    { geo: new THREE.BoxGeometry(0.052, 0.704, 0.052), matrix: makeMatrix(0.71, 0.352, -0.31) },
    { geo: new THREE.BoxGeometry(0.052, 0.704, 0.052), matrix: makeMatrix(-0.71, 0.352, 0.31) },
    { geo: new THREE.BoxGeometry(0.052, 0.704, 0.052), matrix: makeMatrix(0.71, 0.352, 0.31) }
  );
  addContactShadow(0, 0.010, 0, 1.82, 1.02);
  registerProp('exam_table');

  // Desk pad / blotter: 1.30 x 0.55 at y = 0.744
  matteItems.push(
    { geo: new THREE.BoxGeometry(1.30, 0.008, 0.55), matrix: makeMatrix(0, 0.744, 0), color: 0xd9d2c3 },
    { geo: new THREE.BoxGeometry(1.32, 0.006, 0.57), matrix: makeMatrix(0, 0.743, 0), color: 0x4b4238 }
  );
  registerProp('desk_pad');

  // 14. Four detailed chairs (legs, cross bar, seat cushion, backrest pad, back uprights)
  const seatsCfg = [
    { name: 'chair_partner', x: -0.60, z: 0.62, rotY: -0.42 },
    { name: 'chair_you', x: 0.22, z: 1.06, rotY: 0.0 },
    { name: 'chair_examiner', x: 0.18, z: -0.86, rotY: Math.PI },
    { name: 'chair_assessor', x: -0.46, z: -1.16, rotY: Math.PI * 0.94 }
  ];
  const chairCushionItems = [];
  const chairFrameItems = [];

  for (let i = 0; i < seatsCfg.length; i++) {
    const ch = seatsCfg[i];
    const base = makeMatrix(ch.x, 0, ch.z, 0, ch.rotY, 0);
    const localM = (px, py, pz, rx, ry, rz) => {
      const m = new THREE.Matrix4();
      return m.multiplyMatrices(base, makeMatrix(px, py, pz, rx, ry, rz));
    };

    // Upholstered seat cushion & curved-look angled backrest cushion (uses fabric_pattern_05 PBR)
    chairCushionItems.push(
      { geo: tileUVs(new THREE.BoxGeometry(0.45, 0.048, 0.44), 1.4, 1.4), matrix: localM(0, 0.445, 0), color: 0x455163 },
      { geo: tileUVs(new THREE.BoxGeometry(0.43, 0.34, 0.042), 1.4, 1.1), matrix: localM(0, 0.74, 0.215, -0.08, 0, 0), color: 0x455163 }
    );

    // Frame: 4 legs, front/back/side cross bars, seat rail, dual backrest uprights
    const legPos = [
      [-0.195, 0.215, -0.195],
      [0.195, 0.215, -0.195],
      [-0.195, 0.215, 0.195],
      [0.195, 0.215, 0.195]
    ];
    for (let l = 0; l < 4; l++) {
      chairFrameItems.push({
        geo: new THREE.BoxGeometry(0.028, 0.43, 0.028),
        matrix: localM(legPos[l][0], legPos[l][1], legPos[l][2]),
        color: 0x353940
      });
    }
    chairFrameItems.push(
      // Cross bars / stretchers
      { geo: new THREE.BoxGeometry(0.39, 0.022, 0.022), matrix: localM(0, 0.16, 0.195), color: 0x353940 },
      { geo: new THREE.BoxGeometry(0.39, 0.022, 0.022), matrix: localM(0, 0.16, -0.195), color: 0x353940 },
      { geo: new THREE.BoxGeometry(0.022, 0.022, 0.39), matrix: localM(-0.195, 0.16, 0), color: 0x353940 },
      { geo: new THREE.BoxGeometry(0.022, 0.022, 0.39), matrix: localM(0.195, 0.16, 0), color: 0x353940 },
      // Under-seat rail + backrest uprights
      { geo: new THREE.BoxGeometry(0.42, 0.022, 0.41), matrix: localM(0, 0.416, 0), color: 0x2d3138 },
      { geo: new THREE.BoxGeometry(0.026, 0.46, 0.026), matrix: localM(-0.185, 0.65, 0.215, -0.08, 0, 0), color: 0x353940 },
      { geo: new THREE.BoxGeometry(0.026, 0.46, 0.026), matrix: localM(0.185, 0.65, 0.215, -0.08, 0, 0), color: 0x353940 }
    );
    addContactShadow(ch.x, 0.010, ch.z, 0.64, 0.64, ch.rotY);
    registerProp(ch.name);
  }

  for (let i = 0; i < chairCushionItems.length; i++) {
    fabricItems.push(chairCushionItems[i]);
  }
  if (fabricItems.length) {
    const fabricMesh = new THREE.Mesh(mergeGeometries(fabricItems, true), fabricMat);
    fabricMesh.name = 'room_fabric';
    fabricMesh.castShadow = shadows;
    fabricMesh.receiveShadow = shadows;
    s.add(fabricMesh);
  }

  for (let i = 0; i < chairFrameItems.length; i++) {
    metalItems.push(chairFrameItems[i]);
  }

  // 15. Table Dressing — strictly clear of Part 2 photos (x=+-0.27, z=+0.20) & Part 3 card (x=0, z=+0.03)
  const Y_PAD = 0.748;
  const Y_WOOD = 0.740;

  // Examiner clipboard with visible metallic spring clip (x = 0.18, z = -0.25)
  const cbTbl = makeMatrix(0.18, Y_PAD, -0.25, 0, 0.12, 0);
  const cbLocal = (px, py, pz) => new THREE.Matrix4().multiplyMatrices(cbTbl, makeMatrix(px, py, pz));
  matteItems.push(
    { geo: new THREE.BoxGeometry(0.21, 0.006, 0.24), matrix: cbLocal(0, 0.003, 0), color: 0x5c4330 },
    { geo: new THREE.BoxGeometry(0.185, 0.003, 0.21), matrix: cbLocal(0, 0.0075, 0.006), color: 0xf6f3eb },
    // Subtle ruled lines on clipboard sheet
    { geo: new THREE.BoxGeometry(0.14, 0.001, 0.008), matrix: cbLocal(0, 0.0096, -0.055), color: 0x364a63 },
    { geo: new THREE.BoxGeometry(0.15, 0.001, 0.004), matrix: cbLocal(0, 0.0096, -0.025), color: 0x9aa3ad },
    { geo: new THREE.BoxGeometry(0.15, 0.001, 0.004), matrix: cbLocal(0, 0.0096, 0.005), color: 0x9aa3ad }
  );
  metalItems.push(
    { geo: new THREE.BoxGeometry(0.078, 0.012, 0.022), matrix: cbLocal(0, 0.011, -0.102), color: 0xbac0c8 },
    { geo: new THREE.BoxGeometry(0.032, 0.018, 0.010), matrix: cbLocal(0, 0.016, -0.106), color: 0x9fa6b0 }
  );
  addContactShadow(0.18, Y_PAD + 0.0008, -0.25, 0.25, 0.28, 0.12);
  registerProp('examiner_clipboard');

  // Two blank folded name cards (partner side & candidate side, well clear of photos)
  const nameCards = [
    { name: 'name_card_left', x: -0.52, z: 0.31, ry: 0.24 },
    { name: 'name_card_right', x: 0.52, z: 0.31, ry: -0.20 }
  ];
  for (let i = 0; i < nameCards.length; i++) {
    const nc = nameCards[i];
    const baseY = Math.abs(nc.x) < 0.64 && Math.abs(nc.z) < 0.27 ? Y_PAD : Y_WOOD;
    const base = makeMatrix(nc.x, baseY, nc.z, 0, nc.ry, 0);
    const frontM = new THREE.Matrix4().multiplyMatrices(base, makeMatrix(0, 0.024, 0.011, -0.34, 0, 0));
    const backM = new THREE.Matrix4().multiplyMatrices(base, makeMatrix(0, 0.024, -0.011, 0.34, 0, 0));
    matteItems.push(
      { geo: new THREE.BoxGeometry(0.135, 0.052, 0.0025), matrix: frontM, color: 0xf8f6f1 },
      { geo: new THREE.BoxGeometry(0.135, 0.052, 0.0025), matrix: backM, color: 0xeeeae1 }
    );
    addContactShadow(nc.x, baseY + 0.0008, nc.z, 0.16, 0.075, nc.ry);
    registerProp(nc.name);
  }

  // Small stack of assessment mark sheets (x = -0.36, z = -0.26)
  matteItems.push(
    { geo: new THREE.BoxGeometry(0.19, 0.008, 0.22), matrix: makeMatrix(-0.36, Y_PAD + 0.004, -0.26, 0, -0.08, 0), color: 0xf3f0e6 },
    { geo: new THREE.BoxGeometry(0.19, 0.003, 0.22), matrix: makeMatrix(-0.356, Y_PAD + 0.0095, -0.258, 0, -0.04, 0), color: 0xfaf8f2 }
  );
  addContactShadow(-0.36, Y_PAD + 0.0008, -0.26, 0.23, 0.26, -0.08);
  registerProp('mark_sheets');

  // Glass of water (x = -0.64, z = -0.22, opacity 0.32, roughness 0.25)
  const wgX = -0.64;
  const wgZ = -0.22;
  const waterGlassGeo = mergeGeometries([
    { geo: new THREE.CylinderGeometry(0.033, 0.027, 0.092, 14, 1, true), matrix: makeMatrix(wgX, Y_WOOD + 0.046, wgZ) },
    { geo: new THREE.CylinderGeometry(0.027, 0.027, 0.008, 14), matrix: makeMatrix(wgX, Y_WOOD + 0.004, wgZ) },
    // Water column inside glass
    { geo: new THREE.CylinderGeometry(0.029, 0.025, 0.056, 12), matrix: makeMatrix(wgX, Y_WOOD + 0.036, wgZ) }
  ], false);
  const waterGlassMesh = new THREE.Mesh(waterGlassGeo, glassMat);
  waterGlassMesh.name = 'water_glass';
  s.add(waterGlassMesh);
  addContactShadow(wgX, Y_WOOD + 0.0008, wgZ, 0.085, 0.085);
  registerProp('water_glass');

  // Pencils: pencil_1 on both tiers; pencil_2, pencil_3, examiner_pen on desktop
  function addPencil(px, pz, ry, bodyCol, baseY) {
    const m = makeMatrix(px, baseY + 0.0045, pz, 0, ry, 0);
    const loc = (dx, dy, dz, rx, ry2, rz) => new THREE.Matrix4().multiplyMatrices(m, makeMatrix(dx, dy, dz, rx, ry2, rz));
    satinItems.push(
      { geo: new THREE.CylinderGeometry(0.0042, 0.0042, 0.145, 6), matrix: loc(0, 0, 0, Math.PI * 0.5, 0, 0), color: bodyCol },
      { geo: new THREE.ConeGeometry(0.0042, 0.020, 6), matrix: loc(0, 0, -0.082, -Math.PI * 0.5, 0, 0), color: 0xd9be93 }
    );
    metalItems.push({
      geo: new THREE.CylinderGeometry(0.0044, 0.0044, 0.012, 6),
      matrix: loc(0, 0, 0.078, Math.PI * 0.5, 0, 0),
      color: 0xc5ccd4
    });
  }
  addPencil(0.42, -0.18, 0.22, 0xd8a82e, Y_PAD);
  registerProp('pencil_1');

  if (desktop) {
    addPencil(0.46, -0.16, 0.10, 0x2f5484, Y_PAD);
    registerProp('pencil_2');
    addPencil(0.50, -0.15, -0.08, 0xc94f3d, Y_PAD);
    registerProp('pencil_3');

    // Examiner ballpoint pen beside clipboard
    addPencil(0.33, -0.25, 0.42, 0x222c3c, Y_PAD);
    registerProp('examiner_pen');

    // Rubber eraser with blue paper sleeve (x = 0.48, z = -0.04)
    const erM = makeMatrix(0.48, Y_PAD + 0.006, -0.04, 0, 0.35, 0);
    matteItems.push(
      { geo: new THREE.BoxGeometry(0.044, 0.012, 0.020), matrix: erM, color: 0xf4f2ec },
      { geo: new THREE.BoxGeometry(0.024, 0.013, 0.021), matrix: erM, color: 0x2c5689 }
    );
    addContactShadow(0.48, Y_PAD + 0.0008, -0.04, 0.06, 0.036, 0.35);
    registerProp('eraser');

    // Digital exam stopwatch / timer (x = -0.14, z = -0.29)
    const swM = makeMatrix(-0.14, Y_PAD + 0.008, -0.29, 0.12, -0.16, 0);
    satinItems.push(
      { geo: new THREE.BoxGeometry(0.072, 0.015, 0.062), matrix: swM, color: 0x2a2d33 },
      { geo: new THREE.BoxGeometry(0.052, 0.002, 0.026), matrix: new THREE.Matrix4().multiplyMatrices(swM, makeMatrix(0, 0.008, -0.006)), color: 0x8ea498 }
    );
    addContactShadow(-0.14, Y_PAD + 0.0008, -0.29, 0.095, 0.085, -0.16);
    registerProp('stopwatch');

    // Tissue box on far-right edge of table (x = 0.67, z = -0.24)
    const tbM = makeMatrix(0.67, Y_WOOD, -0.24, 0, -0.16, 0);
    const tbLoc = (px, py, pz, rx, ry, rz) => new THREE.Matrix4().multiplyMatrices(tbM, makeMatrix(px, py, pz, rx, ry, rz));
    matteItems.push(
      { geo: new THREE.BoxGeometry(0.21, 0.064, 0.11), matrix: tbLoc(0, 0.032, 0), color: 0xe9eef2 },
      { geo: new THREE.BoxGeometry(0.212, 0.018, 0.112), matrix: tbLoc(0, 0.014, 0), color: 0x3b618a },
      // Soft white tissue tuft emerging from top slot
      { geo: new THREE.BoxGeometry(0.072, 0.032, 0.014), matrix: tbLoc(0, 0.078, 0, 0.25, 0.1, 0.14), color: 0xffffff }
    );
    addContactShadow(0.67, Y_WOOD + 0.0008, -0.24, 0.25, 0.15, -0.16);
    registerProp('tissue_box');

    // Audio recorder & cable running off left edge of table (x = -0.68, z = 0.02)
    metalItems.push(
      { geo: new THREE.BoxGeometry(0.062, 0.016, 0.115), matrix: makeMatrix(-0.68, Y_WOOD + 0.008, 0.02, 0, 0.14, 0), color: 0x3a3f47 }
    );
    satinItems.push(
      { geo: new THREE.BoxGeometry(0.044, 0.003, 0.042), matrix: makeMatrix(-0.68, Y_WOOD + 0.017, 0.01, 0, 0.14, 0), color: 0x708b9e },
      // Segmented black cable running cleanly over table edge and hanging down
      { geo: new THREE.CylinderGeometry(0.0032, 0.0032, 0.11, 5), matrix: makeMatrix(-0.748, Y_WOOD + 0.004, 0.025, 0, 0, Math.PI * 0.5), color: 0x1d1f24 },
      { geo: new THREE.CylinderGeometry(0.0032, 0.0032, 0.06, 5), matrix: makeMatrix(-0.806, Y_WOOD - 0.018, 0.028, 0, 0, 0.35), color: 0x1d1f24 },
      { geo: new THREE.CylinderGeometry(0.0032, 0.0032, 0.42, 5), matrix: makeMatrix(-0.816, Y_WOOD - 0.245, 0.030, 0, 0, 0.04), color: 0x1d1f24 }
    );
    addContactShadow(-0.68, Y_WOOD + 0.0008, 0.02, 0.09, 0.14, 0.14);
    registerProp('recorder_cable');
  }

  // Finalize all batched room & prop meshes (each group = 1 draw call!)
  // Merge architectural trim into matteItems (and satinItems on phone) to stay well under draw-call budget
  for (let i = 0; i < trimItems.length; i++) {
    const it = trimItems[i];
    if (it.color === undefined) it.color = 0xedeae2;
    matteItems.push(it);
  }
  if (!desktop) {
    for (let i = 0; i < satinItems.length; i++) matteItems.push(satinItems[i]);
    satinItems.length = 0;
  }
  if (emissiveItems.length) {
    const emissiveMesh = new THREE.Mesh(mergeGeometries(emissiveItems, true), emissiveMat);
    emissiveMesh.name = 'room_emissive';
    s.add(emissiveMesh);
  }
  if (darkWoodItems.length) {
    const woodMesh = new THREE.Mesh(mergeGeometries(darkWoodItems, false), tableWoodMat);
    woodMesh.name = 'room_wood_furniture';
    woodMesh.castShadow = shadows;
    woodMesh.receiveShadow = shadows;
    s.add(woodMesh);
  }
  if (atlasItems.length) {
    const atlasMesh = new THREE.Mesh(mergeGeometries(atlasItems, false), atlasOpaqueMat);
    atlasMesh.name = 'room_atlas_props';
    s.add(atlasMesh);
  }
  if (matteItems.length) {
    const matteMesh = new THREE.Mesh(mergeGeometries(matteItems, true), mattePropsMat);
    matteMesh.name = 'room_matte_props';
    matteMesh.castShadow = shadows;
    matteMesh.receiveShadow = shadows;
    s.add(matteMesh);
  }
  if (satinItems.length) {
    const satinMesh = new THREE.Mesh(mergeGeometries(satinItems, true), satinPropsMat);
    satinMesh.name = 'room_satin_props';
    satinMesh.castShadow = shadows;
    satinMesh.receiveShadow = shadows;
    s.add(satinMesh);
  }
  if (metalItems.length) {
    const metalMesh = new THREE.Mesh(mergeGeometries(metalItems, true), metalPropsMat);
    metalMesh.name = 'room_metal_props';
    metalMesh.castShadow = shadows;
    metalMesh.receiveShadow = shadows;
    s.add(metalMesh);
  }
  if (contactItems.length) {
    const contactMat = new THREE.MeshBasicMaterial({
      map: roomAtlasTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72
    });
    const contactMesh = new THREE.Mesh(mergeGeometries(contactItems, false), contactMat);
    contactMesh.name = 'room_contact_shadows';
    s.add(contactMesh);
  }
}

function buildScene(mobile) {
  const shadows = !mobile;
  const s = new THREE.Scene();
  s.background = new THREE.Color(0xdcd7ce);

  // Lighting: cool overcast daylight from left window + warm wood floor bounce
  const hemi = new THREE.HemisphereLight(0xeef5ff, 0x9c7b58, mobile ? 0.66 : 0.46);
  s.add(hemi);
  hemiLight = hemi;

  // Dominant key light from the left window side; desktop drops to 0.75 once HDRI env applies
  const dir = new THREE.DirectionalLight(0xfff6eb, mobile ? 1.05 : 1.05);
  dir.position.set(-2.9, 2.55, 0.45);
  dir.target.position.set(0.15, 0.74, -0.25);
  if (shadows) {
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
    dir.shadow.camera.left = -2.8;
    dir.shadow.camera.right = 2.8;
    dir.shadow.camera.top = 2.6;
    dir.shadow.camera.bottom = -2.6;
    dir.shadow.camera.near = 0.5;
    dir.shadow.camera.far = 9.5;
    dir.shadow.bias = -0.0005;
    dir.shadow.normalBias = 0.02;
  }
  s.add(dir);
  s.add(dir.target);
  keyLight = dir;

  // Subtle warm ceiling fill (desktop only; phone uses hemisphere + 1 directional per spec)
  fillLight = null;
  if (!mobile) {
    const fill = new THREE.PointLight(0xfff3e2, 0.18, 0, 0);
    fill.position.set(0.4, 2.35, 0.45);
    s.add(fill);
    fillLight = fill;
  }

  buildExamRoom(s, mobile, shadows);

  // Per-tier avatar geometry options (each avatar builds merged material-batched meshes)
  const sharedGeos = { mobile: Boolean(mobile) };
  sceneSharedGeos = sharedGeos;

  // Two-vs-two exam seating:
  // - Examiner (0.18, 0.46, -0.86) and Assessor (-0.46, 0.46, -1.16) sit side-by-side (0.71 m apart)
  // - Partner (-0.60, 0.46, 0.62) sits beside candidate, slightly turned toward the table (rotY -0.42)
  const avatarConfigs = [
    {
      name: 'examiner',
      pos: [0.18, 0.46, -0.86],
      rotY: Math.PI,
      leanX: -0.05,
      skinColor: 0xd19f82,
      clothColor: 0x263246,
      clothPalette: { male: 0x263246, female: 0x473649 },
      shirtPalette: { male: 0xeeece6, female: 0xf2ede7 },
      tieColor: 0x522630,
      trouserColor: 0x1e222b,
      shoeColor: 0x1e1714,
      hairColor: 0x2c2724,
      hairStyle: 'executive',
      irisColor: 0x3b586e,
      phaseOffset: 0.0,
      clipboard: false,
      armPose: {
        shL: new THREE.Vector3(-0.17, 0.45, 0.0),
        elL: new THREE.Vector3(-0.22, 0.30, -0.22),
        hdL: new THREE.Vector3(-0.14, 0.313, -0.46),
        shR: new THREE.Vector3(0.17, 0.45, 0.0),
        elR: new THREE.Vector3(0.22, 0.30, -0.22),
        hdR: new THREE.Vector3(0.14, 0.313, -0.46)
      }
    },
    {
      name: 'partner',
      pos: [-0.60, 0.46, 0.62],
      rotY: -0.42,
      leanX: -0.05,
      skinColor: 0xd8a88a,
      clothColor: 0x353f3a,
      clothPalette: { male: 0x353f3a, female: 0x563c4b },
      shirtPalette: { male: 0xe6ecf2, female: 0xf2ede7 },
      trouserColor: 0x22262e,
      shoeColor: 0x241a15,
      hairColor: 0x261a12,
      hairStyle: 'layered',
      irisColor: 0x4e3522,
      phaseOffset: 2.1,
      clipboard: false,
      armPose: {
        shL: new THREE.Vector3(-0.17, 0.45, 0.0),
        elL: new THREE.Vector3(-0.20, 0.31, -0.22),
        hdL: new THREE.Vector3(-0.12, 0.31, -0.42),
        shR: new THREE.Vector3(0.17, 0.45, 0.0),
        elR: new THREE.Vector3(0.20, 0.31, -0.24),
        hdR: new THREE.Vector3(0.15, 0.31, -0.45)
      }
    },
    {
      name: 'assessor',
      pos: [-0.46, 0.46, -1.16],
      rotY: Math.PI * 0.94,
      leanX: 0,
      skinColor: 0xc9967a,
      clothColor: 0x3d424b,
      shirtColor: 0xebe8e1,
      trouserColor: 0x22252b,
      shoeColor: 0x1f1916,
      hairColor: 0x241d19,
      hairStyle: 'neat',
      irisColor: 0x3b4437,
      phaseOffset: 4.2,
      clipboard: true,
      armPose: {
        shL: new THREE.Vector3(-0.17, 0.45, 0.0),
        elL: new THREE.Vector3(-0.21, 0.25, -0.14),
        hdL: new THREE.Vector3(-0.10, 0.28, -0.34),
        shR: new THREE.Vector3(0.17, 0.45, 0.0),
        elR: new THREE.Vector3(0.20, 0.26, -0.15),
        hdR: new THREE.Vector3(0.10, 0.30, -0.32)
      }
    }
  ];
  sceneAvatarConfigs = {
    examiner: avatarConfigs[0],
    partner: avatarConfigs[1],
    assessor: avatarConfigs[2]
  };

  avatarMap = { examiner: null, partner: null, assessor: null, you: null };
  avatars = avatarConfigs.map(cfg => {
    const builtCfg = (cfg.name === 'examiner' || cfg.name === 'partner')
      ? Object.assign({}, cfg, { sex: castState[cfg.name].sex })
      : cfg;
    const grp = buildAvatar(builtCfg, sharedGeos, shadows, mobile);
    avatarMap[cfg.name] = grp;
    s.add(grp);
    return grp;
  });

  const youGrp = buildCandidateSelf(sharedGeos, shadows, mobile);
  avatarMap.you = youGrp;
  s.add(youGrp);
  allFigures = avatars.concat([youGrp]);

  tableProps = buildTableMaterials(s, shadows);

  return s;
}

function warnEnvFallbackOnce() {
  if (envState.warned) return;
  envState.warned = true;
  try {
    console.warn('spk3d env fallback');
  } catch (e) {}
}

function disposeEnvAssets() {
  envLoadSeq++;
  if (envState.timeoutId) {
    clearTimeout(envState.timeoutId);
    envState.timeoutId = 0;
  }
  for (let i = 0; i < envState.textures.length; i++) {
    try { envState.textures[i].dispose(); } catch (e) {}
  }
  envState.textures = [];
  if (envState.pmremRT) {
    try { envState.pmremRT.dispose(); } catch (e) {}
    envState.pmremRT = null;
  }
  if (scene) {
    scene.environment = null;
  }
  if (roomAtlasTex) {
    try { roomAtlasTex.dispose(); } catch (e) {}
    roomAtlasTex = null;
  }
  envState.ready = false;
  envState.failed = false;
  envState.warned = false;
  envState.startMs = 0;
  envState.loadMs = 0;
  roomMats = null;
}

// Progressive non-blocking load of vendored CC0 PBR maps & desktop HDRI (never blocks frame 0)
function startEnvLoad(mobile) {
  if (!mounted || !scene || !renderer || !roomMats) return;
  const seq = ++envLoadSeq;
  const suffix = mobile ? '512' : '1k';
  const aniso = getMaxAnisotropy();

  envState.ready = false;
  envState.failed = false;
  envState.warned = false;
  envState.startMs = performance.now();
  envState.loadMs = 0;

  const jobs = [
    { file: 'wooden_planks_diff_' + suffix + '.jpg', srgb: true, apply: t => { roomMats.floor.map = t; roomMats.floor.color.setHex(0xffffff); } },
    { file: 'wooden_planks_rough_' + suffix + '.jpg', srgb: false, apply: t => { roomMats.floor.roughnessMap = t; roomMats.floor.roughness = 0.88; } },
    { file: 'wooden_planks_nor_gl_' + suffix + '.jpg', srgb: false, apply: t => { roomMats.floor.normalMap = t; } },
    { file: 'beige_wall_001_diff_' + suffix + '.jpg', srgb: true, apply: t => { roomMats.wallUpper.map = t; roomMats.wallUpper.color.setHex(0xf6f3ed); } },
    { file: 'beige_wall_001_rough_' + suffix + '.jpg', srgb: false, apply: t => { roomMats.wallUpper.roughnessMap = t; roomMats.wallDado.roughnessMap = t; } },
    { file: 'beige_wall_001_nor_gl_' + suffix + '.jpg', srgb: false, apply: t => { roomMats.wallUpper.normalMap = t; roomMats.wallDado.normalMap = t; } },
    { file: 'dark_wood_diff_' + suffix + '.jpg', srgb: true, apply: t => { roomMats.tableWood.map = t; roomMats.tableWood.color.setHex(0xdccbc0); } },
    { file: 'dark_wood_rough_' + suffix + '.jpg', srgb: false, apply: t => { roomMats.tableWood.roughnessMap = t; roomMats.tableWood.roughness = 0.55; } },
    { file: 'dark_wood_nor_gl_' + suffix + '.jpg', srgb: false, apply: t => { roomMats.tableWood.normalMap = t; } },
    { file: 'fabric_pattern_05_col_01_' + suffix + '.jpg', srgb: true, apply: t => { roomMats.rugFabric.map = t; roomMats.chairFabric.map = t; } },
    { file: 'fabric_pattern_05_nor_gl_' + suffix + '.jpg', srgb: false, apply: t => { roomMats.rugFabric.normalMap = t; roomMats.chairFabric.normalMap = t; } }
  ];

  const totalTasks = jobs.length + (mobile ? 0 : 1);
  let completed = 0;
  const pendingApplies = [];
  let flushTimer = 0;

  function flushAppliedMaps() {
    flushTimer = 0;
    if (seq !== envLoadSeq || !mounted || !roomMats || envState.failed) return;
    while (pendingApplies.length) {
      const fn = pendingApplies.shift();
      fn();
    }
    roomMats.floor.needsUpdate = true;
    roomMats.wallUpper.needsUpdate = true;
    roomMats.wallDado.needsUpdate = true;
    roomMats.tableWood.needsUpdate = true;
    roomMats.rugFabric.needsUpdate = true;
    roomMats.chairFabric.needsUpdate = true;
    if (mounted && !lightboxOpen && !rafId) {
      syncLoop();
    }
  }

  function markTaskDone(applyFn) {
    if (seq !== envLoadSeq || !mounted || envState.failed) return;
    if (applyFn) pendingApplies.push(applyFn);
    completed++;
    if (completed >= totalTasks) {
      if (envState.timeoutId) {
        clearTimeout(envState.timeoutId);
        envState.timeoutId = 0;
      }
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = 0;
      }
      flushAppliedMaps();
      envState.ready = true;
      envState.loadMs = Math.round(performance.now() - envState.startMs);
    } else if (!flushTimer) {
      // Coalesce rapid local map arrivals into a single shader compile pass
      flushTimer = setTimeout(flushAppliedMaps, 35);
    }
  }

  function failEnv() {
    if (seq !== envLoadSeq) return;
    if (envState.timeoutId) {
      clearTimeout(envState.timeoutId);
      envState.timeoutId = 0;
    }
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = 0;
    }
    envState.failed = true;
    warnEnvFallbackOnce();
  }

  envState.timeoutId = setTimeout(() => {
    if (seq === envLoadSeq && !envState.ready) {
      failEnv();
    }
  }, ENV_TIMEOUT_MS);

  const loader = new THREE.TextureLoader();

  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    const url = ENV_BASE_PATH + job.file;
    loader.load(
      url,
      tex => {
        if (seq !== envLoadSeq || !mounted || !roomMats || envState.failed) {
          try { tex.dispose(); } catch (e) {}
          return;
        }
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = job.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.anisotropy = aniso;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
        envState.textures.push(tex);
        markTaskDone(() => job.apply(tex));
      },
      undefined,
      () => failEnv()
    );
  }

  if (!mobile && typeof fetch === 'function') {
    fetch(ENV_BASE_PATH + 'lythwood_room_1k.hdr', { credentials: 'same-origin' })
      .then(res => {
        if (!res.ok) throw new Error('HDR status ' + res.status);
        return res.arrayBuffer();
      })
      .then(buf => {
        if (seq !== envLoadSeq || !mounted || !renderer || !scene || envState.failed) return;
        const hdrTex = parseRadianceHDR(buf);
        const pmrem = new THREE.PMREMGenerator(renderer);
        pmrem.compileEquirectangularShader();
        const rt = pmrem.fromEquirectangular(hdrTex);
        try { hdrTex.dispose(); } catch (e) {}
        try { pmrem.dispose(); } catch (e) {}
        if (seq !== envLoadSeq || !mounted || !scene || envState.failed) {
          try { rt.dispose(); } catch (e) {}
          return;
        }
        envState.pmremRT = rt;
        markTaskDone(() => {
          scene.environment = rt.texture;
          if ('environmentIntensity' in scene) {
            scene.environmentIntensity = 0.45;
          }
          if (keyLight) {
            keyLight.intensity = 0.75;
          }
        });
      })
      .catch(() => failEnv());
  }
}

function isSpeakingOverlayClosed() {
  if (typeof document === 'undefined') return false;
  const ov = document.getElementById('speakingOverlay');
  if (ov && !ov.classList.contains('is-open')) return true;
  const examView = document.getElementById('speakingViewExam');
  if (examView && !examView.classList.contains('is-active')) return true;
  return false;
}

function isStageActive() {
  if (!mounted || !container || !renderer || !scene || !camera) return false;
  if (contextLost) return false;
  if (lightboxOpen) return false;
  if (typeof document !== 'undefined' && document.hidden) return false;
  if (container.hidden || !container.isConnected) return false;
  if (!containerVisible) return false;
  if (isSpeakingOverlayClosed()) return false;
  const rect = container.getBoundingClientRect();
  return rect.width > 1 && rect.height > 1;
}

function syncCanvasTouchAction(active) {
  if (!renderer || !renderer.domElement) return;
  renderer.domElement.style.touchAction = active ? 'none' : '';
}

function sampleSpeakingAmplitude(dt) {
  const analyser = state.speakingAnalyser;
  if (!state.speakingRole || !analyser || !speakingData) {
    silentSec = 0;
    return 0;
  }
  try {
    analyser.getByteFrequencyData(speakingData);
  } catch (e) {
    return 0;
  }
  const len = speakingData.length;
  if (!len) return 0;
  const sampleRate = analyser.context && analyser.context.sampleRate ? analyser.context.sampleRate : 48000;
  const binHz = (sampleRate * 0.5) / len;
  const minBin = Math.max(0, Math.floor(80 / binHz));
  const maxBin = Math.min(len - 1, Math.ceil(4000 / binHz));
  let sumSq = 0;
  let count = 0;
  for (let b = minBin; b <= maxBin; b++) {
    const v = speakingData[b];
    sumSq += v * v;
    count++;
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  if (rms < SILENCE_FLOOR) {
    silentSec += dt;
  } else {
    silentSec = 0;
  }
  if (silentSec > SILENCE_TIMEOUT_S) return 0;
  return clamp((rms / 255) * 3.2, 0, 1);
}

// Binding gaze matrix:
// - examiner speaking -> examiner looks at candidate (camera), partner looks at examiner
// - partner speaking  -> examiner looks at partner, partner looks at examiner
// - you speaking      -> examiner looks at candidate (camera), partner looks at candidate (camera)
// - nobody speaking   -> examiner follows activeRole (partner -> partner, else camera);
//                        partner looks at candidate when activeRole === 'you', else examiner
function resolveGazeTarget(name, focusRole, outVec) {
  if (name === 'examiner') {
    if (focusRole === 'partner' && avatarMap.partner && avatarMap.partner.userData) {
      avatarMap.partner.userData.head.getWorldPosition(outVec);
      outVec.y += 0.12;
      return true;
    }
    outVec.copy(camera.position);
    return true;
  }
  if (name === 'partner') {
    if (focusRole === 'you') {
      outVec.copy(camera.position);
      return true;
    }
    if (avatarMap.examiner && avatarMap.examiner.userData) {
      avatarMap.examiner.userData.head.getWorldPosition(outVec);
      outVec.y += 0.12;
      return true;
    }
    outVec.copy(camera.position);
    return true;
  }
  return false;
}

function getMaxAnisotropy() {
  if (!renderer || !renderer.capabilities || typeof renderer.capabilities.getMaxAnisotropy !== 'function') {
    return 1;
  }
  const maxAniso = renderer.capabilities.getMaxAnisotropy() || 1;
  // Cap anisotropy further on mobile tier (no canvas downscale allowed)
  return Math.min(lastMobile ? 2 : 4, maxAniso);
}

function getActiveMaterialUrls() {
  const active = new Set();
  if (Array.isArray(state.images) && state.images.length >= 2) {
    if (state.images[0]) active.add(state.images[0]);
    if (state.images[1]) active.add(state.images[1]);
  }
  if (state.card) active.add(state.card);
  return active;
}

function evictTextureCacheIfNeeded() {
  if (textureCache.size < MAX_CACHED_TEXTURES) return;
  const active = getActiveMaterialUrls();
  let oldestUrl = null;
  let oldestTs = Infinity;
  textureCache.forEach((entry, url) => {
    if (!active.has(url) && entry.lastUsed < oldestTs) {
      oldestTs = entry.lastUsed;
      oldestUrl = url;
    }
  });
  if (oldestUrl !== null) {
    const victim = textureCache.get(oldestUrl);
    textureCache.delete(oldestUrl);
    if (victim && victim.texture && typeof victim.texture.dispose === 'function') {
      try { victim.texture.dispose(); } catch (e) {}
    }
  }
}

function fitFaceAspect(faceMesh, boxW, boxH, imgW, imgH) {
  if (!faceMesh) return;
  if (!imgW || !imgH) {
    faceMesh.scale.set(1, 1, 1);
    return;
  }
  const imgAspect = imgW / imgH;
  const boxAspect = boxW / boxH;
  if (imgAspect > boxAspect) {
    faceMesh.scale.set(1, Math.max(0.35, boxAspect / imgAspect), 1);
  } else {
    faceMesh.scale.set(Math.max(0.35, imgAspect / boxAspect), 1, 1);
  }
}

function applyTextureToSlot(kind, slotIdx, url, entry) {
  if (!tableProps) return;
  if (kind === 'photo') {
    const slot = tableProps.photos[slotIdx];
    if (!slot) return;
    if (slot.face.userData.materialUrl !== url) return;
    if (entry && entry.status === 'ready' && entry.texture) {
      entry.texture.anisotropy = getMaxAnisotropy();
      slot.faceMat.map = entry.texture;
      slot.faceMat.color.setHex(0xffffff);
      slot.faceMat.needsUpdate = true;
      fitFaceAspect(slot.face, PHOTO_BASE_W, PHOTO_BASE_H, entry.width, entry.height);
    } else {
      slot.faceMat.map = null;
      slot.faceMat.color.setHex(PLACEHOLDER_GREY);
      slot.faceMat.needsUpdate = true;
      slot.face.scale.set(1, 1, 1);
    }
  } else if (kind === 'card') {
    if (tableProps.cardFace.userData.materialUrl !== url) return;
    if (entry && entry.status === 'ready' && entry.texture) {
      entry.texture.anisotropy = getMaxAnisotropy();
      tableProps.cardFaceMat.map = entry.texture;
      tableProps.cardFaceMat.color.setHex(0xffffff);
      tableProps.cardFaceMat.needsUpdate = true;
      fitFaceAspect(tableProps.cardFace, CARD_BASE_W, CARD_BASE_H, entry.width, entry.height);
    } else {
      tableProps.cardFaceMat.map = null;
      tableProps.cardFaceMat.color.setHex(PLACEHOLDER_GREY);
      tableProps.cardFaceMat.needsUpdate = true;
      tableProps.cardFace.scale.set(1, 1, 1);
    }
  }
}

function requestMaterialTexture(url, kind, slotIdx) {
  if (!mounted || !url || typeof url !== 'string') return;
  const now = performance.now();
  const existing = textureCache.get(url);
  if (existing) {
    existing.lastUsed = now;
    applyTextureToSlot(kind, slotIdx, url, existing);
    return;
  }

  // Show neutral grey placeholder while texture loads
  applyTextureToSlot(kind, slotIdx, url, null);
  if (!textureLoader) {
    textureLoader = new THREE.TextureLoader();
  }
  evictTextureCacheIfNeeded();

  const entry = {
    texture: null,
    status: 'loading',
    width: 0,
    height: 0,
    bytes: 0,
    lastUsed: now
  };
  textureCache.set(url, entry);

  const tex = textureLoader.load(
    url,
    loaded => {
      if (!mounted || textureCache.get(url) !== entry) {
        try { loaded.dispose(); } catch (e) {}
        return;
      }
      loaded.colorSpace = THREE.SRGBColorSpace;
      loaded.anisotropy = getMaxAnisotropy();
      loaded.generateMipmaps = true;
      loaded.minFilter = THREE.LinearMipmapLinearFilter;
      loaded.magFilter = THREE.LinearFilter;
      loaded.needsUpdate = true;
      const img = loaded.image;
      const w = img ? (img.naturalWidth || img.width || 0) : 0;
      const h = img ? (img.naturalHeight || img.height || 0) : 0;
      entry.texture = loaded;
      entry.status = 'ready';
      entry.width = w;
      entry.height = h;
      entry.bytes = w * h * 4;
      entry.lastUsed = performance.now();
      applyTextureToSlot('photo', 0, url, entry);
      applyTextureToSlot('photo', 1, url, entry);
      applyTextureToSlot('card', 0, url, entry);
      if (mounted && !lightboxOpen) {
        renderOnce(0);
        syncLoop();
      }
    },
    undefined,
    () => {
      if (textureCache.get(url) !== entry) return;
      entry.status = 'error';
      if (entry.texture) {
        try { entry.texture.dispose(); } catch (e) {}
        entry.texture = null;
      }
    }
  );
  entry.texture = tex;
}

function getPhotoAlt(index) {
  if (typeof document !== 'undefined') {
    const el = document.getElementById(index === 0 ? 'speakingPhoto1' : 'speakingPhoto2');
    if (el && el.alt) return el.alt;
  }
  return 'Photograph ' + (index + 1);
}

function getCardAlt() {
  if (typeof document !== 'undefined') {
    const el = document.getElementById('speakingCardImg');
    if (el && el.alt) return el.alt;
  }
  return 'Part 3 task card';
}

function openLightbox(url, alt) {
  if (!url || typeof document === 'undefined') return;
  const lb = document.getElementById('speaking3dLightbox');
  const img = document.getElementById('speaking3dLightboxImg');
  const closeBtn = document.getElementById('speaking3dLightboxClose');
  const titleEl = document.getElementById('speaking3dLightboxTitle');
  if (!lb || !img) return;
  img.src = url;
  img.alt = alt || '';
  if (titleEl) titleEl.textContent = alt || '';
  lb.hidden = false;
  lightboxOpen = true;
  stopLoop();
  syncCanvasTouchAction(false);
  if (closeBtn && typeof closeBtn.focus === 'function') {
    try { closeBtn.focus({ preventScroll: true }); } catch (e) { closeBtn.focus(); }
  }
}

function closeLightbox(restoreFocus) {
  if (typeof document === 'undefined') {
    lightboxOpen = false;
    return;
  }
  const lb = document.getElementById('speaking3dLightbox');
  const img = document.getElementById('speaking3dLightboxImg');
  const wasOpen = lightboxOpen || Boolean(lb && !lb.hidden);
  lightboxOpen = false;
  if (lb) lb.hidden = true;
  if (img) img.removeAttribute('src');
  if (wasOpen && restoreFocus !== false && renderer && renderer.domElement) {
    try {
      renderer.domElement.focus({ preventScroll: true });
    } catch (e) {
      try { renderer.domElement.focus(); } catch (_e) {}
    }
  }
  if (mounted) syncLoop();
}

function bindLightboxEvents() {
  if (lightboxBound || typeof document === 'undefined') return;
  const lb = document.getElementById('speaking3dLightbox');
  const closeBtn = document.getElementById('speaking3dLightboxClose');
  lbCloseListener = () => closeLightbox(true);
  lbBackdropListener = ev => {
    if (ev.target === lb) closeLightbox(true);
  };
  lbKeyListener = ev => {
    if (lightboxOpen && ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      closeLightbox(true);
    }
  };
  if (closeBtn) closeBtn.addEventListener('click', lbCloseListener);
  if (lb) lb.addEventListener('click', lbBackdropListener);
  document.addEventListener('keydown', lbKeyListener, true);
  lightboxBound = true;
}

function unbindLightboxEvents() {
  if (!lightboxBound || typeof document === 'undefined') return;
  const lb = document.getElementById('speaking3dLightbox');
  const closeBtn = document.getElementById('speaking3dLightboxClose');
  if (closeBtn && lbCloseListener) closeBtn.removeEventListener('click', lbCloseListener);
  if (lb && lbBackdropListener) lb.removeEventListener('click', lbBackdropListener);
  if (lbKeyListener) document.removeEventListener('keydown', lbKeyListener, true);
  lbCloseListener = null;
  lbBackdropListener = null;
  lbKeyListener = null;
  lightboxBound = false;
}

function syncThumbs() {
  if (!mounted || !container || typeof document === 'undefined') return;
  const mobile = isMobileViewport();
  const items = [];
  if (Array.isArray(state.images) && state.images.length >= 2) {
    if (state.images[0]) items.push({ url: state.images[0], alt: getPhotoAlt(0) });
    if (state.images[1]) items.push({ url: state.images[1], alt: getPhotoAlt(1) });
  } else if (state.card) {
    items.push({ url: state.card, alt: getCardAlt() });
  }
  const show = Boolean(mobile && items.length > 0);
  const changed = show !== thumbsVisible;
  thumbsVisible = show;

  const examView = document.getElementById('speakingViewExam');
  if (examView) examView.classList.toggle('has-thumbs', show);
  container.classList.toggle('has-thumbs', show);

  if (!thumbsEl) return;
  if (!show) {
    thumbsEl.hidden = true;
    thumbsEl.innerHTML = '';
  } else {
    thumbsEl.innerHTML = '';
    items.forEach(item => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'spk3d-thumb-btn';
      btn.setAttribute('aria-label', item.alt || 'Enlarge');
      const im = document.createElement('img');
      im.src = item.url;
      im.alt = item.alt || '';
      btn.appendChild(im);
      btn.addEventListener('click', ev => {
        ev.stopPropagation();
        openLightbox(item.url, item.alt);
      });
      thumbsEl.appendChild(btn);
    });
    thumbsEl.hidden = false;
  }
  if (changed) updateSize();
}

function applyMaterialLiftOffset() {
  if (!tableProps) return;
  const dist = matLiftProgress * REDUCED_LIFT_M;
  for (let i = 0; i < tableProps.photos.length; i++) {
    const p = tableProps.photos[i];
    p.group.position.copy(p.basePos).addScaledVector(LIFT_DIR, dist);
  }
  tableProps.cardGroup.position.copy(tableProps.cardBasePos).addScaledVector(LIFT_DIR, dist);
}

function updateMaterialLift(nowMs) {
  if (!matLiftActive) return true;
  const now = typeof nowMs === 'number' ? nowMs : performance.now();
  const u = clamp((now - matLiftStartMs) / REDUCED_LIFT_MS, 0, 1);
  const ease = easeInOutCubic(u);
  matLiftProgress = matLiftFrom + (matLiftTo - matLiftFrom) * ease;
  applyMaterialLiftOffset();
  if (u >= 1) {
    matLiftProgress = matLiftTo;
    matLiftActive = false;
    applyMaterialLiftOffset();
    return true;
  }
  return false;
}

function advanceDolly(nowMs) {
  if (dollyPhase === 'idle') return true;
  const now = typeof nowMs === 'number' ? nowMs : performance.now();
  const elapsed = Math.max(0, now - dollyStartMs);
  if (dollyPhase === 'waiting') {
    if (elapsed < dollyWaitMs) return false;
    dollyPhase = 'moving';
    dollyStartMs = dollyStartMs + dollyWaitMs;
  }
  const moveElapsed = Math.max(0, now - dollyStartMs);
  const u = dollyDurMs > 0 ? clamp(moveElapsed / dollyDurMs, 0, 1) : 1;
  const ease = easeInOutCubic(u);
  camPos.lerpVectors(dollyFromPos, dollyToPos, ease);
  camTarget.lerpVectors(dollyFromTarget, dollyToTarget, ease);
  camFov = dollyFromFov + (dollyToFov - dollyFromFov) * ease;
  dollyWeight = dollyFromWeight + (dollyToWeight - dollyFromWeight) * ease;
  if (dollyGoal === 'base' && !lookDragging) {
    lookYaw = clamp(dollyReturnLookYaw * (1 - ease), LOOK_YAW_MIN, LOOK_YAW_MAX);
    lookPitch = clamp(dollyReturnLookPitch * (1 - ease), LOOK_PITCH_MIN, LOOK_PITCH_MAX);
  }
  if (u >= 1) {
    camPos.copy(dollyToPos);
    camTarget.copy(dollyToTarget);
    camFov = dollyToFov;
    dollyWeight = dollyToWeight;
    dollyPhase = 'idle';
    if (dollyGoal === 'base' && !lookDragging) {
      lookYaw = 0;
      lookPitch = 0;
      lookVelYaw = 0;
      lookVelPitch = 0;
      lookReturning = false;
      lookIdleStartMs = 0;
    }
    return true;
  }
  return false;
}

function requestDolly(goal) {
  const now = performance.now();
  advanceDolly(now);
  updateMaterialLift(now);

  const baseFov = getBaseFov();

  if (isReducedMotion()) {
    // Reduced motion skips the camera dolly and lifts the material 0.10 m toward the camera
    dollyGoal = 'base';
    dollyPhase = 'idle';
    camPos.copy(CAM_POSES.base.pos);
    camTarget.copy(CAM_POSES.base.target);
    camFov = baseFov;
    dollyWeight = 0;
    const targetLift = goal === 'base' ? 0 : 1;
    if (Math.abs(matLiftProgress - targetLift) > 0.001 || (matLiftActive && matLiftTo !== targetLift)) {
      matLiftFrom = matLiftProgress;
      matLiftTo = targetLift;
      matLiftStartMs = now;
      matLiftActive = true;
    }
    if (mounted) {
      renderOnce(0);
      syncLoop();
    }
    return;
  }

  // Normal motion: keep material seated on the desk pad and run camera dolly
  if (matLiftProgress !== 0 || matLiftActive) {
    matLiftProgress = 0;
    matLiftFrom = 0;
    matLiftTo = 0;
    matLiftActive = false;
    applyMaterialLiftOffset();
  }

  const targetPose = CAM_POSES[goal] || CAM_POSES.base;
  const targetFov = goal === 'base' ? baseFov : targetPose.fov;
  if (goal === dollyGoal) {
    if (dollyPhase !== 'idle') return;
    if (
      camPos.distanceToSquared(targetPose.pos) < 1e-6 &&
      camTarget.distanceToSquared(targetPose.target) < 1e-6 &&
      Math.abs(camFov - targetFov) < 0.01
    ) {
      return;
    }
  }

  // Retarget seamlessly from the current interpolated pose (no queue, no snap)
  dollyFromPos.copy(camPos);
  dollyFromTarget.copy(camTarget);
  dollyFromFov = camFov;
  dollyFromWeight = dollyWeight;
  dollyToPos.copy(targetPose.pos);
  dollyToTarget.copy(targetPose.target);
  dollyToFov = targetFov;
  dollyToWeight = goal === 'base' ? 0 : 1;
  dollyGoal = goal;
  dollyStartMs = now;

  if (goal === 'base') {
    dollyWaitMs = 0;
    dollyDurMs = DOLLY_RETURN_MS;
    dollyPhase = 'moving';
    dollyReturnLookYaw = lookYaw;
    dollyReturnLookPitch = lookPitch;
  } else {
    dollyWaitMs = DOLLY_WAIT_MS;
    dollyDurMs = DOLLY_EASE_MS;
    dollyPhase = 'waiting';
  }

  if (mounted && !rafId) syncLoop();
}

function resetCameraAndDolly() {
  const baseFov = getBaseFov();
  camPos.copy(CAM_POSES.base.pos);
  camTarget.copy(CAM_POSES.base.target);
  camFov = baseFov;
  dollyGoal = 'base';
  dollyPhase = 'idle';
  dollyStartMs = 0;
  dollyWaitMs = 0;
  dollyDurMs = 0;
  dollyFromPos.copy(CAM_POSES.base.pos);
  dollyFromTarget.copy(CAM_POSES.base.target);
  dollyFromFov = baseFov;
  dollyFromWeight = 0;
  dollyToPos.copy(CAM_POSES.base.pos);
  dollyToTarget.copy(CAM_POSES.base.target);
  dollyToFov = baseFov;
  dollyToWeight = 0;
  dollyWeight = 0;
  dollyReturnLookYaw = 0;
  dollyReturnLookPitch = 0;
  matLiftProgress = 0;
  matLiftFrom = 0;
  matLiftTo = 0;
  matLiftStartMs = 0;
  matLiftActive = false;
}

function updateLook(dt, nowMs) {
  if (!camera) return true;
  if (debugCamOverride) {
    camera.position.set(debugCamOverride.pos[0], debugCamOverride.pos[1], debugCamOverride.pos[2]);
    if (Math.abs(camera.fov - debugCamOverride.fov) > 0.001) {
      camera.fov = debugCamOverride.fov;
      camera.updateProjectionMatrix();
    }
    camera.lookAt(debugCamOverride.target[0], debugCamOverride.target[1], debugCamOverride.target[2]);
    return true;
  }
  const now = typeof nowMs === 'number' ? nowMs : performance.now();
  const dollySettled = advanceDolly(now);
  const hasMaterial = Boolean(state.images || state.card);
  const displaced = Math.abs(lookYaw) > 0.0005 || Math.abs(lookPitch) > 0.0005;

  if (!lookDragging && dollyPhase === 'idle') {
    const moving = Math.abs(lookVelYaw) >= LOOK_INERTIA_STOP || Math.abs(lookVelPitch) >= LOOK_INERTIA_STOP;
    if (moving && dt > 0) {
      const frames = dt * 60;
      const decay = Math.pow(LOOK_INERTIA_DECAY, frames);
      lookYaw = clamp(lookYaw + lookVelYaw * frames, LOOK_YAW_MIN, LOOK_YAW_MAX);
      lookPitch = clamp(lookPitch + lookVelPitch * frames, LOOK_PITCH_MIN, LOOK_PITCH_MAX);
      lookVelYaw *= decay;
      lookVelPitch *= decay;
      if (Math.abs(lookVelYaw) < LOOK_INERTIA_STOP) lookVelYaw = 0;
      if (Math.abs(lookVelPitch) < LOOK_INERTIA_STOP) lookVelPitch = 0;
    } else if (!moving && lookReturning) {
      if (hasMaterial) {
        lookReturning = false;
      } else {
        const elapsed = Math.max(0, (now - lookReturnStartMs) * 0.001);
        const u = clamp(elapsed / LOOK_RETURN_DUR_S, 0, 1);
        const ease = 1 - Math.pow(1 - u, 3);
        lookYaw = clamp(lookReturnStartYaw * (1 - ease), LOOK_YAW_MIN, LOOK_YAW_MAX);
        lookPitch = clamp(lookReturnStartPitch * (1 - ease), LOOK_PITCH_MIN, LOOK_PITCH_MAX);
        if (u >= 1) {
          lookYaw = 0;
          lookPitch = 0;
          lookReturning = false;
          lookIdleStartMs = 0;
        }
      }
    } else if (!moving && displaced && !hasMaterial) {
      if (!lookIdleStartMs) lookIdleStartMs = now;
      if ((now - lookIdleStartMs) * 0.001 >= LOOK_IDLE_RETURN_S) {
        lookReturning = true;
        lookReturnStartYaw = clamp(lookYaw, LOOK_YAW_MIN, LOOK_YAW_MAX);
        lookReturnStartPitch = clamp(lookPitch, LOOK_PITCH_MIN, LOOK_PITCH_MAX);
        lookReturnStartMs = now;
      }
    } else if (!displaced) {
      lookIdleStartMs = 0;
    }
  }

  camera.position.copy(camPos);
  if (Math.abs(camera.fov - camFov) > 0.001) {
    camera.fov = camFov;
    camera.updateProjectionMatrix();
  }

  // Dolly target wins during dolly while base yaw offset & look-around blend out cleanly.
  // Negative lookYaw turns the camera left toward the partner; positive turns right.
  _vCamDir.subVectors(camTarget, camPos).normalize();
  const lookBlend = 1 - dollyWeight;
  const baseYaw = Math.atan2(-_vCamDir.x, -_vCamDir.z) + CAM_BASE_YAW_OFFSET * lookBlend;
  const basePitch = Math.asin(clamp(_vCamDir.y, -1, 1));
  camera.rotation.order = 'YXZ';
  camera.rotation.set(basePitch + lookPitch * lookBlend, baseYaw - lookYaw * lookBlend, 0);

  const stillDisplaced = Math.abs(lookYaw) > 0.0005 || Math.abs(lookPitch) > 0.0005;
  const stillMoving = Math.abs(lookVelYaw) >= LOOK_INERTIA_STOP || Math.abs(lookVelPitch) >= LOOK_INERTIA_STOP;
  return dollySettled && !lookDragging && !lookReturning && !stillMoving && (hasMaterial || !stillDisplaced);
}

function applyMouthPose(ud) {
  if (!ud) return;
  const open = ud.name === 'assessor' ? 0 : clamp(ud.mouthOpen || 0, 0, 1);
  if (ud.mouth) {
    ud.mouth.scale.y = MOUTH_BASE_SCALE + open * MOUTH_SCALE_GAIN;
    ud.mouth.position.y = ud.mouthBaseY - open * MOUTH_DROP_Y;
  }
  if (ud.jaw) {
    ud.jaw.rotation.x = -open * MOUTH_JAW_OPEN_RAD;
  }
  const widenX = 1 + open * MOUTH_LIP_WIDEN_X;
  if (ud.upperLipMesh) {
    const upBaseY = ud.upperLipMesh.userData ? (ud.upperLipMesh.userData.baseY || 0) : 0;
    const upBaseZ = ud.upperLipMesh.userData ? (ud.upperLipMesh.userData.baseZ || 0) : 0;
    ud.upperLipMesh.position.y = upBaseY + open * MOUTH_UPPER_LIP_LIFT_Y;
    ud.upperLipMesh.position.z = upBaseZ - open * MOUTH_UPPER_LIP_PUSH_Z;
    ud.upperLipMesh.scale.x = widenX;
  }
  if (ud.lowerLipMesh) {
    const loBaseY = ud.lowerLipMesh.userData ? (ud.lowerLipMesh.userData.baseY || 0) : 0;
    const loBaseZ = ud.lowerLipMesh.userData ? (ud.lowerLipMesh.userData.baseZ || 0) : 0;
    ud.lowerLipMesh.position.y = loBaseY - open * MOUTH_LOWER_LIP_DROP_Y;
    ud.lowerLipMesh.position.z = loBaseZ - open * MOUTH_LOWER_LIP_PUSH_Z;
    ud.lowerLipMesh.scale.x = widenX;
  }
}

function updateAvatars(dt, elapsedSec) {
  const calm = isReducedMotion();
  const focusRole = state.speakingRole || state.activeRole;
  const ampTarget = sampleSpeakingAmplitude(dt);
  let settled = true;

  for (let i = 0; i < avatars.length; i++) {
    const ud = avatars[i].userData;
    if (!ud || !ud.torso || !ud.head) continue;

    // 1. Subtle breathing (disabled in reduced motion)
    if (calm) {
      ud.torso.scale.y = 1;
    } else {
      ud.torso.scale.y = 1 + BREATH_AMP * Math.sin(2 * Math.PI * BREATH_HZ * elapsedSec + ud.phaseOffset);
    }

    // 2. Head gaze + spring easing
    let targetYaw = 0;
    let targetPitch = 0;
    let targetRoll = 0;
    let targetEyeYaw = 0;
    let targetEyePitch = 0;

    if (ud.name === 'assessor') {
      // Assessor is independent of setActiveRole: head-down writing with a brief glance every ~9 s
      if (calm) {
        targetYaw = ASSESSOR_YAW_BASE;
        targetPitch = ASSESSOR_PITCH_DOWN;
      } else {
        const cycle = elapsedSec % ASSESSOR_CYCLE_S;
        const glance = cycle >= (ASSESSOR_CYCLE_S - ASSESSOR_GLANCE_S);
        const basePitch = glance ? ASSESSOR_PITCH_GLANCE : ASSESSOR_PITCH_DOWN;
        const writeOsc = 0.006 * Math.sin(2 * Math.PI * 0.9 * elapsedSec);
        targetPitch = basePitch + writeOsc;
        targetYaw = ASSESSOR_YAW_BASE + 0.004 * Math.sin(2 * Math.PI * 0.9 * elapsedSec + 1.1);
      }
      targetRoll = 0;
    } else if (camera && resolveGazeTarget(ud.name, focusRole, _vTargetWorld)) {
      ud.head.getWorldPosition(_vHeadWorld);
      _vHeadWorld.y += 0.12;
      _vLocal.subVectors(_vTargetWorld, _vHeadWorld);
      ud.torso.getWorldQuaternion(_qInvTorso).invert();
      _vLocal.applyQuaternion(_qInvTorso);

      const rawYaw = Math.atan2(-_vLocal.x, -_vLocal.z);
      const horiz = Math.hypot(_vLocal.x, _vLocal.z) || 1e-4;
      const rawPitch = Math.atan2(_vLocal.y, horiz);
      const yawLim = ud.name === 'partner' ? MAX_YAW_PARTNER : MAX_YAW;

      if (calm) {
        targetYaw = clamp(rawYaw, -MAX_YAW_REDUCED, MAX_YAW_REDUCED);
        targetPitch = 0;
        targetRoll = 0;
      } else {
        targetYaw = clamp(rawYaw, -yawLim, yawLim);
        targetPitch = clamp(rawPitch, -MAX_PITCH, MAX_PITCH);
        targetRoll = 0;
        if (focusRole === ud.name) {
          targetYaw = clamp(
            targetYaw + 0.04 * Math.sin(2 * Math.PI * 0.35 * elapsedSec + ud.phaseOffset),
            -yawLim,
            yawLim
          );
          targetPitch = clamp(
            targetPitch + 0.02 * Math.sin(2 * Math.PI * 0.22 * elapsedSec + ud.phaseOffset),
            -MAX_PITCH,
            MAX_PITCH
          );
          targetRoll = clamp(
            0.015 * Math.sin(2 * Math.PI * 0.19 * elapsedSec + ud.phaseOffset),
            -MAX_ROLL,
            MAX_ROLL
          );
        }
      }

      // Subtle eye lead/counter-rotation toward the gaze target
      targetEyeYaw = clamp(rawYaw - ud.yaw, -MAX_EYE_YAW, MAX_EYE_YAW);
      targetEyePitch = calm ? 0 : clamp(rawPitch - ud.pitch, -MAX_EYE_PITCH, MAX_EYE_PITCH);
    }

    if (dt > 0) {
      ud.yawVel += ((targetYaw - ud.yaw) * SPRING_K - ud.yawVel * SPRING_D) * dt;
      ud.yaw += ud.yawVel * dt;
      ud.pitchVel += ((targetPitch - ud.pitch) * SPRING_K - ud.pitchVel * SPRING_D) * dt;
      ud.pitch += ud.pitchVel * dt;
      ud.rollVel += ((targetRoll - ud.roll) * SPRING_K - ud.rollVel * SPRING_D) * dt;
      ud.roll += ud.rollVel * dt;

      const eyeLerp = 1 - Math.exp(-dt * 14);
      ud.eyeYaw += (targetEyeYaw - ud.eyeYaw) * eyeLerp;
      ud.eyePitch += (targetEyePitch - ud.eyePitch) * eyeLerp;
    }

    ud.head.rotation.set(ud.pitch, ud.yaw, ud.roll);
    if (ud.eyes) {
      ud.eyes.rotation.set(ud.eyePitch, ud.eyeYaw, 0);
    }

    if (
      Math.abs(targetYaw - ud.yaw) > 0.003 ||
      Math.abs(ud.yawVel) > 0.005 ||
      Math.abs(targetPitch - ud.pitch) > 0.003 ||
      Math.abs(ud.pitchVel) > 0.005
    ) {
      settled = false;
    }

    // 3. Amplitude mouth-sync (assessor stays silent)
    if (ud.mouth) {
      const targetOpen = ud.name === state.speakingRole && ud.name !== 'assessor' ? ampTarget : 0;
      if (ud.name === 'assessor') {
        ud.mouthOpen = 0;
      } else if (dt > 0) {
        const tau = targetOpen > ud.mouthOpen ? MOUTH_ATTACK_S : MOUTH_RELEASE_S;
        const alpha = 1 - Math.exp(-dt / tau);
        ud.mouthOpen += (targetOpen - ud.mouthOpen) * alpha;
        if (ud.mouthOpen < 0.001 && targetOpen === 0) ud.mouthOpen = 0;
      }
      applyMouthPose(ud);
      if (ud.mouthOpen > 0.001 || targetOpen > 0) {
        settled = false;
      }
    }

    // 4. Blink animation (desktop only, disabled on phone and in reduced motion)
    if (ud.blinkEnabled && ud.eyelidPivot) {
      if (calm) {
        ud.blink = 0;
        ud.blinkPhase = 'open';
        ud.blinkElapsed = 0;
        ud.eyelidPivot.rotation.x = EYELID_OPEN_X;
      } else {
        if (dt > 0 && ud.blinkLastSeq !== renderFrameSeq) {
          ud.blinkLastSeq = renderFrameSeq;
          const fDt = ud.blinkFrameDt || dt;
          if (ud.blinkPhase === 'open') {
            ud.blinkTimer -= fDt;
            if (ud.blinkTimer <= 0) {
              ud.blinkPhase = 'closing';
              ud.blinkElapsed = fDt >= 0.09 ? 0.095 : Math.min(BLINK_HALF_S, -ud.blinkTimer);
            }
          } else if (fDt >= 0.14) {
            ud.blinkPhase = 'open';
            ud.blinkElapsed = 0;
            ud.blinkTimer = BLINK_MIN_S + Math.random() * (BLINK_MAX_S - BLINK_MIN_S);
          } else {
            ud.blinkElapsed += Math.min(fDt, 0.08);
            if (ud.blinkPhase === 'closing' && ud.blinkElapsed >= BLINK_HALF_S) {
              const over = ud.blinkElapsed - BLINK_HALF_S;
              ud.blinkPhase = 'opening';
              ud.blinkElapsed = Math.min(BLINK_HALF_S * 0.5, over);
            } else if (ud.blinkPhase === 'opening' && ud.blinkElapsed >= BLINK_HALF_S) {
              ud.blinkPhase = 'open';
              ud.blinkElapsed = 0;
              ud.blinkTimer = BLINK_MIN_S + Math.random() * (BLINK_MAX_S - BLINK_MIN_S);
            }
          }
        }
        if (ud.blinkPhase === 'open') {
          ud.blink = 0;
        } else if (ud.blinkPhase === 'closing') {
          const u = clamp(ud.blinkElapsed / BLINK_HALF_S, 0, 1);
          ud.blink = 1 - Math.pow(1 - u, 3);
        } else {
          const u = clamp(ud.blinkElapsed / BLINK_HALF_S, 0, 1);
          ud.blink = 1 - Math.pow(u, 3);
        }
        ud.eyelidPivot.rotation.x = EYELID_OPEN_X + (EYELID_CLOSED_X - EYELID_OPEN_X) * ud.blink;
      }
    }

    // 5. Sync merged skin mesh head/mouth vertices to current head rotation & mouth opening
    updateAvatarSkinPose(ud, false);
  }

  return settled;
}

function renderOnce(dtOverride) {
  if (!mounted || !renderer || !scene || !camera || contextLost) return true;
  renderFrameSeq++;
  const now = performance.now();
  const rawDt = typeof dtOverride === 'number'
    ? dtOverride
    : Math.min(Math.max(0, (now - lastFrameMs) * 0.001), 1.5);
  const totalDt = Math.min(rawDt, 0.5);
  lastFrameMs = now;
  const elapsed = (now - clockStart) * 0.001;
  for (let i = 0; i < avatars.length; i++) {
    if (avatars[i] && avatars[i].userData) {
      avatars[i].userData.blinkFrameDt = rawDt;
    }
  }
  let settled = true;
  let lookSettled = true;
  const liftSettled = updateMaterialLift(now);
  if (totalDt <= 0) {
    settled = updateAvatars(0, elapsed);
    lookSettled = updateLook(0, now);
  } else {
    let rem = totalDt;
    while (rem > 0) {
      const step = Math.min(rem, MAX_DT);
      rem -= step;
      settled = updateAvatars(step, elapsed - rem);
      lookSettled = updateLook(step, now);
    }
  }
  const r0 = performance.now();
  if (castShadowDirty && renderer.shadowMap.enabled) {
    renderer.shadowMap.needsUpdate = true;
    castShadowDirty = false;
  }
  renderer.render(scene, camera);
  const rMs = performance.now() - r0;
  renderTimes[renderTimeIdx] = rMs;
  renderTimeIdx = (renderTimeIdx + 1) % renderTimes.length;
  if (renderTimeCount < renderTimes.length) renderTimeCount++;
  return settled && lookSettled && liftSettled;
}

function stopLoop() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

function shouldKeepAnimating(settled) {
  if (!isReducedMotion()) return true;
  if (state.speakingRole && state.speakingAnalyser) return true;
  return !settled;
}

function tick() {
  rafId = 0;
  const active = isStageActive();
  syncCanvasTouchAction(active);
  if (!active) return;
  const settled = renderOnce();
  if (shouldKeepAnimating(settled)) {
    rafId = requestAnimationFrame(tick);
  }
}

function syncLoop() {
  const active = isStageActive();
  syncCanvasTouchAction(active);
  if (!active) {
    stopLoop();
    return;
  }
  lastFrameMs = performance.now();
  const settled = renderOnce(0);
  if (!shouldKeepAnimating(settled)) {
    stopLoop();
  } else if (!rafId) {
    rafId = requestAnimationFrame(tick);
  }
}

function updateSize() {
  if (!mounted || !container || !renderer || !camera) return;
  const rect = container.getBoundingClientRect();
  const w = Math.floor(rect.width);
  const fullH = Math.floor(rect.height);
  const h = Math.max(0, fullH - (thumbsVisible ? 64 : 0));
  if (w < 2 || h < 2) {
    syncCanvasTouchAction(false);
    stopLoop();
    return;
  }
  const mobile = isMobileViewport();
  const portrait = (w / Math.max(1, h)) < PORTRAIT_ASPECT;
  if (portrait !== lastPortrait) {
    lastPortrait = portrait;
    CAM_BASE_YAW_OFFSET = portrait ? CAM_YAW_OFFSET_PORTRAIT : CAM_YAW_OFFSET_LANDSCAPE;
    if (dollyGoal === 'base' && dollyPhase === 'idle') {
      camFov = getBaseFov();
    }
  }
  if (mobile !== lastMobile) {
    lastMobile = mobile;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2));
    renderer.toneMappingExposure = mobile ? 1.05 : 1.10;
    if (keyLight) {
      keyLight.castShadow = !mobile;
      renderer.shadowMap.enabled = !mobile;
    }
    if (dollyGoal === 'base' && dollyPhase === 'idle') {
      camFov = getBaseFov();
    }
    const maxAniso = getMaxAnisotropy();
    textureCache.forEach(entry => {
      if (entry.texture) {
        entry.texture.anisotropy = maxAniso;
        entry.texture.needsUpdate = true;
      }
    });
    for (let i = 0; i < envState.textures.length; i++) {
      envState.textures[i].anisotropy = maxAniso;
      envState.textures[i].needsUpdate = true;
    }
    syncThumbs();
  }
  const canvas = renderer.domElement;
  if (canvas) {
    canvas.style.bottom = thumbsVisible ? '64px' : '0';
    canvas.style.height = thumbsVisible ? 'calc(100% - 64px)' : '100%';
  }
  camera.fov = camFov;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  syncLoop();
}

function onPointerDown(ev) {
  if (!mounted || !renderer || !renderer.domElement) return;
  if (ev.button && ev.button !== 0) return;
  // Single-pointer look only; ignore second finger (no zoom, no pinch)
  if (lookPointerId !== null) {
    lookDragging = false;
    lookPointerId = null;
    lookVelYaw = 0;
    lookVelPitch = 0;
    return;
  }
  lookPointerId = ev.pointerId;
  lookDragging = true;
  lookReturning = false;
  lookVelYaw = 0;
  lookVelPitch = 0;
  lookIdleStartMs = 0;
  lookStartX = ev.clientX;
  lookStartY = ev.clientY;
  lookLastX = ev.clientX;
  lookLastY = ev.clientY;
  lookLastMoveMs = performance.now();
  lookDragDist = 0;
  renderer.domElement.dataset.wasDrag = '0';
  try {
    renderer.domElement.setPointerCapture(ev.pointerId);
  } catch (e) {}
  if (!rafId) syncLoop();
}

function onPointerMove(ev) {
  if (!lookDragging || ev.pointerId !== lookPointerId) return;
  const dx = ev.clientX - lookLastX;
  const dy = ev.clientY - lookLastY;
  lookLastX = ev.clientX;
  lookLastY = ev.clientY;
  lookLastMoveMs = performance.now();

  const dist = Math.hypot(ev.clientX - lookStartX, ev.clientY - lookStartY);
  if (dist > lookDragDist) lookDragDist = dist;
  if (lookDragDist > LOOK_DRAG_TAP_PX && renderer && renderer.domElement) {
    renderer.domElement.dataset.wasDrag = '1';
  }

  const dyaw = dx * LOOK_SENS;
  const dpitch = dy * LOOK_SENS;
  lookYaw = clamp(lookYaw + dyaw, LOOK_YAW_MIN, LOOK_YAW_MAX);
  lookPitch = clamp(lookPitch + dpitch, LOOK_PITCH_MIN, LOOK_PITCH_MAX);
  lookVelYaw = lookVelYaw * 0.5 + clamp(dyaw, -0.005, 0.005) * 0.5;
  lookVelPitch = lookVelPitch * 0.5 + clamp(dpitch, -0.005, 0.005) * 0.5;

  updateLook(0);
}

function tryRaycastMaterialTap(ev) {
  if (!mounted || !renderer || !renderer.domElement || !camera || !tableProps || lightboxOpen) return false;
  const rect = renderer.domElement.getBoundingClientRect();
  if (rect.width <= 1 || rect.height <= 1) return false;
  _pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
  _pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  camera.updateMatrixWorld(true);
  _raycaster.setFromCamera(_pointerNdc, camera);
  const targets = [];
  if (tableProps.photoGroup && tableProps.photoGroup.visible) {
    for (let i = 0; i < tableProps.photos.length; i++) {
      targets.push(tableProps.photos[i].face, tableProps.photos[i].backing);
    }
  }
  if (tableProps.cardGroup && tableProps.cardGroup.visible) {
    targets.push(tableProps.cardFace, tableProps.cardBacking);
  }
  if (!targets.length) return false;
  const hits = _raycaster.intersectObjects(targets, false);
  if (hits.length > 0) {
    const ud = hits[0].object && hits[0].object.userData;
    if (ud && ud.materialUrl) {
      openLightbox(ud.materialUrl, ud.materialAlt || '');
      return true;
    }
  }
  return false;
}

function finishPointerDrag(ev) {
  if (ev.pointerId !== lookPointerId) return;
  if (renderer && renderer.domElement) {
    try {
      renderer.domElement.releasePointerCapture(ev.pointerId);
    } catch (e) {}
  }
  if (performance.now() - lookLastMoveMs > 60) {
    lookVelYaw = 0;
    lookVelPitch = 0;
  }
  const wasTap = ev.type === 'pointerup' && lookDragDist < LOOK_DRAG_TAP_PX;
  if (lookDragDist > LOOK_DRAG_TAP_PX) {
    suppressClickUntil = performance.now() + 300;
  }
  lookDragging = false;
  lookPointerId = null;
  lookIdleStartMs = performance.now();
  if (wasTap && tryRaycastMaterialTap(ev)) {
    return;
  }
  if (!rafId) syncLoop();
}

function onCanvasClickCapture(ev) {
  if (performance.now() < suppressClickUntil) {
    ev.preventDefault();
    ev.stopPropagation();
  }
}

function resetLookState() {
  lookYaw = 0;
  lookPitch = 0;
  lookVelYaw = 0;
  lookVelPitch = 0;
  lookDragging = false;
  lookReturning = false;
  lookPointerId = null;
  lookStartX = 0;
  lookStartY = 0;
  lookLastX = 0;
  lookLastY = 0;
  lookLastMoveMs = 0;
  lookDragDist = 0;
  lookIdleStartMs = 0;
  lookReturnStartYaw = 0;
  lookReturnStartPitch = 0;
  lookReturnStartMs = 0;
  suppressClickUntil = 0;
}

function onVisibilityChange() {
  syncLoop();
}

function onWindowResize() {
  updateSize();
}

function onContextLost(ev) {
  ev.preventDefault();
  contextLost = true;
  syncCanvasTouchAction(false);
  stopLoop();
}

function onContextRestored() {
  contextLost = false;
  syncLoop();
}

function disposeScene(root) {
  if (!root) return;
  const geos = new Set();
  const mats = new Set();
  root.traverse(obj => {
    if (obj.geometry) geos.add(obj.geometry);
    if (obj.skeleton && typeof obj.skeleton.dispose === 'function') {
      try { obj.skeleton.dispose(); } catch (e) {}
    }
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        obj.material.forEach(m => mats.add(m));
      } else {
        mats.add(obj.material);
      }
    }
  });
  geos.forEach(g => {
    try { g.dispose(); } catch (e) {}
  });
  mats.forEach(m => {
    try {
      if (m.map && typeof m.map.dispose === 'function') m.map.dispose();
      if (m.roughnessMap && typeof m.roughnessMap.dispose === 'function') m.roughnessMap.dispose();
      if (m.normalMap && typeof m.normalMap.dispose === 'function') m.normalMap.dispose();
      m.dispose();
    } catch (e) {}
  });
}

function disposeTextureCache() {
  textureCache.forEach(entry => {
    if (entry && entry.texture && typeof entry.texture.dispose === 'function') {
      try { entry.texture.dispose(); } catch (e) {}
    }
  });
  textureCache.clear();
  textureLoader = null;
}

function unmount() {
  stopLoop();
  closeLightbox(false);
  unbindLightboxEvents();
  disposeEnvAssets();
  if (typeof document !== 'undefined') {
    const examView = document.getElementById('speakingViewExam');
    if (examView) examView.classList.remove('has-thumbs');
  }
  if (container) {
    container.classList.remove('has-thumbs');
  }
  if (thumbsEl && thumbsEl.parentNode) {
    thumbsEl.parentNode.removeChild(thumbsEl);
  }
  thumbsEl = null;
  if (vignetteEl && vignetteEl.parentNode) {
    vignetteEl.parentNode.removeChild(vignetteEl);
  }
  vignetteEl = null;
  thumbsVisible = false;
  if (resizeObserver) {
    try { resizeObserver.disconnect(); } catch (e) {}
    resizeObserver = null;
  }
  if (intersectionObserver) {
    try { intersectionObserver.disconnect(); } catch (e) {}
    intersectionObserver = null;
  }
  if (overlayObserver) {
    try { overlayObserver.disconnect(); } catch (e) {}
    overlayObserver = null;
  }
  if (viewObserver) {
    try { viewObserver.disconnect(); } catch (e) {}
    viewObserver = null;
  }
  if (motionMql && motionListener) {
    try {
      if (typeof motionMql.removeEventListener === 'function') {
        motionMql.removeEventListener('change', motionListener);
      } else if (typeof motionMql.removeListener === 'function') {
        motionMql.removeListener(motionListener);
      }
    } catch (e) {}
    motionMql = null;
    motionListener = null;
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', onWindowResize);
  }
  if (renderer && renderer.domElement) {
    const c = renderer.domElement;
    c.style.touchAction = '';
    c.removeEventListener('pointerdown', onPointerDown);
    c.removeEventListener('pointermove', onPointerMove);
    c.removeEventListener('pointerup', finishPointerDrag);
    c.removeEventListener('pointercancel', finishPointerDrag);
    c.removeEventListener('click', onCanvasClickCapture, true);
    c.removeEventListener('webglcontextlost', onContextLost);
    c.removeEventListener('webglcontextrestored', onContextRestored);
    if (c.parentNode) {
      c.parentNode.removeChild(c);
    }
  }
  if (scene) {
    disposeScene(scene);
    scene = null;
  }
  disposeTextureCache();
  tableProps = null;
  if (renderer) {
    // Reopening the exam creates a fresh renderer each time; without an explicit
    // context loss the old GL contexts pile up and the browser refuses new ones.
    try { renderer.forceContextLoss(); } catch (e) {}
    try { renderer.dispose(); } catch (e) {}
    renderer = null;
  }
  camera = null;
  keyLight = null;
  hemiLight = null;
  fillLight = null;
  avatars = [];
  allFigures = [];
  avatarMap = { examiner: null, partner: null, assessor: null, you: null };
  sceneSharedGeos = null;
  sceneAvatarConfigs = null;
  roomPropNames = [];
  roomPropByName = {};
  state.speakingRole = null;
  state.speakingAnalyser = null;
  speakingData = null;
  silentSec = 0;
  resetLookState();
  resetCameraAndDolly();
  debugCamOverride = null;
  renderTimeIdx = 0;
  renderTimeCount = 0;
  container = null;
  lastMobile = null;
  contextLost = false;
  containerVisible = true;
  mounted = false;
}

function mount(containerEl) {
  if (!containerEl || typeof containerEl.appendChild !== 'function') return false;
  if (!supported()) return false;
  if (mounted && container === containerEl) {
    updateSize();
    return true;
  }
  if (mounted) unmount();

  const mobile = isMobileViewport();
  prefersReducedMotion = detectReducedMotion();
  lastMobile = mobile;
  contextLost = false;
  containerVisible = true;
  lightboxOpen = false;
  thumbsVisible = false;
  resetLookState();
  resetCameraAndDolly();
  debugCamOverride = null;
  renderTimeIdx = 0;
  renderTimeCount = 0;

  let webglRenderer;
  try {
    webglRenderer = new THREE.WebGLRenderer({
      antialias: !mobile,
      alpha: false,
      powerPreference: 'default',
      preserveDrawingBuffer: true
    });
  } catch (e) {
    return false;
  }

  webglRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2));
  webglRenderer.toneMapping = THREE.ACESFilmicToneMapping;
  webglRenderer.toneMappingExposure = mobile ? 1.05 : 1.10;
  webglRenderer.outputColorSpace = THREE.SRGBColorSpace;
  webglRenderer.shadowMap.enabled = !mobile;
  if (!mobile) {
    webglRenderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // The room is static: bake the shadow map once and only refresh it when the cast
    // changes. This is the difference between ~1 fps and ~20 fps on software GL.
    webglRenderer.shadowMap.autoUpdate = false;
    webglRenderer.shadowMap.needsUpdate = true;
  }

  const canvas = webglRenderer.domElement;
  canvas.style.position = 'absolute';
  canvas.style.inset = '0';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.tabIndex = -1;

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', finishPointerDrag);
  canvas.addEventListener('pointercancel', finishPointerDrag);
  canvas.addEventListener('click', onCanvasClickCapture, true);
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  canvas.addEventListener('webglcontextrestored', onContextRestored, false);

  const rect = containerEl.getBoundingClientRect();
  const initW = Math.max(2, Math.floor(rect.width || containerEl.clientWidth || 320));
  const initH = Math.max(2, Math.floor(rect.height || containerEl.clientHeight || 240));

  const initFov = getBaseFov();
  camFov = initFov;
  camera = new THREE.PerspectiveCamera(initFov, initW / initH, CAM_NEAR, 25);
  camera.position.copy(CAM_BASE_POS);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(CAM_BASE_PITCH, CAM_BASE_YAW, 0);

  scene = buildScene(mobile);
  scene.updateMatrixWorld(true);
  renderer = webglRenderer;
  container = containerEl;
  clockStart = performance.now();
  lastFrameMs = clockStart;
  mounted = true;

  containerEl.innerHTML = '';
  containerEl.appendChild(canvas);
  if (typeof document !== 'undefined') {
    // Subtle full-screen DOM vignette quad (no WebGL postprocessing, no grain, non-interactive)
    vignetteEl = document.createElement('div');
    vignetteEl.className = 'spk3d-vignette';
    vignetteEl.setAttribute('aria-hidden', 'true');
    vignetteEl.style.position = 'absolute';
    vignetteEl.style.inset = '0';
    vignetteEl.style.pointerEvents = 'none';
    vignetteEl.style.zIndex = '1';
    vignetteEl.style.background = 'radial-gradient(ellipse at center, transparent 58%, rgba(16, 14, 12, 0.22) 100%)';
    containerEl.appendChild(vignetteEl);

    thumbsEl = document.createElement('div');
    thumbsEl.className = 'spk3d-thumbs';
    thumbsEl.hidden = true;
    containerEl.appendChild(thumbsEl);
  }
  bindLightboxEvents();
  renderer.setSize(initW, initH, false);

  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => updateSize());
    resizeObserver.observe(containerEl);
  }
  if (typeof IntersectionObserver === 'function') {
    intersectionObserver = new IntersectionObserver(entries => {
      if (entries && entries.length) {
        containerVisible = entries[0].isIntersecting;
        syncLoop();
      }
    });
    intersectionObserver.observe(containerEl);
  }
  if (typeof MutationObserver === 'function' && typeof document !== 'undefined') {
    const ov = document.getElementById('speakingOverlay');
    if (ov) {
      overlayObserver = new MutationObserver(() => syncLoop());
      overlayObserver.observe(ov, { attributes: true, attributeFilter: ['class'] });
    }
    const examView = document.getElementById('speakingViewExam');
    if (examView) {
      viewObserver = new MutationObserver(() => syncLoop());
      viewObserver.observe(examView, { attributes: true, attributeFilter: ['class'] });
    }
  }
  if (typeof window !== 'undefined' && window.matchMedia) {
    try {
      motionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
      motionListener = ev => {
        prefersReducedMotion = Boolean(ev.matches);
        syncLoop();
      };
      if (typeof motionMql.addEventListener === 'function') {
        motionMql.addEventListener('change', motionListener);
      } else if (typeof motionMql.addListener === 'function') {
        motionMql.addListener(motionListener);
      }
    } catch (e) {}
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('resize', onWindowResize);

  // Sync any pre-existing table materials if set prior to mount
  syncTableMaterialsFromState();

  // Render first untextured frame synchronously (< 400 ms), then stream CC0 PBR & HDRI after paint
  renderOnce(0);
  syncLoop();
  const mountSeq = envLoadSeq;
  setTimeout(() => {
    if (mounted && envLoadSeq === mountSeq) startEnvLoad(mobile);
  }, 0);
  return true;
}

function isMounted() {
  return mounted;
}

function setActiveRole(role) {
  const next = role === undefined ? null : role;
  if (!VALID_ROLES.has(next)) return;
  state.activeRole = next;
  if (mounted && !rafId) syncLoop();
}

function setSpeaking(role, analyser) {
  const next = role === undefined ? null : role;
  if (!VALID_ROLES.has(next)) return;
  state.speakingRole = next;
  if (
    next &&
    analyser &&
    typeof analyser === 'object' &&
    typeof analyser.getByteFrequencyData === 'function'
  ) {
    const binCount = Math.max(1, Number(analyser.frequencyBinCount) || 128);
    if (!speakingData || speakingData.length !== binCount) {
      speakingData = new Uint8Array(binCount);
    }
    state.speakingAnalyser = analyser;
    silentSec = 0;
  } else {
    state.speakingAnalyser = null;
    speakingData = null;
    silentSec = 0;
  }
  if (mounted && !rafId) syncLoop();
}

function syncTableMaterialsFromState() {
  if (!mounted || !tableProps) return;
  const hasPhotos = Array.isArray(state.images) && state.images.length >= 2 && state.images[0] && state.images[1];
  const hasCard = Boolean(state.card);

  if (hasPhotos) {
    tableProps.cardGroup.visible = false;
    tableProps.cardFace.userData.materialUrl = '';
    tableProps.cardBacking.userData.materialUrl = '';
    tableProps.photoGroup.visible = true;
    for (let i = 0; i < 2; i++) {
      const url = state.images[i];
      const alt = getPhotoAlt(i);
      const slot = tableProps.photos[i];
      slot.face.userData.materialUrl = url;
      slot.face.userData.materialAlt = alt;
      slot.backing.userData.materialUrl = url;
      slot.backing.userData.materialAlt = alt;
      requestMaterialTexture(url, 'photo', i);
    }
    syncThumbs();
    requestDolly('photos');
  } else if (hasCard) {
    tableProps.photoGroup.visible = false;
    for (let i = 0; i < 2; i++) {
      tableProps.photos[i].face.userData.materialUrl = '';
      tableProps.photos[i].backing.userData.materialUrl = '';
    }
    tableProps.cardGroup.visible = true;
    const alt = getCardAlt();
    tableProps.cardFace.userData.materialUrl = state.card;
    tableProps.cardFace.userData.materialAlt = alt;
    tableProps.cardBacking.userData.materialUrl = state.card;
    tableProps.cardBacking.userData.materialAlt = alt;
    requestMaterialTexture(state.card, 'card', 0);
    syncThumbs();
    requestDolly('card');
  } else {
    tableProps.photoGroup.visible = false;
    tableProps.cardGroup.visible = false;
    for (let i = 0; i < 2; i++) {
      tableProps.photos[i].face.userData.materialUrl = '';
      tableProps.photos[i].backing.userData.materialUrl = '';
    }
    tableProps.cardFace.userData.materialUrl = '';
    tableProps.cardBacking.userData.materialUrl = '';
    closeLightbox(false);
    syncThumbs();
    requestDolly('base');
  }
}

function setPart(partNumber) {
  const n = Number(partNumber);
  if (!Number.isFinite(n)) return;
  const clamped = Math.max(0, Math.min(4, Math.round(n)));
  const prev = state.part;
  state.part = clamped;
  if (!mounted || clamped === prev) return;
  if ((prev === 2 && clamped !== 2 && state.images) || (prev === 3 && clamped !== 3 && state.card)) {
    requestDolly('base');
  }
}

function showImages(urls) {
  if (urls === null || urls === undefined) {
    const hadImages = Boolean(state.images);
    state.images = null;
    if (mounted && hadImages && !state.card) {
      syncTableMaterialsFromState();
    } else if (mounted && tableProps && !state.images) {
      tableProps.photoGroup.visible = false;
    }
    return;
  }
  if (Array.isArray(urls) && urls.length === 2 && typeof urls[0] === 'string' && typeof urls[1] === 'string' && urls[0] && urls[1]) {
    state.images = [urls[0], urls[1]];
    state.card = null;
    if (mounted) syncTableMaterialsFromState();
  }
}

function showCard(url) {
  if (url === null || url === undefined) {
    const hadCard = Boolean(state.card);
    state.card = null;
    if (mounted && hadCard && !state.images) {
      syncTableMaterialsFromState();
    } else if (mounted && tableProps && !state.card) {
      tableProps.cardGroup.visible = false;
    }
    return;
  }
  if (typeof url === 'string' && url.length > 0) {
    state.card = url;
    state.images = null;
    if (mounted) syncTableMaterialsFromState();
  }
}

function rebuildAvatarRole(role) {
  if (!mounted || !scene || !sceneSharedGeos || !sceneAvatarConfigs) return false;
  if (role !== 'examiner' && role !== 'partner') return false;
  const baseCfg = sceneAvatarConfigs[role];
  const oldGrp = avatarMap[role];
  if (!baseCfg || !oldGrp) return false;
  const nextSex = castState[role].sex;
  if (oldGrp.userData && oldGrp.userData.sex === nextSex) return false;

  const prevUd = oldGrp.userData || {};
  const shadows = !lastMobile;
  const builtCfg = Object.assign({}, baseCfg, { sex: nextSex });
  const newGrp = buildAvatar(builtCfg, sceneSharedGeos, shadows, lastMobile);
  const newUd = newGrp.userData;
  if (newUd && prevUd) {
    newUd.yaw = prevUd.yaw || 0;
    newUd.yawVel = prevUd.yawVel || 0;
    newUd.pitch = prevUd.pitch || 0;
    newUd.pitchVel = prevUd.pitchVel || 0;
    newUd.roll = prevUd.roll || 0;
    newUd.rollVel = prevUd.rollVel || 0;
    newUd.eyeYaw = prevUd.eyeYaw || 0;
    newUd.eyePitch = prevUd.eyePitch || 0;
    newUd.mouthOpen = prevUd.mouthOpen || 0;
    newUd.blink = prevUd.blink || 0;
    newUd.blinkPhase = prevUd.blinkPhase || 'open';
    newUd.blinkElapsed = prevUd.blinkElapsed || 0;
    if (typeof prevUd.blinkTimer === 'number') newUd.blinkTimer = prevUd.blinkTimer;
    if (newUd.head) newUd.head.rotation.set(newUd.pitch, newUd.yaw, newUd.roll);
    if (newUd.eyes) newUd.eyes.rotation.set(newUd.eyePitch, newUd.eyeYaw, 0);
    if (newUd.eyelidPivot) {
      newUd.eyelidPivot.rotation.x = EYELID_OPEN_X + (EYELID_CLOSED_X - EYELID_OPEN_X) * newUd.blink;
    }
    applyMouthPose(newUd);
    updateAvatarSkinPose(newUd, true);
  }

  scene.remove(oldGrp);
  disposeAvatar(oldGrp);
  scene.add(newGrp);

  avatarMap[role] = newGrp;
  const avIdx = avatars.indexOf(oldGrp);
  if (avIdx >= 0) avatars[avIdx] = newGrp;
  const figIdx = allFigures.indexOf(oldGrp);
  if (figIdx >= 0) allFigures[figIdx] = newGrp;
  scene.updateMatrixWorld(true);
  return true;
}

function setCast(cast) {
  if (!cast || typeof cast !== 'object') return;
  let rebuilt = false;
  ['partner', 'examiner'].forEach(role => {
    if (!(role in cast)) return;
    const entry = cast[role];
    if (typeof entry === 'string') {
      castState[role].sex = normalizeSex(entry);
    } else if (entry && typeof entry === 'object') {
      if (typeof entry.name === 'string' && entry.name.trim()) {
        castState[role].name = entry.name.trim();
      }
      castState[role].sex = normalizeSex(entry.sex);
    } else {
      castState[role].sex = 'male';
    }
    if (mounted && scene) {
      if (rebuildAvatarRole(role)) rebuilt = true;
    }
  });
  if (rebuilt && mounted && !lightboxOpen) {
    castShadowDirty = true;
    renderOnce(0);
    syncLoop();
  }
}

function setReducedMotion(bool) {
  reducedMotionOverride = Boolean(bool);
  if (mounted) {
    const activeGoal = state.images ? 'photos' : (state.card ? 'card' : 'base');
    requestDolly(activeGoal);
    syncLoop();
  }
}

function getDebugState(role) {
  if (!mounted || typeof role !== 'string') return null;
  const av = avatarMap[role];
  if (!av || !av.userData || !av.userData.head || !av.userData.mouth) return null;
  const m = av.userData.metrics || {};
  return {
    mouthOpen: Number(av.userData.mouth.scale.y),
    headYaw: Number(av.userData.head.rotation.y),
    headPitch: Number(av.userData.head.rotation.x),
    blink: Math.round(Number(av.userData.blink || 0) * 10000) / 10000,
    sex: av.userData.sex || 'male',
    hips: Number(m.hips || 0),
    shoulder: Number(m.shoulder || 0),
    headTop: Number(m.headTop || 0),
    headHeight: Number(m.headHeight || 0),
    shoulderWidth: Number(m.shoulderWidth || 0),
    hipWidth: Number(m.hipWidth || 0)
  };
}

function getDebugSeats() {
  if (!mounted) return null;
  const out = {};
  ['you', 'partner', 'examiner', 'assessor'].forEach(k => {
    const obj = avatarMap[k];
    if (obj) {
      out[k] = [
        Math.round(obj.position.x * 1000) / 1000,
        Math.round(obj.position.y * 1000) / 1000,
        Math.round(obj.position.z * 1000) / 1000
      ];
    }
  });
  return out;
}

function getDebugProject(name) {
  if (!mounted || !camera || !scene || typeof name !== 'string') return null;
  const obj = avatarMap[name];
  if (!obj) return null;
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  if (obj.userData && obj.userData.head) {
    obj.userData.head.getWorldPosition(_vProj);
    _vProj.y += 0.118;
  } else {
    obj.getWorldPosition(_vProj);
    _vProj.y += 0.72;
  }
  _vProj.project(camera);
  const visible =
    _vProj.x >= -1 && _vProj.x <= 1 &&
    _vProj.y >= -1 && _vProj.y <= 1 &&
    _vProj.z >= -1 && _vProj.z <= 1;
  return {
    x: Math.round((_vProj.x * 0.5 + 0.5) * 10000) / 10000,
    y: Math.round((-_vProj.y * 0.5 + 0.5) * 10000) / 10000,
    visible
  };
}

function getDebugLook() {
  return {
    yaw: Number(lookYaw),
    pitch: Number(lookPitch),
    yawMin: LOOK_YAW_MIN,
    yawMax: LOOK_YAW_MAX,
    dragging: Boolean(lookDragging),
    returning: Boolean(lookReturning)
  };
}

function getDebugCast() {
  const seen = new Set();
  ['examiner', 'partner'].forEach(role => {
    const av = avatarMap[role];
    if (av && av.userData && av.userData.sex) {
      seen.add(av.userData.sex);
    } else {
      seen.add(castState[role].sex);
    }
  });
  return {
    partner: { name: castState.partner.name, sex: castState.partner.sex },
    examiner: { name: castState.examiner.name, sex: castState.examiner.sex },
    visibleSexes: ['male', 'female'].filter(s => seen.has(s))
  };
}

function countMeshesInObject(obj) {
  if (!obj) return 0;
  let n = 0;
  obj.traverse(node => {
    if (node && node.isMesh) n++;
  });
  return n;
}

function countTrianglesInObject(obj) {
  if (!obj) return 0;
  let tris = 0;
  obj.traverse(node => {
    if (!node || !node.isMesh || !node.geometry) return;
    const g = node.geometry;
    const count = g.index
      ? Math.floor(g.index.count / 3)
      : (g.attributes && g.attributes.position ? Math.floor(g.attributes.position.count / 3) : 0);
    const mult = node.isInstancedMesh ? (node.count || 1) : 1;
    tris += count * mult;
  });
  return tris;
}

function getAvatarDebugMetrics(obj) {
  if (!obj) return { tris: 0, meshes: 0, fingers: 0 };
  const fingers = obj.userData && typeof obj.userData.fingers === 'number' ? obj.userData.fingers : 0;
  return {
    tris: countTrianglesInObject(obj),
    meshes: countMeshesInObject(obj),
    fingers
  };
}

function getDebugStats() {
  if (!mounted || !renderer || !scene || !camera) return null;
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  _projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_projScreen);

  let figuresVisible = 0;
  for (let i = 0; i < allFigures.length; i++) {
    _box3.setFromObject(allFigures[i]);
    if (!_box3.isEmpty() && _frustum.intersectsBox(_box3)) {
      figuresVisible++;
    }
  }

  let medianRenderMs = 0;
  if (renderTimeCount > 0) {
    const arr = Array.from(renderTimes.subarray(0, renderTimeCount)).sort((a, b) => a - b);
    const mid = Math.floor(arr.length / 2);
    medianRenderMs = arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) * 0.5;
  }

  return {
    figuresVisible,
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    textures: renderer.info.memory.textures,
    tier: lastMobile ? 'phone' : 'desktop',
    envReady: Boolean(envState.ready),
    envLoadMs: envState.loadMs,
    meshes: {
      total: countMeshesInObject(scene),
      examiner: countMeshesInObject(avatarMap.examiner),
      partner: countMeshesInObject(avatarMap.partner),
      assessor: countMeshesInObject(avatarMap.assessor),
      you: countMeshesInObject(avatarMap.you)
    },
    avatars: {
      examiner: getAvatarDebugMetrics(avatarMap.examiner),
      partner: getAvatarDebugMetrics(avatarMap.partner),
      assessor: getAvatarDebugMetrics(avatarMap.assessor)
    },
    dpr: renderer.getPixelRatio(),
    shadows: Boolean(renderer.shadowMap.enabled),
    mobile: Boolean(lastMobile),
    renderSamples: renderTimeCount,
    medianRenderMs: Math.round(medianRenderMs * 1000) / 1000
  };
}

function benchRender(frames) {
  if (!mounted || !renderer || !scene || !camera || contextLost) return null;
  const n = Math.max(1, Math.min(600, Math.round(Number(frames) || 120)));
  const samples = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    renderFrameSeq++;
    for (let k = 0; k < avatars.length; k++) {
      if (avatars[k] && avatars[k].userData) avatars[k].userData.blinkFrameDt = 1 / 60;
    }
    updateAvatars(1 / 60, ((performance.now() - clockStart) * 0.001) + i / 60);
    updateLook(1 / 60, performance.now());
    const t0 = performance.now();
    renderer.render(scene, camera);
    samples[i] = performance.now() - t0;
  }
  const sorted = Array.from(samples).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianMs = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
  const p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  return {
    frames: n,
    medianMs: Math.round(medianMs * 1000) / 1000,
    p95Ms: Math.round(p95Ms * 1000) / 1000,
    maxMs: Math.round(sorted[sorted.length - 1] * 1000) / 1000,
    dpr: renderer.getPixelRatio(),
    shadows: Boolean(renderer.shadowMap.enabled),
    mobile: Boolean(lastMobile),
    tier: lastMobile ? 'phone' : 'desktop',
    envReady: Boolean(envState.ready),
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    textures: renderer.info.memory.textures
  };
}

function getDebugCamera() {
  if (!mounted || !camera) return null;
  return {
    x: Math.round(camera.position.x * 10000) / 10000,
    y: Math.round(camera.position.y * 10000) / 10000,
    z: Math.round(camera.position.z * 10000) / 10000,
    tx: Math.round(camTarget.x * 10000) / 10000,
    ty: Math.round(camTarget.y * 10000) / 10000,
    tz: Math.round(camTarget.z * 10000) / 10000,
    fov: Math.round(camera.fov * 100) / 100,
    moving: Boolean(dollyPhase !== 'idle')
  };
}

function getDebugProps() {
  if (!mounted || !tableProps) return null;
  const photos = tableProps.photoGroup && tableProps.photoGroup.visible ? 2 : 0;
  const card = tableProps.cardGroup && tableProps.cardGroup.visible ? 1 : 0;
  let texturesReady = true;
  let activeBytes = 0;
  const activeUrls = [];
  if (photos === 2 && Array.isArray(state.images)) {
    activeUrls.push(state.images[0], state.images[1]);
  } else if (card === 1 && state.card) {
    activeUrls.push(state.card);
  }
  for (let i = 0; i < activeUrls.length; i++) {
    const entry = textureCache.get(activeUrls[i]);
    if (!entry || entry.status !== 'ready') {
      texturesReady = false;
    } else {
      activeBytes += entry.bytes;
    }
  }
  let totalBytes = 0;
  const textures = [];
  textureCache.forEach((entry, url) => {
    totalBytes += entry.bytes;
    textures.push({
      url: url.length > 96 ? url.slice(0, 96) : url,
      w: entry.width,
      h: entry.height,
      bytes: entry.bytes,
      status: entry.status
    });
  });
  return {
    count: roomPropNames.length,
    byName: Object.assign({}, roomPropByName),
    photos,
    card,
    texturesReady,
    textureCount: textureCache.size,
    textureBytes: totalBytes,
    activeTextureBytes: activeBytes,
    liftM: Math.round(matLiftProgress * REDUCED_LIFT_M * 10000) / 10000,
    textures
  };
}

function projectObjectToViewportRect(obj) {
  if (!obj || !camera || !renderer || !renderer.domElement) return null;
  const rect = renderer.domElement.getBoundingClientRect();
  if (rect.width <= 1 || rect.height <= 1) return null;
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  _box3.setFromObject(obj);
  if (_box3.isEmpty()) return null;
  const min = _box3.min;
  const max = _box3.max;
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        _vProj.set(ix ? max.x : min.x, iy ? max.y : min.y, iz ? max.z : min.z).project(camera);
        const sx = rect.left + (_vProj.x * 0.5 + 0.5) * rect.width;
        const sy = rect.top + (-_vProj.y * 0.5 + 0.5) * rect.height;
        if (sx < left) left = sx;
        if (sx > right) right = sx;
        if (sy < top) top = sy;
        if (sy > bottom) bottom = sy;
      }
    }
  }
  return {
    left: Math.round(left * 10) / 10,
    top: Math.round(top * 10) / 10,
    right: Math.round(right * 10) / 10,
    bottom: Math.round(bottom * 10) / 10,
    width: Math.round((right - left) * 10) / 10,
    height: Math.round((bottom - top) * 10) / 10
  };
}

function getDebugMaterialBounds() {
  if (!mounted || !tableProps) return null;
  const photos = [];
  if (tableProps.photoGroup && tableProps.photoGroup.visible) {
    photos.push(
      projectObjectToViewportRect(tableProps.photos[0].backing),
      projectObjectToViewportRect(tableProps.photos[1].backing)
    );
  }
  const card = tableProps.cardGroup && tableProps.cardGroup.visible
    ? projectObjectToViewportRect(tableProps.cardBacking)
    : null;
  return { photos, card };
}

function getDebugLightbox() {
  return {
    open: Boolean(lightboxOpen),
    paused: !rafId
  };
}

function getDebugAnatomy() {
  if (!mounted || !scene) return null;
  scene.updateMatrixWorld(true);
  const youObj = avatarMap.you;
  const leftFingers = [];
  const rightFingers = [];
  let handMinY = Infinity;
  if (youObj) {
    youObj.traverse(node => {
      if (!node || !node.isMesh || !node.name) return;
      if (node.name.indexOf('you_hand_left_finger_') === 0 || node.name.indexOf('you_hand_right_finger_') === 0) {
        _box3.setFromObject(node);
        const info = {
          name: node.name,
          isMesh: true,
          tris: countTrianglesInObject(node),
          minY: Math.round(_box3.min.y * 10000) / 10000,
          maxY: Math.round(_box3.max.y * 10000) / 10000
        };
        if (_box3.min.y < handMinY) handMinY = _box3.min.y;
        if (node.name.indexOf('you_hand_left_finger_') === 0) leftFingers.push(info);
        else rightFingers.push(info);
      } else if (node.name === 'you_hands_palm') {
        _box3.setFromObject(node);
        if (_box3.min.y < handMinY) handMinY = _box3.min.y;
      }
    });
  }

  const collectAvatarAnatomy = role => {
    const av = avatarMap[role];
    const features = [];
    const hairLayers = [];
    const meshesByName = {};
    if (!av) return { features, hairLayers, silhouette: null, meshesByName };
    av.traverse(node => {
      if (!node || !node.name) return;
      const n = node.name;
      if (node.isMesh && node.geometry) {
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        const bb = node.geometry.boundingBox;
        const sizeX = bb ? Math.round((bb.max.x - bb.min.x) * 10000) / 10000 : 0;
        const sizeY = bb ? Math.round((bb.max.y - bb.min.y) * 10000) / 10000 : 0;
        const sizeZ = bb ? Math.round((bb.max.z - bb.min.z) * 10000) / 10000 : 0;
        meshesByName[n] = {
          isMesh: true,
          tris: countTrianglesInObject(node),
          size: [sizeX, sizeY, sizeZ]
        };
      }
      if (
        n.indexOf(role + '_face_') === 0 ||
        n === role + '_eyes' ||
        n === role + '_eyelids'
      ) {
        const tris = node.isMesh
          ? countTrianglesInObject(node)
          : (node.userData && typeof node.userData.triangles === 'number' ? node.userData.triangles : 0);
        features.push({
          name: n,
          isMesh: Boolean(node.isMesh),
          tris
        });
      }
      if (n.indexOf(role + '_hair_') === 0) {
        hairLayers.push({
          name: n,
          isMesh: Boolean(node.isMesh),
          tris: node.isMesh ? countTrianglesInObject(node) : 0
        });
      }
    });

    const shMesh = av.getObjectByName(role + '_shoulders');
    const hipMesh = av.getObjectByName(role + '_hips');
    let silhouette = null;
    if (shMesh && shMesh.isMesh && shMesh.geometry && hipMesh && hipMesh.isMesh && hipMesh.geometry) {
      shMesh.geometry.computeBoundingBox();
      hipMesh.geometry.computeBoundingBox();
      const shW = shMesh.geometry.boundingBox.max.x - shMesh.geometry.boundingBox.min.x;
      const hipW = hipMesh.geometry.boundingBox.max.x - hipMesh.geometry.boundingBox.min.x;
      silhouette = {
        sex: (av.userData && av.userData.sex) || 'male',
        shoulderMesh: shMesh.name,
        hipMesh: hipMesh.name,
        shoulderWidth: Math.round(shW * 10000) / 10000,
        hipWidth: Math.round(hipW * 10000) / 10000,
        ratio: hipW > 0 ? Math.round((shW / hipW) * 10000) / 10000 : 0
      };
    }

    return { features, hairLayers, silhouette, meshesByName };
  };

  return {
    you: {
      leftFingers,
      rightFingers,
      handMinY: Number.isFinite(handMinY) ? Math.round(handMinY * 10000) / 10000 : null
    },
    examiner: collectAvatarAnatomy('examiner'),
    partner: collectAvatarAnatomy('partner'),
    assessor: collectAvatarAnatomy('assessor')
  };
}

function setDebugCamera(pos, target, fov) {
  if (!mounted || !camera) return null;
  if (!pos) {
    debugCamOverride = null;
  } else {
    debugCamOverride = {
      pos: [Number(pos[0]) || 0, Number(pos[1]) || 0, Number(pos[2]) || 0],
      target: target
        ? [Number(target[0]) || 0, Number(target[1]) || 0, Number(target[2]) || 0]
        : [0.18, 1.08, -0.86],
      fov: typeof fov === 'number' && fov > 10 && fov < 120 ? fov : FOV_DESKTOP
    };
  }
  renderOnce(0);
  return getDebugCamera();
}

const SPK3D = {
  supported,
  mount,
  unmount,
  isMounted,
  setActiveRole,
  setSpeaking,
  setPart,
  showImages,
  showCard,
  setCast,
  setReducedMotion,
  __debug: {
    state: getDebugState,
    seats: getDebugSeats,
    project: getDebugProject,
    look: getDebugLook,
    cast: getDebugCast,
    stats: getDebugStats,
    bench: benchRender,
    camera: getDebugCamera,
    setCamera: setDebugCamera,
    props: getDebugProps,
    materialBounds: getDebugMaterialBounds,
    lightbox: getDebugLightbox,
    anatomy: getDebugAnatomy
  },
  version: '1'
};

if (typeof window !== 'undefined') {
  window.SPK3D = SPK3D;
  try {
    window.dispatchEvent(new CustomEvent('spk3d:ready'));
  } catch (e) {}
}
