import * as THREE from '../vendor/three/three.module.min.js';
import { GLTFLoader } from '../vendor/three/GLTFLoader.js';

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
const BLINK_MIN_S = 4.0;
const BLINK_MAX_S = 5.0;
const BLINK_HALF_S = 0.12;
const EYELID_OPEN_X = 0.34;
const EYELID_CLOSED_X = -0.38;
const SILENCE_FLOOR = 4;
const SILENCE_TIMEOUT_S = 0.4;
const FOV_DESKTOP = 68;
const FOV_MOBILE = 70;
const CAM_NEAR = 0.045;
const ENV_TIMEOUT_MS = 8000;
const ENV_BASE_PATH = '/assets/speaking3d/env/';
const AVATAR_BASE_PATH = '/assets/speaking3d/avatars/';
// The GLB origin sits at the seated body's feet (its geometry spans y 0..1.26), and the
// avatar root is the torso pivot at seat height 0.46. So the offset must cancel exactly
// that height; -0.92 sank the body half a metre and pushed the partner, 60 cm from the
// camera, into the foreground as a giant.
const GLB_SEAT_OFFSET_Y = -0.46;
const GLB_NECK_SHARE = 0.35;
const GLB_HEAD_SHARE = 0.65;
const GLB_JAW_OPEN_RAD = 0.22;
const GLB_FACE_BONE_RE = /^DEF-(forehead|temple|brow|lid|ear|tongue|chin|jaw|cheek|nose|lip)/;
const GLB_JAW_CHILD_RE = /^DEF-(chin|lip\.?B)/;
const GLB_LID_TOP_RE = /^DEF-lid\.?T/;
const GLB_CANONICAL_BONE_NAMES = [
  ['DEF-spine006', 'DEF-spine.006'],
  ['DEF-spine005', 'DEF-spine.005'],
  ['DEF-upper_armL', 'DEF-upper_arm.L'],
  ['DEF-upper_armR', 'DEF-upper_arm.R'],
  ['DEF-forearmL', 'DEF-forearm.L'],
  ['DEF-forearmR', 'DEF-forearm.R']
];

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
const _qGlbBone = new THREE.Quaternion();
const _eGlbBone = new THREE.Euler(0, 0, 0, 'YXZ');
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

// GLB scanned avatar loader state
let gltfLoader = null;
const glbBufferCache = new Map();
let avatarGlbLoadSeq = 0;
const glbRoleSeq = { examiner: 0, partner: 0 };
const glbRoleStatus = {
  examiner: { state: 'idle', url: '', error: null },
  partner: { state: 'idle', url: '', error: null }
};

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
function buildHandPartLists(side, palmPos, yawRad, scale, desktop, skinHex, detailed) {
  const baseM = makeMatrix(palmPos.x, palmPos.y, palmPos.z, 0, yawRad, 0);
  const loc = (px, py, pz, rx, ry, rz, sx, sy, sz) =>
    new THREE.Matrix4().multiplyMatrices(
      baseM,
      makeMatrix(px * scale, py * scale, pz * scale, rx || 0, ry || 0, rz || 0, sx, sy, sz)
    );
  const ptWorld = (x, y, z) => new THREE.Vector3(x * scale, y * scale, z * scale).applyMatrix4(baseM);
  const shadeHex = tintHex(skinHex, -9);
  const knuckleHex = tintHex(skinHex, -5);
  const nailHex = tintHex(skinHex, 10);
  const rSegs = detailed ? (desktop ? 6 : 4) : 4;
  const cSegs = detailed ? (desktop ? 2 : 1) : 1;
  const jSegsW = detailed ? (desktop ? 6 : 4) : 4;
  const jSegsH = detailed ? (desktop ? 4 : 3) : 3;

  const palmItems = [
    {
      geo: createSculptedPalmGeometry(scale, detailed || desktop),
      matrix: baseM.clone(),
      color: skinHex
    },
    // Subtle thenar eminence & thumb-web muscle pad blending thumb smoothly into palm side
    {
      geo: new THREE.SphereGeometry(1, jSegsW, jSegsH),
      matrix: loc(-side * 0.027, 0.0120, 0.005, 0, side * 0.34, 0, 0.0175 * scale, 0.0098 * scale, 0.026 * scale),
      color: shadeHex
    }
  ];

  // 4 fingers (index -> pinky from medial -side*X to lateral +side*X):
  // Knuckle + 2 tapered phalanges + PIP joint, staggered lengths, clear separation, gentle downward resting curve
  const fingerSpecs = [
    { name: 'index',  x: -side * 0.0290, z0: -0.036, y0: 0.0176, splay:  side * 0.060, l1: 0.034, l2: 0.028, r0: 0.0070, r1: 0.0063, r2: 0.0050, a1: 0.11, a2: 0.25 },
    { name: 'middle', x: -side * 0.0098, z0: -0.038, y0: 0.0190, splay:  side * 0.015, l1: 0.037, l2: 0.030, r0: 0.0073, r1: 0.0066, r2: 0.0052, a1: 0.11, a2: 0.25 },
    { name: 'ring',   x:  side * 0.0098, z0: -0.036, y0: 0.0180, splay: -side * 0.035, l1: 0.032, l2: 0.025, r0: 0.0068, r1: 0.0061, r2: 0.0048, a1: 0.11, a2: 0.25 },
    { name: 'pinky',  x:  side * 0.0278, z0: -0.031, y0: 0.0158, splay: -side * 0.095, l1: 0.024, l2: 0.019, r0: 0.0060, r1: 0.0053, r2: 0.0044, a1: 0.10, a2: 0.24 }
  ];

  const fingers = {};
  for (let i = 0; i < fingerSpecs.length; i++) {
    const f = fingerSpecs[i];
    const items = [];
    // MCP knuckle ridge at base of finger
    items.push({
      geo: new THREE.SphereGeometry(f.r0 * 1.12 * scale, jSegsW, jSegsH),
      matrix: loc(f.x, f.y0 + 0.0012, f.z0 + 0.001, 0, 0, 0, 1.0, 0.88, 1.05),
      color: knuckleHex
    });

    const p0 = ptWorld(f.x, f.y0, f.z0);
    const pipX = f.x - Math.sin(f.splay) * f.l1 * Math.cos(f.a1);
    const pipY = f.y0 - Math.sin(f.a1) * f.l1;
    const pipZ = f.z0 - Math.cos(f.splay) * f.l1 * Math.cos(f.a1);
    const p1 = ptWorld(pipX, pipY, pipZ);

    const tipX = pipX - Math.sin(f.splay * 0.85) * f.l2 * Math.cos(f.a2);
    const tipY = pipY - Math.sin(f.a2) * f.l2;
    const tipZ = pipZ - Math.cos(f.splay * 0.85) * f.l2 * Math.cos(f.a2);
    const p2 = ptWorld(tipX, tipY, tipZ);

    // Phalanx 1 (proximal)
    const seg1 = makeLimbSegment(p0, p1, f.r0 * scale, f.r1 * scale, rSegs, cSegs, 0);
    items.push({ geo: seg1.geo, matrix: seg1.matrix, color: skinHex });

    // PIP joint bump (subtle crease definition)
    items.push({
      geo: new THREE.SphereGeometry(f.r1 * 1.04 * scale, jSegsW, jSegsH),
      matrix: loc(pipX, pipY + 0.0006, pipZ, 0, 0, 0, 1.0, 0.90, 1.0),
      color: shadeHex
    });

    // Phalanx 2 (distal + fingertip pad resting cleanly on table)
    const seg2 = makeLimbSegment(p1, p2, f.r1 * scale, f.r2 * scale, rSegs, cSegs, 0);
    items.push({ geo: seg2.geo, matrix: seg2.matrix, color: skinHex });

    if (detailed && desktop) {
      // Subtle fingernail highlight on dorsal tip for close-up readability
      items.push({
        geo: new THREE.BoxGeometry(f.r2 * 1.35 * scale, f.r2 * 0.28 * scale, f.r2 * 1.55 * scale),
        matrix: loc(tipX, tipY + f.r2 * 0.84, tipZ + f.r2 * 0.35, -f.a2, f.splay, 0),
        color: nailHex
      });
    }

    fingers[f.name] = items;
  }

  // 5th digit: Opposable thumb (2 segments) emerging laterally from medial side of palm (-side*X)
  const thumbItems = [];
  const tBaseX = -side * 0.032;
  const tBaseY = 0.0150;
  const tBaseZ = 0.006;
  const tIpX = -side * 0.0535;
  const tIpY = 0.0120;
  const tIpZ = -0.017;
  const tTipX = -side * 0.0630;
  const tTipY = 0.0085;
  const tTipZ = -0.041;

  thumbItems.push({
    geo: new THREE.SphereGeometry(0.0086 * scale, jSegsW, jSegsH),
    matrix: loc(tBaseX, tBaseY, tBaseZ, 0, 0, 0, 1.05, 0.88, 1.15),
    color: knuckleHex
  });
  const tSeg1 = makeLimbSegment(
    ptWorld(tBaseX, tBaseY, tBaseZ),
    ptWorld(tIpX, tIpY, tIpZ),
    0.0084 * scale,
    0.0073 * scale,
    rSegs,
    cSegs,
    0
  );
  thumbItems.push({ geo: tSeg1.geo, matrix: tSeg1.matrix, color: skinHex });
  thumbItems.push({
    geo: new THREE.SphereGeometry(0.0075 * scale, jSegsW, jSegsH),
    matrix: loc(tIpX, tIpY + 0.0005, tIpZ, 0, 0, 0, 1.0, 0.90, 1.0),
    color: shadeHex
  });
  const tSeg2 = makeLimbSegment(
    ptWorld(tIpX, tIpY, tIpZ),
    ptWorld(tTipX, tTipY, tTipZ),
    0.0072 * scale,
    0.0056 * scale,
    rSegs,
    cSegs,
    0
  );
  thumbItems.push({ geo: tSeg2.geo, matrix: tSeg2.matrix, color: skinHex });
  fingers.thumb = thumbItems;

  return { palmItems, fingers };
}

// Append a procedural hand into targetItems (used by seated avatars):
// - desktop: sculpted curved palm + 5 anatomical fingers (4 staggered + opposable thumb)
// - phone: simplified mitten hand (palm + finger blade + thumb nub, 0 individual fingers)
function appendHandItems(targetItems, side, palmPos, yawRad, scale, desktop, skinHex) {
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

  const parts = buildHandPartLists(side, palmPos, yawRad, scale, true, skinHex, false);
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

// Build a single continuous sculpted head mesh (smooth cranium, temples, orbital recesses,
// brow ridge, cheekbones, tapering jaw and defined chin) with subtle per-vertex AO/warmth.
function createSculptedHeadGeometry(isFemale, fScale, desktop, skinHex) {
  const segW = desktop ? 18 : 12;
  const segH = desktop ? 13 : 9;
  const geo = new THREE.SphereGeometry(1, segW, segH);
  const pos = geo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const baseCol = new THREE.Color(skinHex);
  const tmpCol = new THREE.Color();

  const skullCy = 0.132;
  const rx = isFemale ? 0.073 : 0.077;
  const ry = 0.088;
  const rz = isFemale ? 0.085 : 0.088;
  const eyeX = 0.0275;
  const eyeY = 0.128;

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);

    let x = ux * rx;
    let y = skullCy + uy * ry;
    let z = 0.004 + uz * rz;

    // Lower face jaw-to-chin taper (smooth continuous oval, zero primitive seams)
    if (uy < 0.08) {
      const tLow = clamp((0.08 - uy) / 1.08, 0, 1);
      const jawTaper = 1.0 - (isFemale ? 0.34 : 0.25) * Math.pow(tLow, 1.32);
      x *= jawTaper;
      // Subtle masculine jaw angle fullness around mid-lower sides
      if (!isFemale && uz < 0.15) {
        const jawCorner = Math.exp(-Math.pow((uy + 0.48) / 0.22, 2)) * Math.exp(-Math.pow((Math.abs(ux) - 0.72) / 0.28, 2));
        x += Math.sign(ux) * 0.0042 * jawCorner;
      }
      // Pull lower face & chin forward slightly so chin overhangs neck cleanly
      if (uz < 0.05) {
        const frontMask = clamp((-uz + 0.05) / 1.05, 0, 1);
        const chinForward = Math.exp(-Math.pow((uy + 0.68) / 0.36, 2)) * Math.pow(frontMask, 1.3);
        z -= (isFemale ? 0.0115 : 0.0135) * chinForward;
        // Slight pointed softness on chin tip
        const chinTip = Math.exp(-Math.pow((uy + 0.92) / 0.16, 2)) * Math.exp(-Math.pow(ux / 0.35, 2)) * frontMask;
        z -= 0.0040 * chinTip;
      }
      // Tuck rear occipital base smoothly inward toward neck
      if (uz > 0.10) {
        const backMask = clamp((uz - 0.10) / 0.90, 0, 1);
        z -= 0.014 * Math.pow(tLow, 1.2) * backMask;
      }
    }

    // Subtle facial sculpting on front hemisphere (uz < 0)
    let socketShade = 0;
    let cheekWarmth = 0;
    let jawShade = 0;

    if (uz < 0.05) {
      const frontW = clamp((-uz) / 0.95, 0, 1);
      // Gentle temple hollowing at sides above eyes
      const temple = Math.exp(-Math.pow((Math.abs(ux) - 0.80) / 0.22, 2)) *
                     Math.exp(-Math.pow((uy - 0.16) / 0.24, 2)) * frontW;
      x -= Math.sign(ux) * 0.0026 * temple;

      // Smooth orbital eye sockets so eyeballs nest naturally inside the face
      const dxEye = (Math.abs(x) - eyeX) / 0.0165;
      const dyEye = (y - eyeY) / 0.0130;
      const orbit = Math.exp(-(dxEye * dxEye + dyEye * dyEye)) * Math.pow(frontW, 1.5);
      z += 0.0085 * orbit;
      socketShade = orbit;

      // Subtle supraorbital brow ridge just above the sockets
      const brow = Math.exp(-Math.pow((y - 0.146) / 0.011, 2)) *
                   Math.exp(-Math.pow(x / 0.044, 2)) * Math.pow(frontW, 1.4);
      z -= (isFemale ? 0.0024 : 0.0040) * brow;

      // Gentle cheekbones below/lateral to eye sockets
      const dxChk = (Math.abs(x) - 0.040) / 0.018;
      const dyChk = (y - 0.108) / 0.016;
      const cheek = Math.exp(-(dxChk * dxChk + dyChk * dyChk)) * frontW;
      z -= 0.0036 * cheek;
      x += Math.sign(x) * 0.0018 * cheek;
      cheekWarmth = cheek;

      // Subtle philtrum / upper-mouth fullness so lips rest naturally on the curve
      const mouthPad = Math.exp(-Math.pow((y - 0.076) / 0.016, 2)) *
                       Math.exp(-Math.pow(x / 0.026, 2)) * Math.pow(frontW, 1.6);
      z -= 0.0032 * mouthPad;
    }

    if (uy < -0.52) {
      jawShade = clamp((-uy - 0.52) / 0.45, 0, 1);
    }

    pos.setXYZ(i, x * fScale, y * fScale, z * fScale);

    // Subtle natural vertex-color shading (soft orbital AO, cheek warmth, under-chin shadow)
    const shade = 1.0 - 0.11 * socketShade - 0.08 * jawShade;
    tmpCol.copy(baseCol);
    tmpCol.r = clamp(tmpCol.r * shade + 0.022 * cheekWarmth, 0, 1);
    tmpCol.g = clamp(tmpCol.g * shade + 0.004 * cheekWarmth, 0, 1);
    tmpCol.b = clamp(tmpCol.b * shade - 0.006 * cheekWarmth, 0, 1);
    cols[i * 3] = tmpCol.r;
    cols[i * 3 + 1] = tmpCol.g;
    cols[i * 3 + 2] = tmpCol.b;
  }

  pos.needsUpdate = true;
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  return geo;
}

function createSculptedHairCapGeometry(isFemale, fScale, desktop, hairBaseHex) {
  const segW = desktop ? 18 : 11;
  const segH = desktop ? 10 : 7;
  const geo = new THREE.SphereGeometry(1, segW, segH, 0, Math.PI * 2, 0, Math.PI * 0.54);
  const pos = geo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const baseCol = new THREE.Color(hairBaseHex);
  const rootCol = new THREE.Color(tintHex(hairBaseHex, -12));
  const tmpCol = new THREE.Color();

  const rx = (isFemale ? 0.0785 : 0.0815) * fScale;
  const ry = 0.087 * fScale;
  const rz = 0.0915 * fScale;
  const tilt = isFemale ? 0.24 : 0.28;
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);

    let x = ux * rx;
    let y = uy * ry;
    let z = uz * rz;

    // Tilt cap backward (+tilt around X) so front exposes clean forehead and back covers occiput
    const ty = y * ct - z * st;
    const tz = y * st + z * ct;
    y = ty + 0.145 * fScale;
    z = tz + 0.009 * fScale;

    // Modulate the lower forehead rim (uz < -0.2, near cap equator) into a natural hairline contour
    const rimWeight = clamp((0.36 - uy) / 0.44, 0, 1);
    const frontWeight = clamp((-uz - 0.15) / 0.85, 0, 1);
    if (rimWeight > 0 && frontWeight > 0) {
      const ax = Math.abs(ux);
      // Slight gentle central dip / natural temple curve so forehead hairline never reads as a straight helmet cut
      const partDip = isFemale
        ? (-0.0045 * Math.exp(-Math.pow((ux + 0.22) / 0.36, 2)) + 0.0032 * Math.exp(-Math.pow((ax - 0.58) / 0.22, 2)))
        : (-0.0055 * Math.exp(-Math.pow((ux + 0.16) / 0.34, 2)) + 0.0048 * Math.exp(-Math.pow((ax - 0.54) / 0.20, 2)));
      y += partDip * fScale * rimWeight * frontWeight;
      // Tuck hairline edge smoothly against the forehead skin (no stepped helmet ledge)
      z += 0.0038 * fScale * rimWeight * frontWeight;
    }

    pos.setXYZ(i, x, y, z);

    // Subtle darker root shading along the hairline rim blending smoothly into base hair color
    const rootMix = rimWeight * frontWeight * 0.65;
    tmpCol.copy(baseCol).lerp(rootCol, rootMix);
    cols[i * 3] = tmpCol.r;
    cols[i * 3 + 1] = tmpCol.g;
    cols[i * 3 + 2] = tmpCol.b;
  }

  pos.needsUpdate = true;
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  return geo;
}

// 12-point LatheGeometry torso: chest > waist (0.72 of chest), hips at 0.95 of chest
function createTorsoGeometry(sex, desktop) {
  const isFemale = sex === 'female';
  const chestR = isFemale ? 0.168 : 0.180;
  const waistR = chestR * 0.72;
  const hipR = chestR * 0.95;
  const topY = isFemale ? 0.525 : 0.545;
  const pts = isFemale
    ? [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(hipR * 0.94, 0.018),
        new THREE.Vector2(hipR, 0.075),
        new THREE.Vector2(hipR * 0.87, 0.148),
        new THREE.Vector2(waistR, 0.218),
        new THREE.Vector2(chestR * 0.85, 0.295),
        new THREE.Vector2(chestR, 0.372),
        new THREE.Vector2(chestR * 0.96, 0.432),
        new THREE.Vector2(chestR * 0.90, 0.478),
        new THREE.Vector2(chestR * 0.64, 0.508),
        new THREE.Vector2(0.055, topY),
        new THREE.Vector2(0.0, topY)
      ]
    : [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(hipR * 0.93, 0.018),
        new THREE.Vector2(hipR, 0.078),
        new THREE.Vector2(hipR * 0.87, 0.152),
        new THREE.Vector2(waistR, 0.225),
        new THREE.Vector2(chestR * 0.84, 0.305),
        new THREE.Vector2(chestR * 0.97, 0.382),
        new THREE.Vector2(chestR, 0.445),
        new THREE.Vector2(chestR * 1.02, 0.495),
        new THREE.Vector2(chestR * 0.72, 0.528),
        new THREE.Vector2(0.062, topY),
        new THREE.Vector2(0.0, topY)
      ];
  const geo = new THREE.LatheGeometry(pts, desktop ? 18 : 12);
  geo.scale(1.0, 1.0, isFemale ? 0.58 : 0.60);
  geo.computeVertexNormals();
  return { geo, chestR, waistR, hipR, topY };
}

// Procedural human-proportioned avatars merged by material (desktop <= 6 meshes, <= 9k tris; phone <= 4k tris).
// Skin is a single 3-bone SkinnedMesh (torso/hands, head, mouth), clothing is one vertex-colored mesh,
// hair is one mesh (+1 shoulder drape for female), eyes are 2 meshes (eyeballs + animated upper eyelids on desktop).
function buildAvatar(cfg, sharedGeos, shadows, mobile) {
  const desktop = !mobile;
  const sex = cfg.name === 'assessor' ? 'male' : normalizeSex(cfg.sex);
  const isFemale = sex === 'female';
  const clothColor = cfg.clothPalette ? (cfg.clothPalette[sex] || cfg.clothColor) : cfg.clothColor;
  const trouserColor = cfg.trouserColor || (isFemale ? 0x2a2f3a : 0x252a33);
  const shoeColor = cfg.shoeColor || 0x231d1a;
  const ownedGeos = [];
  const ownedMats = [];

  const root = new THREE.Group();
  root.name = cfg.name;

  // Breathing & lean container; built at identity before world placement so skin bind pose is clean
  const torsoGroup = new THREE.Group();
  torsoGroup.name = cfg.name + '_torso';
  root.add(torsoGroup);

  const torsoInfo = createTorsoGeometry(sex, desktop);
  const torsoTopY = torsoInfo.topY;
  const shoulderLocalY = isFemale ? 0.478 : 0.495;
  const headPivotY = isFemale ? 0.545 : 0.562;
  const fScale = isFemale ? 0.945 : 1.0;
  const mouthLocalY = MOUTH_BASE_Y * fScale;
  const mouthLocalZ = -0.074 * fScale;

  // Plain hierarchy (zero SkinnedMesh bone DataTextures):
  // torsoGroup holds clothMesh + single merged skinMesh (body + dynamic head/mouth)
  // headGroup holds hairMesh (+ female shoulder drape), eyesGroup, eyelidPivot, mouthProxy
  const headGroup = new THREE.Group();
  headGroup.name = cfg.name + '_head';
  headGroup.position.set(0, headPivotY, 0);
  headGroup.rotation.order = 'YXZ';
  torsoGroup.add(headGroup);

  const mouthProxy = new THREE.Object3D();
  mouthProxy.name = 'mouth';
  mouthProxy.position.set(0, mouthLocalY, mouthLocalZ);
  mouthProxy.scale.y = MOUTH_BASE_SCALE;
  headGroup.add(mouthProxy);

  // Materials (vertex-colored PBR, zero body textures)
  const skinMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.60,
    metalness: 0.0,
    sheen: 0.10,
    sheenRoughness: 0.82,
    sheenColor: new THREE.Color(0xffe6d4)
  });
  const clothMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.03
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.46,
    metalness: 0.05
  });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.12,
    metalness: 0.05
  });
  const lidMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.0,
    sheen: 0.06,
    sheenRoughness: 0.85,
    sheenColor: new THREE.Color(0xffe6d4)
  });
  ownedMats.push(skinMat, clothMat, hairMat, eyeMat, lidMat);

  // =========================================================================
  // 1. CLOTHING MESH (shirt, collar, placket, 3 buttons, cuffs, arms, trousers, shoes)
  // =========================================================================
  const clothItems = [];
  const shirtAccent = tintHex(clothColor, 16);
  const shirtShade = tintHex(clothColor, -14);
  const buttonColor = 0xe8e4dc;
  const beltColor = 0x1e1916;
  const soleColor = 0x151517;
  const sockColor = 0x1e2126;

  // 1a. Lathe torso
  clothItems.push({ geo: torsoInfo.geo, color: clothColor });

  // 1b. Separate chest plane + trapezius wedges
  if (isFemale) {
    clothItems.push(
      {
        geo: new THREE.SphereGeometry(1, desktop ? 10 : 7, desktop ? 8 : 6),
        matrix: makeMatrix(-0.050, 0.372, -0.074, 0.08, 0.14, 0, 0.050, 0.042, 0.028),
        color: clothColor
      },
      {
        geo: new THREE.SphereGeometry(1, desktop ? 10 : 7, desktop ? 8 : 6),
        matrix: makeMatrix(0.050, 0.372, -0.074, 0.08, -0.14, 0, 0.050, 0.042, 0.028),
        color: clothColor
      }
    );
  } else {
    // Broad, subtly flat-contoured male chest plane spanning upper torso
    clothItems.push({
      geo: new THREE.SphereGeometry(1, desktop ? 12 : 8, desktop ? 8 : 6),
      matrix: makeMatrix(0, 0.415, -0.084, 0.10, 0, 0, 0.144, 0.068, 0.026),
      color: clothColor
    });
  }

  // Smooth trapezius wedges sloping cleanly from neck base out to shoulders
  const trapX = isFemale ? 0.080 : 0.095;
  const trapY = isFemale ? 0.494 : 0.512;
  const trapLen = isFemale ? 0.108 : 0.126;
  clothItems.push(
    {
      geo: new THREE.CylinderGeometry(0.018, 0.036, trapLen, 6),
      matrix: makeMatrix(-trapX, trapY, 0.008, 0.04, 0, 1.26, 1.0, 1.0, 0.72),
      color: clothColor
    },
    {
      geo: new THREE.CylinderGeometry(0.018, 0.036, trapLen, 6),
      matrix: makeMatrix(trapX, trapY, 0.008, 0.04, 0, -1.26, 1.0, 1.0, 0.72),
      color: clothColor
    }
  );

  // 1c. Shirt collar band, folded collar lapels, front placket, and 3 buttons
  const colR = isFemale ? 0.052 : 0.060;
  const colY = torsoTopY + 0.010;
  clothItems.push(
    // Standing collar band wrapping cleanly around neck base
    {
      geo: new THREE.CylinderGeometry(colR * 0.96, colR * 1.14, 0.036, desktop ? 14 : 10, 1, false, -Math.PI * 0.86, Math.PI * 1.72),
      matrix: makeMatrix(0, colY, 0.004),
      color: shirtAccent
    },
    // Left and right folded shirt collar points resting cleanly on upper chest
    {
      geo: new THREE.BoxGeometry(0.052, 0.026, 0.008),
      matrix: makeMatrix(-0.040, colY - 0.016, -colR * 0.82, 0.58, 0.34, 0.28),
      color: shirtAccent
    },
    {
      geo: new THREE.BoxGeometry(0.052, 0.026, 0.008),
      matrix: makeMatrix(0.040, colY - 0.016, -colR * 0.82, 0.58, -0.34, -0.28),
      color: shirtAccent
    },
    // Vertical placket strip hugging the center chest contour
    {
      geo: new THREE.BoxGeometry(0.022, 0.30, 0.007),
      matrix: makeMatrix(0, isFemale ? 0.315 : 0.335, isFemale ? -0.095 : -0.106, -0.03, 0, 0),
      color: shirtAccent
    }
  );
  // 3 shirt buttons seated flush on the placket
  const btnYs = isFemale ? [0.430, 0.360, 0.290] : [0.448, 0.380, 0.312];
  const btnZs = isFemale ? [-0.101, -0.102, -0.094] : [-0.111, -0.113, -0.106];
  for (let b = 0; b < 3; b++) {
    clothItems.push({
      geo: new THREE.CylinderGeometry(0.0048, 0.0048, 0.004, desktop ? 8 : 6),
      matrix: makeMatrix(0, btnYs[b], btnZs[b], Math.PI * 0.5, 0, 0),
      color: buttonColor
    });
  }

  // Waistband / belt line cleanly separating shirt hem and trousers
  clothItems.push({
    geo: new THREE.CylinderGeometry(torsoInfo.hipR * 0.96, torsoInfo.hipR * 0.99, 0.032, desktop ? 16 : 10),
    matrix: makeMatrix(0, 0.105, 0, 0, 0, 0, 1.0, 1.0, isFemale ? 0.60 : 0.62),
    color: beltColor
  });

  // 1d. Arms: deltoid caps, tapered bicep capsules, elbow spheres, tapered forearm capsules, shirt cuffs
  const pose = cfg.armPose;
  const deltoidX = isFemale ? 0.138 : 0.172;
  const deltoidRx = isFemale ? 0.032 : 0.042;
  const deltoidRy = isFemale ? 0.044 : 0.052;
  const deltoidRz = isFemale ? 0.038 : 0.045;
  const shoulderWidth = 2 * (deltoidX + deltoidRx);
  const hipWidth = 2 * torsoInfo.hipR;

  const shL = new THREE.Vector3(-deltoidX, shoulderLocalY - 0.015, pose.shL.z);
  const shR = new THREE.Vector3(deltoidX, shoulderLocalY - 0.015, pose.shR.z);
  const limbSegs = desktop ? 8 : 6;
  const capSegs = 2;
  const rBicepTop = isFemale ? 0.036 : 0.044;
  const rElbow = isFemale ? 0.030 : 0.036;
  const rWristCuff = isFemale ? 0.025 : 0.029;
  const wrists = [];

  const sides = [
    { side: -1, sh: shL, el: pose.elL, hd: pose.hdL },
    { side: 1, sh: shR, el: pose.elR, hd: pose.hdR }
  ];
  for (let sIdx = 0; sIdx < sides.length; sIdx++) {
    const ar = sides[sIdx];
    // Deltoid cap
    clothItems.push({
      geo: new THREE.SphereGeometry(1, desktop ? 8 : 6, desktop ? 6 : 5),
      matrix: makeMatrix(ar.sh.x, ar.sh.y + 0.008, ar.sh.z, 0, 0, ar.side * -0.18, deltoidRx, deltoidRy, deltoidRz),
      color: clothColor
    });
    // Tapered bicep capsule
    const bicep = makeLimbSegment(ar.sh, ar.el, rBicepTop, rElbow, limbSegs, capSegs, 0);
    clothItems.push({ geo: bicep.geo, matrix: bicep.matrix, color: clothColor });
    // Elbow sphere
    clothItems.push({
      geo: new THREE.SphereGeometry(rElbow * 1.03, desktop ? 8 : 6, desktop ? 6 : 5),
      matrix: makeMatrix(ar.el.x, ar.el.y, ar.el.z),
      color: shirtShade
    });
    // Tapered forearm capsule (stops at wrist cuff just behind palm)
    const forearm = makeLimbSegment(ar.el, ar.hd, rElbow * 0.98, rWristCuff, limbSegs, capSegs, 0.048);
    clothItems.push({ geo: forearm.geo, matrix: forearm.matrix, color: clothColor });
    // Shirt cuff band around forearm end
    const cuffQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), forearm.unit);
    const cuffPos = forearm.endPos.clone().addScaledVector(forearm.unit, -0.012);
    const cuffM = new THREE.Matrix4().compose(cuffPos, cuffQuat, new THREE.Vector3(1, 1, 1));
    clothItems.push({
      geo: new THREE.CylinderGeometry(rWristCuff * 1.08, rWristCuff * 1.12, 0.036, desktop ? 8 : 6),
      matrix: cuffM,
      color: shirtAccent
    });
    wrists.push({
      side: ar.side,
      cuffEnd: forearm.endPos,
      palmPos: ar.hd,
      dir: forearm.unit
    });
  }

  // 1e. Seated trousers with knee break, ankles, and shoes with sole and heel
  // Counter-rotate lower body by -leanX so thighs rest horizontally on seat and shoes sit flat on the floor
  const lowerCompM = makeMatrix(0, 0, 0, -(cfg.leanX || 0), 0, 0);
  const lowerM = (px, py, pz, rx, ry, rz, sx, sy, sz) =>
    new THREE.Matrix4().multiplyMatrices(lowerCompM, makeMatrix(px, py, pz, rx, ry, rz, sx, sy, sz));
  const lowerLimb = (p0, p1, r0, r1, segs, caps) => {
    const seg = makeLimbSegment(p0, p1, r0, r1, segs, caps, 0);
    seg.matrix.premultiply(lowerCompM);
    return seg;
  };

  // Pelvis trouser seat base
  clothItems.push({
    geo: new THREE.CylinderGeometry(torsoInfo.hipR * 0.97, torsoInfo.hipR * 0.94, 0.095, desktop ? 14 : 10),
    matrix: lowerM(0, 0.042, 0.005, 0, 0, 0, 1.0, 1.0, isFemale ? 0.66 : 0.68),
    color: trouserColor
  });

  const legX = isFemale ? 0.092 : 0.102;
  const kneeZ = -0.355;
  const kneeY = 0.025;
  const ankleY = -0.380;
  const ankleZ = -0.345;
  const shoeFloorY = -0.452; // root y=0.46 -> world y=0.008 (rug surface)
  const trouserShade = tintHex(trouserColor, -10);

  for (let s = -1; s <= 1; s += 2) {
    const xHip = s * legX;
    const xKnee = s * (legX + 0.008);
    const hipPt = new THREE.Vector3(xHip, 0.048, -0.02);
    const kneePt = new THREE.Vector3(xKnee, kneeY, kneeZ);
    const anklePt = new THREE.Vector3(xKnee, ankleY, ankleZ);

    // Thigh (tapered trouser leg resting along seat)
    const thigh = lowerLimb(hipPt, kneePt, isFemale ? 0.068 : 0.074, isFemale ? 0.054 : 0.058, limbSegs, capSegs);
    clothItems.push({ geo: thigh.geo, matrix: thigh.matrix, color: trouserColor });

    // Knee cap + fabric knee break crease
    clothItems.push(
      {
        geo: new THREE.SphereGeometry(isFemale ? 0.054 : 0.058, desktop ? 8 : 6, desktop ? 6 : 5),
        matrix: lowerM(xKnee, kneeY, kneeZ, 0, 0, 0, 0.96, 0.96, 1.04),
        color: trouserColor
      },
      {
        geo: new THREE.BoxGeometry(isFemale ? 0.096 : 0.104, 0.022, 0.034),
        matrix: lowerM(xKnee, kneeY - 0.022, kneeZ - 0.034, 0.42, 0, 0),
        color: trouserShade
      }
    );

    // Lower trouser shin + cuff hem
    const shin = lowerLimb(kneePt, anklePt, isFemale ? 0.051 : 0.055, isFemale ? 0.040 : 0.044, limbSegs, capSegs);
    clothItems.push({ geo: shin.geo, matrix: shin.matrix, color: trouserColor });
    clothItems.push({
      geo: new THREE.CylinderGeometry(isFemale ? 0.043 : 0.047, isFemale ? 0.045 : 0.049, 0.024, desktop ? 8 : 6),
      matrix: lowerM(xKnee, ankleY + 0.012, ankleZ),
      color: trouserShade
    });

    // Ankle / sock bridging trouser hem into shoe collar
    clothItems.push({
      geo: new THREE.CylinderGeometry(0.030, 0.032, 0.052, desktop ? 8 : 6),
      matrix: lowerM(xKnee, ankleY - 0.022, ankleZ),
      color: sockColor
    });

    // Shoe: upper vamp + rounded toe box + sole + raised heel block
    const shoeW = isFemale ? 0.074 : 0.084;
    const shoeLen = isFemale ? 0.195 : 0.215;
    const shoeCenterZ = ankleZ - 0.056;
    clothItems.push(
      // Shoe vamp / quarter upper
      {
        geo: new THREE.BoxGeometry(shoeW, 0.042, shoeLen * 0.72),
        matrix: lowerM(xKnee, shoeFloorY + 0.032, shoeCenterZ + 0.022),
        color: shoeColor
      },
      // Rounded toe box
      {
        geo: new THREE.SphereGeometry(shoeW * 0.5, desktop ? 8 : 6, desktop ? 6 : 5),
        matrix: lowerM(xKnee, shoeFloorY + 0.024, shoeCenterZ - shoeLen * 0.34, 0, 0, 0, 1.0, 0.56, 1.15),
        color: shoeColor
      },
      // Forefoot + midfoot sole
      {
        geo: new THREE.BoxGeometry(shoeW * 1.06, 0.011, shoeLen * 0.74),
        matrix: lowerM(xKnee, shoeFloorY + 0.0055, shoeCenterZ - shoeLen * 0.13),
        color: soleColor
      },
      // Distinct heel block under rear third of shoe
      {
        geo: new THREE.BoxGeometry(shoeW * 0.96, 0.018, shoeLen * 0.28),
        matrix: lowerM(xKnee, shoeFloorY + 0.009, shoeCenterZ + shoeLen * 0.36),
        color: soleColor
      }
    );
  }

  // Optional clipboard for assessor merged into clothMesh (+0 draw calls)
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
  // 2. SINGLE MERGED SKIN MESH (neck, collarbones, wrists, hands + dynamic head & mouth)
  // =========================================================================
  const bodySkinItems = [];
  const headSkinItems = [];
  const mouthSkinItems = [];
  const skinHex = cfg.skinColor;
  const skinShade = tintHex(skinHex, -10);
  const skinSoftShade = tintHex(skinHex, -4);
  const skinDeepShade = tintHex(skinHex, -22);
  const lipUpperHex = isFemale ? 0xb05f63 : 0xb58677;
  const lipLowerHex = isFemale ? 0xc8787b : 0xc69685;
  const mouthCavityHex = 0x2c1315;

  // 2a. Tapered neck extending cleanly from inside collar up into cranium base
  const neckBotY = torsoTopY - 0.025;
  const neckTopY = headPivotY + 0.088 * fScale;
  const neckH = neckTopY - neckBotY;
  const neckCenterY = (neckBotY + neckTopY) * 0.5;
  const neckGeo = new THREE.CylinderGeometry(
    isFemale ? 0.038 : 0.046,
    isFemale ? 0.047 : 0.055,
    neckH,
    desktop ? 12 : 8,
    1
  );
  bodySkinItems.push({
    geo: neckGeo,
    matrix: makeMatrix(0, neckCenterY, 0.012),
    color: skinHex
  });

  // 2b. Subtle collarbone ridges tucked cleanly inside the open shirt V-neck
  const clavY = torsoTopY - 0.004;
  const clavZ = isFemale ? -0.042 : -0.048;
  const clavR = isFemale ? 0.0048 : 0.0056;
  const clavLen = isFemale ? 0.050 : 0.060;
  bodySkinItems.push(
    {
      geo: new THREE.CapsuleGeometry(clavR, clavLen, 1, desktop ? 6 : 5),
      matrix: makeMatrix(-0.030, clavY, clavZ, 0.12, 0.38, 1.48),
      color: skinHex
    },
    {
      geo: new THREE.CapsuleGeometry(clavR, clavLen, 1, desktop ? 6 : 5),
      matrix: makeMatrix(0.030, clavY, clavZ, 0.12, -0.38, -1.48),
      color: skinHex
    },
    {
      geo: new THREE.SphereGeometry(1, 7, 5),
      matrix: makeMatrix(0, clavY - 0.008, clavZ + 0.010, 0, 0, 0, 0.038, 0.024, 0.018),
      color: skinShade
    }
  );

  // 2c. Smooth wrist transitions + anatomical hands (5 fingers desktop; mitten hands phone)
  const handScale = isFemale ? 0.88 : 0.98;
  for (let w = 0; w < wrists.length; w++) {
    const wr = wrists[w];
    const handYaw = -wr.side * 0.12;
    appendWristTransition(bodySkinItems, wr.cuffEnd, wr.palmPos, handYaw, handScale, desktop, skinHex);
    appendHandItems(bodySkinItems, wr.side, wr.palmPos, handYaw, handScale, desktop, skinHex);
  }

  // 2d. Head anatomy in headGroup local coordinates (rotated in place on head gaze updates)
  const headM = (px, py, pz, rx, ry, rz, sx, sy, sz) =>
    makeMatrix(px * fScale, py * fScale, pz * fScale, rx, ry, rz, sx, sy, sz);

  const skullCy = 0.132;
  const chinBottomLocalY = 0.044 * fScale;
  const skullTopLocalY = (skullCy + 0.088) * fScale;
  const headHeight = skullTopLocalY - chinBottomLocalY;

  // Single continuous sculpted head base (smooth cranium, sockets, cheekbones, tapering jaw & chin)
  headSkinItems.push({
    geo: createSculptedHeadGeometry(isFemale, fScale, desktop, skinHex),
    color: skinHex
  });

  // Sculpted nose with nasal bridge/dorsum, rounded tip, subtle wings (alae) and base shadow (NOT a cone)
  const noseItems = [
    // Nasal bridge / dorsum sloping cleanly from nasion between eyes down to tip
    {
      geo: new THREE.CapsuleGeometry((isFemale ? 0.0046 : 0.0055) * fScale, 0.024 * fScale, 1, desktop ? 6 : 4),
      matrix: headM(0, 0.118, -0.0848, 0.32, 0, 0, 0.90, 1.0, 1.24),
      color: skinHex
    },
    // Rounded nasal tip
    {
      geo: new THREE.SphereGeometry(1, desktop ? 6 : 5, desktop ? 5 : 4),
      matrix: headM(0, 0.1035, -0.0925, 0, 0, 0, (isFemale ? 0.0068 : 0.0078) * fScale, 0.0058 * fScale, 0.0072 * fScale),
      color: skinHex
    },
    // Subtle underside columella/nostril shadow beneath nose tip
    {
      geo: new THREE.SphereGeometry(1, 5, 3),
      matrix: headM(0, 0.0998, -0.0875, 0, 0, 0, (isFemale ? 0.0080 : 0.0092) * fScale, 0.0024 * fScale, 0.0048 * fScale),
      color: skinDeepShade
    }
  ];
  for (let s = -1; s <= 1; s += 2) {
    noseItems.push({
      geo: new THREE.SphereGeometry(1, 5, 3),
      matrix: headM(s * (isFemale ? 0.0064 : 0.0074), 0.102, -0.0862, 0, -s * 0.25, 0, 0.0046 * fScale, 0.0042 * fScale, 0.0054 * fScale),
      color: skinShade
    });
  }
  const noseTris = countItemTriangles(noseItems);
  for (let i = 0; i < noseItems.length; i++) headSkinItems.push(noseItems[i]);

  // Separated upper and lower lips (neutral professional expression; lower lip & cavity animate on speech)
  const upperLipItems = [
    {
      geo: new THREE.CapsuleGeometry((isFemale ? 0.0036 : 0.0035) * fScale, 0.0155 * fScale, 1, desktop ? 5 : 4),
      matrix: headM(-0.0074, 0.0786, -0.0786, 0, 0.22, 1.48, 1.0, 1.0, 0.78),
      color: lipUpperHex
    },
    {
      geo: new THREE.CapsuleGeometry((isFemale ? 0.0036 : 0.0035) * fScale, 0.0155 * fScale, 1, desktop ? 5 : 4),
      matrix: headM(0.0074, 0.0786, -0.0786, 0, -0.22, -1.48, 1.0, 1.0, 0.78),
      color: lipUpperHex
    }
  ];
  const lowerLipItems = [
    {
      geo: new THREE.SphereGeometry(1, desktop ? 6 : 5, desktop ? 4 : 3),
      matrix: makeMatrix(0, mouthLocalY, mouthLocalZ - 0.0008 * fScale, 0, 0, 0, 0.0152 * fScale, 0.0065 * fScale, 0.0048 * fScale),
      color: mouthCavityHex
    },
    {
      geo: new THREE.CapsuleGeometry((isFemale ? 0.0041 : 0.0039) * fScale, 0.0185 * fScale, 1, desktop ? 5 : 4),
      matrix: makeMatrix(0, mouthLocalY - 0.0045 * fScale, mouthLocalZ - 0.0040 * fScale, 0, 0, Math.PI * 0.5, 1.0, 0.88, 0.80),
      color: lipLowerHex
    }
  ];
  const lipsTris = countItemTriangles(upperLipItems) + countItemTriangles(lowerLipItems);
  for (let i = 0; i < upperLipItems.length; i++) headSkinItems.push(upperLipItems[i]);
  for (let i = 0; i < lowerLipItems.length; i++) mouthSkinItems.push(lowerLipItems[i]);

  // Subtle lower eyelid rims (and static upper lid fold on phone tier) framing eye sockets
  const eyeX = 0.0275 * fScale;
  const eyeY = 0.128 * fScale;
  const eyeZ = -0.0685 * fScale;
  for (let s = -1; s <= 1; s += 2) {
    headSkinItems.push({
      geo: new THREE.CapsuleGeometry(0.0018 * fScale, 0.0140 * fScale, 1, 4),
      matrix: makeMatrix(s * eyeX, eyeY - 0.0086 * fScale, eyeZ - 0.0052 * fScale, 0, -s * 0.14, Math.PI * 0.5 + s * 0.05, 1.0, 1.0, 0.65),
      color: skinSoftShade
    });
    if (!desktop) {
      // Subtle static inclined upper eyelid on mobile where animated blink is disabled
      headSkinItems.push({
        geo: new THREE.SphereGeometry(0.0120 * fScale, 7, 3, 0, Math.PI * 2, 0, Math.PI * 0.48),
        matrix: makeMatrix(s * eyeX, eyeY + 0.0005 * fScale, eyeZ, EYELID_OPEN_X, 0, s * 0.07, 1.08, 0.96, 0.94),
        color: skinShade
      });
    }
  }

  // Two flat ears tucked tightly against the cranium
  const earItems = [];
  const earX = isFemale ? 0.072 : 0.076;
  for (let s = -1; s <= 1; s += 2) {
    earItems.push(
      // Flat outer helix shell hugging the temporal skull
      {
        geo: new THREE.SphereGeometry(1, desktop ? 6 : 5, desktop ? 4 : 3),
        matrix: headM(s * earX, 0.121, 0.008, 0.06, s * 0.16, 0, 0.0046 * fScale, 0.0175 * fScale, 0.0110 * fScale),
        color: skinHex
      },
      // Soft recessed inner concha hollow
      {
        geo: new THREE.SphereGeometry(1, 5, 3),
        matrix: headM(s * (earX + 0.0014), 0.120, 0.006, 0.06, s * 0.16, 0, 0.0026 * fScale, 0.0112 * fScale, 0.0068 * fScale),
        color: skinDeepShade
      }
    );
    if (desktop) {
      // Soft earlobe
      earItems.push({
        geo: new THREE.SphereGeometry(1, 4, 3),
        matrix: headM(s * (earX - 0.001), 0.105, 0.005, 0, s * 0.12, 0, 0.0040 * fScale, 0.0056 * fScale, 0.0052 * fScale),
        color: skinHex
      });
    }
  }
  const earsTris = countItemTriangles(earItems);
  for (let i = 0; i < earItems.length; i++) headSkinItems.push(earItems[i]);

  const skinRig = mergeAvatarSkinGeometry(bodySkinItems, headSkinItems, mouthSkinItems, headPivotY);
  skinRig.lastRx = NaN;
  skinRig.lastRy = NaN;
  skinRig.lastRz = NaN;
  skinRig.lastMs = NaN;
  skinRig.lastDrop = NaN;
  ownedGeos.push(skinRig.geo);
  const skinMesh = new THREE.Mesh(skinRig.geo, skinMat);
  skinMesh.name = cfg.name + '_skin';
  skinMesh.castShadow = shadows;
  skinMesh.receiveShadow = shadows;
  torsoGroup.add(skinMesh);

  // =========================================================================
  // 3. HAIR MESH (3 layers desktop: cap, side volume, sculpted top/fringe; 2 layers phone)
  //    + natural forehead hairline contour (no helmet edge) + sculpted thin eyebrows
  //    Female variant adds shoulder-length back drape mesh (same hairMat)
  // =========================================================================
  const hairItems = [];
  const hairBaseHex = cfg.hairColor;
  const hairDeepHex = tintHex(hairBaseHex, -14);
  const hairRootHex = tintHex(hairBaseHex, -9);
  const hairLightHex = tintHex(hairBaseHex, 10);
  const browHex = tintHex(hairBaseHex, -14);
  const hM = (px, py, pz, rx, ry, rz, sx, sy, sz) =>
    makeMatrix(px * fScale, py * fScale, pz * fScale, rx, ry, rz, sx, sy, sz);

  // Layer 1: Sculpted crown hair cap with contoured forehead hairline & root shading (zero helmet seam)
  const capGeo = createSculptedHairCapGeometry(isFemale, fScale, desktop, hairBaseHex);
  const hairlineTris = countItemTriangles([{ geo: capGeo }]);
  hairItems.push({
    geo: capGeo,
    color: hairBaseHex
  });
  const hairTopLocalY = (0.145 + 0.087) * fScale;

  // Layer 2: Organic side volume & back nape (hugging head cleanly — never detached earmuffs)
  if (isFemale) {
    for (let s = -1; s <= 1; s += 2) {
      hairItems.push(
        {
          geo: new THREE.SphereGeometry(1, desktop ? 8 : 6, desktop ? 6 : 5),
          matrix: hM(s * 0.063, 0.130, 0.018, 0.04, 0, -s * 0.05, 0.017 * fScale, 0.054 * fScale, 0.054 * fScale),
          color: hairDeepHex
        },
        {
          geo: new THREE.CapsuleGeometry(0.0145 * fScale, 0.118 * fScale, 2, desktop ? 7 : 5),
          matrix: hM(s * 0.063, 0.036, 0.032, 0.08, 0, -s * 0.03, 0.78, 1.0, 1.12),
          color: hairBaseHex
        }
      );
    }
    hairItems.push({
      geo: new THREE.SphereGeometry(1, desktop ? 10 : 7, desktop ? 7 : 5),
      matrix: hM(0, 0.122, 0.052, 0.10, 0, 0, 0.072 * fScale, 0.058 * fScale, 0.044 * fScale),
      color: hairDeepHex
    });
  } else {
    for (let s = -1; s <= 1; s += 2) {
      // Sleek temporal & parietal hair hugging closely above the ears
      hairItems.push(
        {
          geo: new THREE.SphereGeometry(1, desktop ? 8 : 6, desktop ? 6 : 5),
          matrix: hM(s * 0.065, 0.145, 0.014, 0.06, 0, -s * 0.05, 0.015 * fScale, 0.038 * fScale, 0.050 * fScale),
          color: hairDeepHex
        },
        // Neat tapered sideburn tucked in front of ear
        {
          geo: new THREE.CapsuleGeometry(0.0050 * fScale, 0.020 * fScale, 1, 5),
          matrix: hM(s * 0.070, 0.126, -0.003, 0.06, 0, 0, 0.50, 1.0, 1.05),
          color: hairDeepHex
        }
      );
    }
    // Smooth tapered back-of-head occiput & nape volume
    hairItems.push({
      geo: new THREE.SphereGeometry(1, desktop ? 10 : 7, desktop ? 7 : 5),
      matrix: hM(0, 0.116, 0.056, 0.10, 0, 0, 0.071 * fScale, 0.048 * fScale, 0.040 * fScale),
      color: hairDeepHex
    });
  }

  // Layer 3: Sculpted top/fringe sweep sitting cleanly ABOVE the hairline (desktop only; phone keeps 2 layers)
  if (desktop) {
    if (isFemale) {
      hairItems.push(
        {
          geo: new THREE.SphereGeometry(1, 10, 7),
          matrix: hM(-0.016, 0.194, -0.018, 0.24, 0.20, 0.12, 0.052 * fScale, 0.023 * fScale, 0.046 * fScale),
          color: hairLightHex
        },
        {
          geo: new THREE.SphereGeometry(1, 8, 6),
          matrix: hM(0.026, 0.192, -0.022, 0.22, -0.22, -0.12, 0.044 * fScale, 0.021 * fScale, 0.042 * fScale),
          color: hairBaseHex
        }
      );
    } else {
      // Smooth contoured side-parted male top volume blended cleanly into crown & hairline
      hairItems.push(
        {
          geo: new THREE.SphereGeometry(1, 10, 7),
          matrix: hM(-0.010, 0.198, -0.022, 0.22, 0.14, 0.08, 0.058 * fScale, 0.021 * fScale, 0.044 * fScale),
          color: hairLightHex
        },
        {
          geo: new THREE.SphereGeometry(1, 8, 6),
          matrix: hM(0.032, 0.192, -0.026, 0.20, -0.18, -0.10, 0.038 * fScale, 0.018 * fScale, 0.036 * fScale),
          color: hairBaseHex
        }
      );
    }
  }

  // Sculpted thin eyebrows (2 gently arched segments per brow hugging the brow ridge — calm, neutral professional)
  const browItems = [];
  const browR = (isFemale ? 0.0019 : 0.0026) * fScale;
  for (let s = -1; s <= 1; s += 2) {
    // Inner/medial brow body
    browItems.push({
      geo: new THREE.CapsuleGeometry(browR, 0.0145 * fScale, 1, 4),
      matrix: headM(s * 0.020, 0.1450, -0.0815, 0, -s * 0.24, Math.PI * 0.5 + s * (isFemale ? 0.08 : 0.04), 1.0, 1.0, 0.65),
      color: browHex
    });
    // Outer/lateral brow tail tapering gently along temple curve
    browItems.push({
      geo: new THREE.CapsuleGeometry(browR * 0.80, 0.0125 * fScale, 1, 4),
      matrix: headM(s * 0.0345, 0.1452, -0.0755, 0, -s * 0.56, Math.PI * 0.5 - s * (isFemale ? 0.04 : 0.03), 1.0, 1.0, 0.65),
      color: browHex
    });
  }
  const eyebrowsTris = countItemTriangles(browItems);
  for (let i = 0; i < browItems.length; i++) hairItems.push(browItems[i]);

  const hairGeo = mergeGeometries(hairItems, true);
  ownedGeos.push(hairGeo);
  const hairMesh = new THREE.Mesh(hairGeo, hairMat);
  hairMesh.name = cfg.name + '_hair';
  hairMesh.castShadow = shadows;
  headGroup.add(hairMesh);

  // Female shoulder-length back hair volume (separate mesh on headGroup, stays clear of chair backrest)
  if (isFemale) {
    const drapeItems = [
      {
        geo: new THREE.SphereGeometry(1, desktop ? 10 : 8, desktop ? 8 : 6),
        matrix: hM(0, 0.062, 0.048, 0.08, 0, 0, 0.074 * fScale, 0.098 * fScale, 0.044 * fScale),
        color: hairDeepHex
      },
      {
        geo: new THREE.CapsuleGeometry(0.044 * fScale, 0.078 * fScale, 2, desktop ? 8 : 6),
        matrix: hM(0, 0.006, 0.054, 0.10, 0, 0, 1.12, 1.0, 0.54),
        color: hairBaseHex
      }
    ];
    const drapeGeo = mergeGeometries(drapeItems, true);
    ownedGeos.push(drapeGeo);
    const drapeMesh = new THREE.Mesh(drapeGeo, hairMat);
    drapeMesh.name = 'hair_drape';
    drapeMesh.castShadow = shadows;
    headGroup.add(drapeMesh);
  }

  // =========================================================================
  // 4. EYES (concentric sclera + iris + pupil spherical shells; inclined upper eyelids on desktop)
  // =========================================================================
  const eyesGroup = new THREE.Group();
  eyesGroup.position.set(0, eyeY, 0);
  eyesGroup.rotation.order = 'YXZ';
  headGroup.add(eyesGroup);

  const eyeItems = [];
  const scleraR = 0.0108 * fScale;
  const irisHex = cfg.irisColor || 0x4b3b2c;

  for (let s = -1; s <= 1; s += 2) {
    const ex = s * eyeX;
    // Concentric sclera eyeball seated inside orbital socket
    eyeItems.push({
      geo: new THREE.SphereGeometry(scleraR, desktop ? 10 : 7, desktop ? 7 : 5),
      matrix: makeMatrix(ex, 0, eyeZ, 0, 0, 0, 1.06, 0.94, 0.92),
      color: 0xf3f0ea
    });
    // Concentric iris spherical cap (pole rotated -PI/2 around X to face straight -Z)
    eyeItems.push({
      geo: new THREE.SphereGeometry(scleraR * 1.032, desktop ? 10 : 7, desktop ? 3 : 2, 0, Math.PI * 2, 0, 0.56),
      matrix: makeMatrix(ex, 0, eyeZ, -Math.PI * 0.5, 0, 0, 1.06, 0.94, 0.92),
      color: irisHex
    });
    // Concentric pupil spherical cap
    eyeItems.push({
      geo: new THREE.SphereGeometry(scleraR * 1.055, desktop ? 8 : 6, 2, 0, Math.PI * 2, 0, 0.27),
      matrix: makeMatrix(ex, 0, eyeZ, -Math.PI * 0.5, 0, 0, 1.06, 0.94, 0.92),
      color: 0x101114
    });
  }
  const eyesGeo = mergeGeometries(eyeItems, true);
  ownedGeos.push(eyesGeo);
  const eyesMesh = new THREE.Mesh(eyesGeo, eyeMat);
  eyesMesh.name = cfg.name + '_eyes';
  eyesGroup.add(eyesMesh);

  let eyelidPivot = null;
  if (desktop) {
    eyelidPivot = new THREE.Group();
    eyelidPivot.name = cfg.name + '_eyelids_pivot';
    eyelidPivot.position.set(0, 0, eyeZ);
    eyelidPivot.rotation.x = EYELID_OPEN_X;
    eyesGroup.add(eyelidPivot);

    const lidItems = [];
    const lidR = 0.0122 * fScale;
    const lidSkinHex = tintHex(skinHex, -12);
    const lashHex = tintHex(hairBaseHex, -22);
    for (let s = -1; s <= 1; s += 2) {
      // Upper eyelid cap with gentle natural lateral inclination (outer corner lifted slightly)
      lidItems.push({
        geo: new THREE.SphereGeometry(lidR, 8, 4, 0, Math.PI * 2, 0, Math.PI * 0.52),
        matrix: makeMatrix(s * eyeX, 0, 0, 0, 0, s * 0.07, 1.10, 0.98, 0.94),
        color: lidSkinHex
      });
      // Thin dark upper lashline strip along lower edge of upper eyelid
      lidItems.push({
        geo: new THREE.SphereGeometry(lidR * 1.015, 8, 1, 0, Math.PI * 2, Math.PI * 0.47, Math.PI * 0.07),
        matrix: makeMatrix(s * eyeX, 0, 0, 0, 0, s * 0.07, 1.10, 0.98, 0.94),
        color: lashHex
      });
    }
    const lidGeo = mergeGeometries(lidItems, true);
    ownedGeos.push(lidGeo);
    const eyelidsMesh = new THREE.Mesh(lidGeo, lidMat);
    eyelidsMesh.name = cfg.name + '_eyelids';
    eyelidPivot.add(eyelidsMesh);
  }

  // Named scene anchors for identifiable facial features (carrying measured geometry triangle counts)
  const addFaceFeatureAnchor = (suffix, px, py, pz, tris) => {
    const node = new THREE.Object3D();
    node.name = cfg.name + '_' + suffix;
    node.position.set(px * fScale, py * fScale, pz * fScale);
    node.userData = { feature: suffix, triangles: tris };
    headGroup.add(node);
  };
  addFaceFeatureAnchor('face_eyebrows', 0, 0.145, -0.079, eyebrowsTris);
  addFaceFeatureAnchor('face_nose', 0, 0.108, -0.088, noseTris);
  addFaceFeatureAnchor('face_lips', 0, 0.075, -0.076, lipsTris);
  addFaceFeatureAnchor('face_ears', 0, 0.120, 0.008, earsTris);
  addFaceFeatureAnchor('hairline', 0, 0.172, -0.066, hairlineTris);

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
    jaw: null,
    torso: torsoGroup,
    skinRig,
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

  updateAvatarSkinPose(root.userData, true);
  return root;
}

function disposeAvatar(avatarRoot) {
  if (!avatarRoot || !avatarRoot.userData) return;
  const ud = avatarRoot.userData;
  if (ud.glbRig && ud.glbRig.mixer) {
    try {
      ud.glbRig.mixer.stopAllAction();
      if (ud.glbRig.scene) ud.glbRig.mixer.uncacheRoot(ud.glbRig.scene);
    } catch (e) {}
  }
  if (ud.glbRig && Array.isArray(ud.glbRig.meshes)) {
    for (let i = 0; i < ud.glbRig.meshes.length; i++) {
      const m = ud.glbRig.meshes[i];
      if (m && m.skeleton && typeof m.skeleton.dispose === 'function') {
        try { m.skeleton.dispose(); } catch (e) {}
      }
    }
  }
  const geos = ud.ownedGeos || [];
  const mats = ud.ownedMats || [];
  if (ud.skeleton && typeof ud.skeleton.dispose === 'function') {
    try { ud.skeleton.dispose(); } catch (e) {}
  }
  for (let i = 0; i < geos.length; i++) {
    try { geos[i].dispose(); } catch (e) {}
  }
  for (let i = 0; i < mats.length; i++) {
    try { mats[i].dispose(); } catch (e) {}
  }
}

function disposeObjectResources(obj) {
  if (!obj) return;
  const geos = new Set();
  const mats = new Set();
  obj.traverse(node => {
    if (node.geometry) geos.add(node.geometry);
    if (node.skeleton && typeof node.skeleton.dispose === 'function') {
      try { node.skeleton.dispose(); } catch (e) {}
    }
    if (node.material) {
      if (Array.isArray(node.material)) {
        for (let i = 0; i < node.material.length; i++) mats.add(node.material[i]);
      } else {
        mats.add(node.material);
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

function fetchGlbArrayBuffer(url) {
  let cached = glbBufferCache.get(url);
  if (cached) return cached;
  cached = fetch(url, { credentials: 'same-origin' }).then(resp => {
    if (!resp.ok) {
      throw new Error('HTTP ' + resp.status);
    }
    return resp.arrayBuffer();
  }).catch(err => {
    if (glbBufferCache.get(url) === cached) {
      glbBufferCache.delete(url);
    }
    throw err;
  });
  glbBufferCache.set(url, cached);
  return cached;
}

function applyGlbAvatarPose(ud) {
  const rig = ud && ud.glbRig;
  if (!rig) return;
  if (rig.neckBone && rig.neckRestQuat) {
    _eGlbBone.set(-ud.pitch * GLB_NECK_SHARE, ud.yaw * GLB_NECK_SHARE, -ud.roll * GLB_NECK_SHARE, 'YXZ');
    _qGlbBone.setFromEuler(_eGlbBone);
    rig.neckBone.quaternion.copy(rig.neckRestQuat).multiply(_qGlbBone);
  }
  if (rig.headBone && rig.headRestQuat) {
    _eGlbBone.set(-ud.pitch * GLB_HEAD_SHARE, ud.yaw * GLB_HEAD_SHARE, -ud.roll * GLB_HEAD_SHARE, 'YXZ');
    _qGlbBone.setFromEuler(_eGlbBone);
    rig.headBone.quaternion.copy(rig.headRestQuat).multiply(_qGlbBone);
  }
  if (rig.jawBone && rig.jawRestQuat) {
    _eGlbBone.set(ud.mouthOpen * GLB_JAW_OPEN_RAD, 0, 0, 'XYZ');
    _qGlbBone.setFromEuler(_eGlbBone);
    rig.jawBone.quaternion.copy(rig.jawRestQuat).multiply(_qGlbBone);
  }
  if (rig.lidBones && rig.lidBones.length > 0) {
    const drop = (ud.blink || 0) * 0.008;
    for (let i = 0; i < rig.lidBones.length; i++) {
      const entry = rig.lidBones[i];
      entry.bone.position.y = entry.restY - drop;
    }
  }
}

function attachGlbToAvatar(role, gltf, url, mobile) {
  if (role !== 'examiner' && role !== 'partner') {
    disposeObjectResources(gltf && gltf.scene);
    return false;
  }
  const avatarRoot = avatarMap[role];
  if (!avatarRoot || !avatarRoot.userData || !avatarRoot.userData.torso) {
    disposeObjectResources(gltf.scene);
    return false;
  }

  // Keep GEO-body* and CLOTH-* meshes; strip stray widget meshes (e.g. Rigify's Icosphere)
  const strayMeshes = [];
  const keptMeshes = [];
  let bodyMesh = null;
  gltf.scene.traverse(node => {
    if (!node || !node.isMesh) return;
    const nm = typeof node.name === 'string' ? node.name : '';
    if (nm.indexOf('GEO-body') === 0) {
      if (!bodyMesh) {
        bodyMesh = node;
        keptMeshes.push(node);
      } else {
        strayMeshes.push(node);
      }
    } else if (nm.indexOf('CLOTH-') === 0) {
      keptMeshes.push(node);
    } else {
      strayMeshes.push(node);
    }
  });
  for (let i = 0; i < strayMeshes.length; i++) {
    const m = strayMeshes[i];
    if (m.parent) m.parent.remove(m);
    disposeObjectResources(m);
  }
  if (!bodyMesh) {
    disposeObjectResources(gltf.scene);
    return false;
  }

  // Play the single-frame seated animation at t=0 and pause it so the avatar loads seated (1.26 m)
  let mixer = null;
  let action = null;
  if (Array.isArray(gltf.animations) && gltf.animations.length > 0) {
    mixer = new THREE.AnimationMixer(gltf.scene);
    action = mixer.clipAction(gltf.animations[0]);
    action.reset();
    action.play();
    action.time = 0;
    action.paused = true;
    mixer.update(0);
  }
  gltf.scene.updateMatrixWorld(true);

  // Restore canonical Rigify bone names (GLTFLoader strips dots via PropertyBinding.sanitizeNodeName)
  // after mixer.update(0) has applied the seated pose.
  for (let i = 0; i < GLB_CANONICAL_BONE_NAMES.length; i++) {
    const pair = GLB_CANONICAL_BONE_NAMES[i];
    const b = gltf.scene.getObjectByName(pair[0]);
    if (b && b.isBone) b.name = pair[1];
  }

  const neckBone = gltf.scene.getObjectByName('DEF-spine.005') || null;
  const headBone = gltf.scene.getObjectByName('DEF-spine.006') || null;
  const jawBone = gltf.scene.getObjectByName('DEF-jaw') || null;

  // The Blender seat pose leaves the lowest skinned vertex ~0.49 m above the model origin
  // (the calves fold up), so the avatar would hover at desk height and read as a giant
  // standing behind the table. Measure the real skinned floor and drop the model onto it.
  try {
    let minY = Infinity;
    const tmpVec = new THREE.Vector3();
    gltf.scene.traverse(node => {
      if (!node.isSkinnedMesh || !node.geometry || !node.skeleton) return;
      node.skeleton.update();
      node.updateWorldMatrix(true, false);
      const pos = node.geometry.attributes.position;
      const step = Math.max(1, Math.floor(pos.count / 400));
      for (let i = 0; i < pos.count; i += step) {
        tmpVec.fromBufferAttribute(pos, i);
        node.applyBoneTransform(i, tmpVec);
        tmpVec.applyMatrix4(node.matrixWorld);
        if (tmpVec.y < minY) minY = tmpVec.y;
      }
    });
    if (isFinite(minY) && Math.abs(minY) > 0.02) {
      gltf.scene.position.y -= minY;
      gltf.scene.updateMatrixWorld(true);
    }
  } catch (e) {
    // Measurement is best-effort: a failure must not stop the avatar from mounting.
  }

  // Rigify deform-only exports leave face bones directly under `rig`; reparent them
  // onto `DEF-spine.006` (and chin/lower lip onto `DEF-jaw`) preserving world transforms
  // so head turns move the whole face cleanly without tearing.
  if (headBone) {
    const faceBones = [];
    gltf.scene.traverse(node => {
      if (!node || !node.isBone || node === headBone || node === neckBone) return;
      if (node.parent && node.parent !== headBone && node.parent !== jawBone && GLB_FACE_BONE_RE.test(node.name || '')) {
        faceBones.push(node);
      }
    });
    for (let i = 0; i < faceBones.length; i++) {
      headBone.attach(faceBones[i]);
    }
    gltf.scene.updateMatrixWorld(true);
    if (jawBone) {
      const jawChildren = [];
      for (let i = 0; i < faceBones.length; i++) {
        const b = faceBones[i];
        if (b !== jawBone && GLB_JAW_CHILD_RE.test(b.name || '')) {
          jawChildren.push(b);
        }
      }
      for (let i = 0; i < jawChildren.length; i++) {
        jawBone.attach(jawChildren[i]);
      }
      gltf.scene.updateMatrixWorld(true);
    }
  }

  const neckRestQuat = neckBone ? neckBone.quaternion.clone() : null;
  const headRestQuat = headBone ? headBone.quaternion.clone() : null;
  const jawRestQuat = jawBone ? jawBone.quaternion.clone() : null;
  const lidBones = [];
  if (!mobile && headBone) {
    headBone.traverse(node => {
      if (node && node.isBone && GLB_LID_TOP_RE.test(node.name || '')) {
        lidBones.push({ bone: node, restY: node.position.y });
      }
    });
  }

  const shadows = !mobile;
  for (let k = 0; k < keptMeshes.length; k++) {
    const km = keptMeshes[k];
    const isCloth = typeof km.name === 'string' && km.name.indexOf('CLOTH-') === 0;
    km.castShadow = shadows;
    km.receiveShadow = shadows;
    const mats = Array.isArray(km.material) ? km.material : (km.material ? [km.material] : []);
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      if (m && (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) {
        m.envMapIntensity = mobile ? 0.45 : 0.55;
        m.side = isCloth ? THREE.DoubleSide : THREE.FrontSide;
        m.needsUpdate = true;
      }
    }
  }

  gltf.scene.scale.set(1, 1, 1);
  gltf.scene.updateMatrixWorld(true);
  for (let k = 0; k < keptMeshes.length; k++) {
    const km = keptMeshes[k];
    if (km.skeleton) km.skeleton.update();
    km.computeBoundingBox();
    km.computeBoundingSphere();
  }
  const seatedHeight = bodyMesh.boundingBox
    ? Math.round((bodyMesh.boundingBox.max.y - bodyMesh.boundingBox.min.y) * 10000) / 10000
    : 0;

  const glbRoot = new THREE.Group();
  glbRoot.name = role + '_glb_root';
  glbRoot.scale.set(1, 1, 1);
  glbRoot.rotation.y = Math.PI;
  glbRoot.position.set(0, GLB_SEAT_OFFSET_Y, 0);
  glbRoot.add(gltf.scene);

  const ud = avatarRoot.userData;
  const prevMeshes = [];
  avatarRoot.traverse(node => {
    if (node && node.isMesh) prevMeshes.push(node);
  });
  for (let i = 0; i < prevMeshes.length; i++) {
    const m = prevMeshes[i];
    if (m.parent) m.parent.remove(m);
  }
  if (ud.eyelidPivot && ud.eyelidPivot.parent) {
    ud.eyelidPivot.parent.remove(ud.eyelidPivot);
  }
  if (ud.eyes && ud.eyes.parent) {
    ud.eyes.parent.remove(ud.eyes);
  }
  disposeAvatar(avatarRoot);

  const ownedGeos = [];
  const ownedMats = [];
  const seenGeos = new Set();
  const seenMats = new Set();
  gltf.scene.traverse(node => {
    if (node.geometry && !seenGeos.has(node.geometry)) {
      seenGeos.add(node.geometry);
      ownedGeos.push(node.geometry);
    }
    if (node.material) {
      const arr = Array.isArray(node.material) ? node.material : [node.material];
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] && !seenMats.has(arr[i])) {
          seenMats.add(arr[i]);
          ownedMats.push(arr[i]);
        }
      }
    }
  });

  // Keep GLB seated upright at 1.0 scale so thighs rest on the seat and feet touch the floor
  avatarRoot.scale.set(1, 1, 1);
  ud.torso.rotation.x = 0;
  ud.torso.add(glbRoot);
  ud.skinRig = null;
  ud.eyes = null;
  ud.eyelidPivot = null;
  ud.jaw = jawBone;
  ud.skeleton = bodyMesh.skeleton || null;
  ud.ownedGeos = ownedGeos;
  ud.ownedMats = ownedMats;
  ud.glbRig = {
    root: glbRoot,
    scene: gltf.scene,
    mesh: bodyMesh,
    meshes: keptMeshes,
    mixer,
    action,
    neckBone,
    headBone,
    jawBone,
    neckRestQuat,
    headRestQuat,
    jawRestQuat,
    lidBones,
    url,
    seatedHeight
  };

  applyGlbAvatarPose(ud);
  scene.updateMatrixWorld(true);
  for (let k = 0; k < keptMeshes.length; k++) {
    const km = keptMeshes[k];
    if (km.skeleton) {
      km.skeleton.update();
      km.computeBoundingBox();
      km.computeBoundingSphere();
    }
  }
  castShadowDirty = true;
  if (mounted && !lightboxOpen) {
    renderOnce(0);
    syncLoop();
  }
  return true;
}

function loadAvatarGlbForRole(role, sex, mobile) {
  if (role !== 'examiner' && role !== 'partner') return;
  if (!mounted || !scene) return;
  const normSex = normalizeSex(sex);
  const tier = mobile ? 'phone' : 'desktop';
  const url = AVATAR_BASE_PATH + normSex + '_' + tier + '.glb';
  const mountSeq = avatarGlbLoadSeq;
  const myRoleSeq = ++glbRoleSeq[role];
  glbRoleStatus[role] = { state: 'loading', url, error: null };

  if (!gltfLoader) {
    gltfLoader = new GLTFLoader();
  }

  fetchGlbArrayBuffer(url)
    .then(buf => new Promise((resolve, reject) => {
      try {
        gltfLoader.parse(buf.slice(0), AVATAR_BASE_PATH, resolve, reject);
      } catch (e) {
        reject(e);
      }
    }))
    .then(gltf => {
      if (
        !mounted ||
        !scene ||
        mountSeq !== avatarGlbLoadSeq ||
        myRoleSeq !== glbRoleSeq[role] ||
        !avatarMap[role] ||
        (avatarMap[role].userData && avatarMap[role].userData.sex !== normSex)
      ) {
        disposeObjectResources(gltf && gltf.scene);
        return;
      }
      const ok = attachGlbToAvatar(role, gltf, url, mobile);
      if (ok) {
        glbRoleStatus[role] = { state: 'ready', url, error: null };
      } else {
        glbRoleStatus[role] = { state: 'failed', url, error: 'missing_geo_body' };
      }
    })
    .catch(err => {
      if (mountSeq === avatarGlbLoadSeq && myRoleSeq === glbRoleSeq[role]) {
        glbRoleStatus[role] = {
          state: 'failed',
          url,
          error: String((err && err.message) || err || 'load_failed')
        };
      }
    });
}

function startAvatarGlbLoads(mobile) {
  if (!mounted || !scene) return;
  loadAvatarGlbForRole('examiner', castState.examiner.sex, mobile);
  loadAvatarGlbForRole('partner', castState.partner.sex, mobile);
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

  const skinHex = 0xdab69b;
  const clothHex = 0x3b4d63;
  const cuffHex = tintHex(clothHex, 16);

  const skinMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.58,
    metalness: 0.0,
    sheen: 0.10,
    sheenRoughness: 0.82,
    sheenColor: new THREE.Color(0xffe6d4)
  });
  const clothMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.84,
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
    const up = makeLimbSegment(a.sh, a.el, 0.042, 0.035, limbSegs, capSegs, 0);
    clothItems.push({ geo: up.geo, matrix: up.matrix, color: clothHex });
    clothItems.push({
      geo: new THREE.SphereGeometry(0.036, desktop ? 8 : 6, desktop ? 6 : 5),
      matrix: makeMatrix(a.el.x, a.el.y, a.el.z),
      color: tintHex(clothHex, -10)
    });
    const lo = makeLimbSegment(a.el, wristTarget, 0.034, 0.027, limbSegs, capSegs, 0.030);
    clothItems.push({ geo: lo.geo, matrix: lo.matrix, color: clothHex });
    const cuffQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), lo.unit);
    const cuffPos = lo.endPos.clone().addScaledVector(lo.unit, -0.010);
    clothItems.push({
      geo: new THREE.CylinderGeometry(0.0295, 0.0305, 0.034, desktop ? 10 : 7),
      matrix: new THREE.Matrix4().compose(cuffPos, cuffQuat, new THREE.Vector3(1, 1, 1)),
      color: cuffHex
    });

    // Smooth wrist transition (no step) + sculpted palm
    appendWristTransition(palmSkinItems, lo.endPos, a.hd, handYaw, handScale, desktop, skinHex);
    const handParts = buildHandPartLists(a.side, a.hd, handYaw, handScale, desktop, skinHex, true);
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
    { name: 'chair_partner', x: -0.86, z: 0.34, rotY: -0.66 },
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
      skinColor: 0xd8b49a,
      clothColor: 0x2f3d56,
      clothPalette: { male: 0x2f3d56, female: 0x513f56 },
      hairColor: 0x524b46,
      irisColor: 0x475e70,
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
      pos: [-0.86, 0.46, 0.34],
      rotY: -0.66,
      leanX: -0.05,
      skinColor: 0xdfbda5,
      clothColor: 0x6b7350,
      clothPalette: { male: 0x6b7350, female: 0x7a5b6b },
      hairColor: 0x4b3525,
      irisColor: 0x573f2c,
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
      skinColor: 0xcfa88d,
      clothColor: 0x545960,
      hairColor: 0x3b312a,
      irisColor: 0x3f453b,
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
      if (dt > 0) {
        const tau = targetOpen > ud.mouthOpen ? MOUTH_ATTACK_S : MOUTH_RELEASE_S;
        ud.mouthOpen += (targetOpen - ud.mouthOpen) * Math.min(1, dt / tau);
        if (ud.mouthOpen < 0.001 && targetOpen === 0) ud.mouthOpen = 0;
      }
      ud.mouth.scale.y = MOUTH_BASE_SCALE + ud.mouthOpen * MOUTH_SCALE_GAIN;
      ud.mouth.position.y = ud.mouthBaseY - ud.mouthOpen * MOUTH_DROP_Y;
      if (ud.jaw && !ud.glbRig) {
        ud.jaw.rotation.x = -ud.mouthOpen * 0.14;
      }
      if (ud.mouthOpen > 0.001 || targetOpen > 0) {
        settled = false;
      }
    }

    // 4. Blink animation (desktop only, disabled on phone and in reduced motion)
    if (ud.blinkEnabled && (ud.eyelidPivot || ud.glbRig)) {
      if (calm) {
        ud.blink = 0;
        ud.blinkPhase = 'open';
        ud.blinkElapsed = 0;
        if (ud.eyelidPivot) ud.eyelidPivot.rotation.x = EYELID_OPEN_X;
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
        if (ud.eyelidPivot) {
          ud.eyelidPivot.rotation.x = EYELID_OPEN_X + (EYELID_CLOSED_X - EYELID_OPEN_X) * ud.blink;
        }
      }
    }

    // 5. Sync merged skin mesh head/mouth vertices (procedural) or GLB skeleton bones
    updateAvatarSkinPose(ud, false);
    if (ud.glbRig) {
      applyGlbAvatarPose(ud);
    }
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
  avatarGlbLoadSeq++;
  glbRoleSeq.examiner = 0;
  glbRoleSeq.partner = 0;
  glbRoleStatus.examiner = { state: 'idle', url: '', error: null };
  glbRoleStatus.partner = { state: 'idle', url: '', error: null };
  glbBufferCache.clear();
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

  // Render first untextured frame synchronously (< 400 ms), then stream CC0 PBR, HDRI & GLB avatars after paint
  renderOnce(0);
  syncLoop();
  const mountSeq = envLoadSeq;
  const glbMountSeq = ++avatarGlbLoadSeq;
  setTimeout(() => {
    if (mounted && envLoadSeq === mountSeq) startEnvLoad(mobile);
    if (mounted && avatarGlbLoadSeq === glbMountSeq) startAvatarGlbLoads(mobile);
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
    if (newUd.mouth) {
      newUd.mouth.scale.y = MOUTH_BASE_SCALE + newUd.mouthOpen * MOUTH_SCALE_GAIN;
      newUd.mouth.position.y = newUd.mouthBaseY - newUd.mouthOpen * MOUTH_DROP_Y;
    }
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
  loadAvatarGlbForRole(role, nextSex, lastMobile);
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

  const collectFaceFeatures = role => {
    const av = avatarMap[role];
    const features = [];
    if (!av) return features;
    av.traverse(node => {
      if (!node || !node.name) return;
      const n = node.name;
      if (
        n.indexOf(role + '_face_') === 0 ||
        n === role + '_eyes' ||
        n === role + '_eyelids' ||
        n === role + '_hairline'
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
    });
    return features;
  };

  return {
    you: {
      leftFingers,
      rightFingers,
      handMinY: Number.isFinite(handMinY) ? Math.round(handMinY * 10000) / 10000 : null
    },
    examiner: { features: collectFaceFeatures('examiner') },
    partner: { features: collectFaceFeatures('partner') },
    assessor: { features: collectFaceFeatures('assessor') }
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

function getDebugGlb() {
  if (!mounted || !scene) return null;
  scene.updateMatrixWorld(true);
  const roles = {};
  ['examiner', 'partner'].forEach(role => {
    const av = avatarMap[role];
    const ud = av && av.userData ? av.userData : null;
    const rig = ud && ud.glbRig ? ud.glbRig : null;
    const st = glbRoleStatus[role] || { state: 'idle', url: '', error: null };
    let height = null;
    if (rig && rig.mesh) {
      if (rig.mesh.skeleton) rig.mesh.skeleton.update();
      rig.mesh.computeBoundingBox();
      if (rig.mesh.boundingBox) {
        height = Math.round((rig.mesh.boundingBox.max.y - rig.mesh.boundingBox.min.y) * 10000) / 10000;
      }
    }
    const materials = [];
    if (av) {
      av.traverse(node => {
        if (!node || !node.isMesh || !node.material) return;
        const arr = Array.isArray(node.material) ? node.material : [node.material];
        for (let i = 0; i < arr.length; i++) {
          const m = arr[i];
          if (!m) continue;
          materials.push({
            mesh: node.name || '',
            name: m.name || '',
            color: m.color ? ('#' + m.color.getHexString()) : null
          });
        }
      });
    }
    roles[role] = {
      state: st.state,
      url: st.url,
      error: st.error,
      mode: rig ? 'glb' : 'procedural',
      meshName: rig && rig.mesh ? rig.mesh.name : null,
      height,
      scale: av ? [av.scale.x, av.scale.y, av.scale.z] : null,
      materials,
      bones: {
        head: Boolean(rig && rig.headBone),
        neck: Boolean(rig && rig.neckBone),
        jaw: Boolean(rig && rig.jawBone)
      },
      headBoneRotation: rig && rig.headBone ? {
        x: Math.round(rig.headBone.rotation.x * 10000) / 10000,
        y: Math.round(rig.headBone.rotation.y * 10000) / 10000,
        z: Math.round(rig.headBone.rotation.z * 10000) / 10000
      } : null,
      jawBoneRotation: rig && rig.jawBone ? {
        x: Math.round(rig.jawBone.rotation.x * 10000) / 10000,
        y: Math.round(rig.jawBone.rotation.y * 10000) / 10000,
        z: Math.round(rig.jawBone.rotation.z * 10000) / 10000
      } : null
    };
  });
  const geoBodyObjects = [];
  const icospheres = [];
  const youBodyMeshes = [];
  scene.traverse(obj => {
    if (!obj || !obj.name) return;
    if (obj.name.indexOf('GEO-body') === 0) geoBodyObjects.push(obj.name);
    if (obj.name === 'Icosphere') icospheres.push(obj.name);
  });
  if (avatarMap.you) {
    avatarMap.you.traverse(obj => {
      if (!obj || !obj.isMesh) return;
      const nm = obj.name || '';
      if (nm.indexOf('GEO-body') === 0 || nm.indexOf('CLOTH-') === 0 || nm.indexOf('torso') >= 0 || nm.indexOf('head') >= 0) {
        youBodyMeshes.push(nm);
      }
    });
  }
  return {
    ready: roles.examiner.state === 'ready' && roles.partner.state === 'ready',
    settled: roles.examiner.state !== 'loading' && roles.partner.state !== 'loading',
    geoBodyCount: geoBodyObjects.length,
    geoBodyObjects,
    icosphereCount: icospheres.length,
    youBodyMeshes,
    roles
  };
}

function getDebugScene() {
  return scene;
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
    anatomy: getDebugAnatomy,
    glb: getDebugGlb,
    scene: getDebugScene
  },
  version: '1'
};

if (typeof window !== 'undefined') {
  window.SPK3D = SPK3D;
  try {
    window.dispatchEvent(new CustomEvent('spk3d:ready'));
  } catch (e) {}
}
