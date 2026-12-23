import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Pause, Play, RotateCcw } from 'lucide-react';

type CameraPresetId = 'ISO' | 'PORTAL' | 'RACK' | 'TOTE' | 'TOP' | 'EQUIPMENT';
type TotePart = 'both' | 'rfid' | 'ble';

interface InspectedNodeInfo {
  id: string;
  label: string;
  detail: string;
  totePart?: TotePart;
}

interface Warehouse3DSceneProps {
  cartProgressPct?: number;
  rfidActive?: boolean;
  irActive?: boolean;
  bleOnline?: boolean;
  showTopologyLabels?: boolean;
  liveLayout?: boolean;
  compactHeightPx?: number;
}

const CART_TOTE_COUNT = 6;
const RACK_TOTE_COUNT = 9;
const TOTE_IDS = Array.from({ length: CART_TOTE_COUNT + RACK_TOTE_COUNT }, (_, index) => (
  `TOTE-${String(index + 1).padStart(2, '0')}`
));
const DEFAULT_TOTE_ID = 'TOTE-12';
const RACK_X = 2.85;
const SHELF_HEIGHTS = [0.25, 1.15, 2.05];
const SHELF_SLOTS = [-0.86, 0, 0.86];
const IR_GATES = [
  { id: 'IR-GATE-1', label: 'IR Gate 1', z: -0.75, labelSide: -1 },
  { id: 'IR-GATE-2', label: 'IR Gate 2', z: 0.75, labelSide: 1 },
];
const AOA_LOCATORS = [
  { id: 'AOA-L', label: 'AoA locator L', x: -1.32, z: 0.54, rotation: -0.32 },
  { id: 'AOA-R', label: 'AoA locator R', x: 1.32, z: -0.54, rotation: 0.32 },
];
const CART_INFO = {
  id: 'CART', label: 'Rolling cart', detail: 'Carries six totes through the dock-door lane.',
};
const RACK_INFO = {
  id: 'RACK', label: 'Steel rack', detail: 'Holds nine stationary totes beside the dock-door lane.',
};
const ARCH_INFO = {
  id: 'PORTAL', label: 'Portal arch', detail: 'Supports the fixed RFID reader and four directional antennas around the lane.',
};
const READER_INFO = {
  id: 'RDR-PORTAL-01', label: '4-port UHF reader',
  detail: 'Collects each carton tag’s EPC, receiving antenna, time and signal strength.',
};
const LIVE_CART_INFO = { id: 'CART', label: 'Cart', detail: 'Carries one tote in this layout.' };
const LIVE_TOTE_INFO = { id: 'TOTE', label: 'Tote', detail: 'Carries the BLE beacon and holds one package in this layout.' };
const LIVE_PACKAGE_INFO = { id: 'PACKAGE', label: 'Package', detail: 'The package carries its own RFID tag.' };
const LIVE_RFID_INFO = { id: 'PACKAGE-RFID', label: 'RFID tag', detail: 'The UHF reader uses this tag to identify the package.' };
const LIVE_BLE_INFO = { id: 'TOTE-BLE', label: 'BLE beacon', detail: 'Mounted on the tote to report its movement.' };
const BLE_GATEWAY_INFO = { id: 'BLE-GATEWAY', label: 'BLE gateway', detail: 'Receives the tote beacon’s BLE broadcasts and forwards the readings.' };
const LIVE_STATION_X = 1.95;
const LIVE_STATION_Z = -2.05;
const LIVE_EQUIPMENT = [
  { ...BLE_GATEWAY_INFO, size: [0.31, 0.14, 0.26], position: [-0.53, 0.90, 0.22], color: 0xeaf1fb, callout: [-0.40, 0.37, 0.17] },
  { id: 'NETWORK-SWITCH', label: 'PoE switch', detail: 'Connects the reader, BLE gateway, and edge PC over Ethernet.', size: [0.42, 0.10, 0.28], position: [-0.04, 0.88, 0.25], color: 0x426484, callout: [-0.04, -0.20, 0.45] },
  { id: 'EDGE-PC', label: 'Edge PC', detail: 'Collects the sensor data and runs the crossing checks.', size: [0.22, 0.39, 0.33], position: [0.53, 1.025, 0.07], color: 0x27374f, callout: [0.32, 0.17, 0.16] },
  { id: 'DASHBOARD-SCREEN', label: 'Dashboard screen', detail: 'Displays sensor activity and crossing decisions.', size: [0.68, 0.40, 0.046], position: [0.02, 1.36, -0.25], color: 0x1e2f4a, callout: [0.02, 0.35, 0] },
] as const;
const ANTENNAS = [
  { id: 'ANT-1', pos: [-1.18, 2.45, 0.12], rot: [0.32, 0, -0.45], zone: 'Upper left' },
  { id: 'ANT-2', pos: [1.18, 2.45, 0.12], rot: [0.32, 0, 0.45], zone: 'Upper right' },
  { id: 'ANT-3', pos: [-1.18, 1.35, -0.1], rot: [0, 0, -Math.PI / 2], zone: 'Lower left' },
  { id: 'ANT-4', pos: [1.18, 1.35, -0.1], rot: [0, 0, Math.PI / 2], zone: 'Lower right' },
] as const;
const LIVE_FLOOR_SIZE = 6.4;
const LIVE_ENTRANCE_Z = -LIVE_FLOOR_SIZE / 2;
const LIVE_CART_OUTSIDE_Z = LIVE_ENTRANCE_Z - 0.62;
const LIVE_CART_INSIDE_Z = 1.75;
const LIVE_CART_ROUTE_SECONDS = 12;
const LIVE_ANTENNAS = [
  { id: 'ANT-1', label: 'Antenna 1', pos: [-2.35, 1.45, LIVE_ENTRANCE_Z - 0.65], rot: [0, 0.55, 0] },
  { id: 'ANT-2', label: 'Antenna 2', pos: [2.35, 1.45, 2.35], rot: [0, -2.6, 0] },
] as const;
const TOTE_PARTS: Record<TotePart, Pick<InspectedNodeInfo, 'label' | 'detail'>> = {
  both: { label: 'Tote detail', detail: 'The RFID tag identifies the carton. The BLE beacon on the tote senses movement.' },
  rfid: { label: 'Carton UHF RFID', detail: 'The dock-door antennas read the carton’s unique identifier from this passive tag.' },
  ble: { label: 'Tote BLE IMU', detail: 'The beacon’s accelerometer detects tote movement and reports it over Bluetooth.' },
};

const CAMERA_PRESETS: Record<
  CameraPresetId,
  { label: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  ISO: { label: 'Overview', pos: [6.9, 4.6, 7.4], target: [0.9, 1.1, 0.25] },
  PORTAL: { label: 'Portal', pos: [4.0, 3.0, 6.5], target: [0.75, 1.2, 0] },
  RACK: { label: 'Rack', pos: [6.65, 2.55, 2.15], target: [RACK_X, 1.24, 0] },
  TOTE: { label: 'Tote detail', pos: [4.47, 1.68, 1.08], target: [3.09, 1.48, 0.86] },
  TOP: { label: 'Top Plan', pos: [0.9, 9.2, 0.2], target: [0.9, 0, 0] },
  EQUIPMENT: { label: 'Equipment', pos: [LIVE_STATION_X + 0.92, 2.2, LIVE_STATION_Z + 2.77], target: [LIVE_STATION_X, 0.94, LIVE_STATION_Z] },
};
const DEMO_VIEWS: CameraPresetId[] = ['ISO', 'PORTAL', 'RACK', 'TOTE', 'TOP'];
const LIVE_VIEWS: CameraPresetId[] = ['ISO', 'TOP', 'TOTE', 'EQUIPMENT'];
const LIVE_CAMERA_PRESETS: typeof CAMERA_PRESETS = {
  ...CAMERA_PRESETS,
  ISO: { label: 'Overview', pos: [7.4, 8, -8.3], target: [0, 0.45, -0.5] },
  TOP: { label: 'Top view', pos: [0, 12.8, -0.62], target: [0, 0, -0.67] },
  TOTE: { label: 'Package detail', pos: [1.4, 1.65, -2.45], target: [0, 0.62, 0] },
};

// Pre-allocated math helpers (zero per-frame allocations)
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();

function makeLabelTexture(text: string, color: string, width = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 80;
  const context = canvas.getContext('2d')!;
  context.fillStyle = color;
  context.beginPath();
  context.roundRect(3, 3, width - 6, 74, 15);
  context.fill();
  context.strokeStyle = '#fff';
  context.lineWidth = 3;
  context.stroke();
  context.font = 'bold 33px system-ui, sans-serif';
  context.fillStyle = '#fff';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, width / 2, 40, width - 26);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeLabel(text: string, color: string) {
  const width = Math.max(140, text.length * 23 + 24);
  const texture = makeLabelTexture(text, color, width);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, toneMapped: false }));
  sprite.renderOrder = 11;
  return { sprite, aspect: width / 80 };
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createWarehouseFloorTexture(maxAnisotropy: number, liveLayout: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  // Sealed industrial concrete base
  ctx.fillStyle = '#dde5ef';
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle tile expansion joints
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.20)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 1024; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 1024);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(1024, i);
    ctx.stroke();
  }

  if (liveLayout) {
    ctx.strokeStyle = '#8ca5c8';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, 1016, 1016);
  } else {
    // Demo transit lane and rack exclusion zone
    ctx.fillStyle = 'rgba(29, 111, 232, 0.08)';
    ctx.fillRect(360, 0, 220, 1024);
    ctx.fillStyle = '#d97706';
    ctx.fillRect(352, 0, 8, 1024);
    ctx.fillRect(580, 0, 8, 1024);
    ctx.fillStyle = 'rgba(239, 68, 68, 0.07)';
    ctx.fillRect(680, 220, 260, 584);
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.35)';
    ctx.lineWidth = 4;
    ctx.strokeRect(680, 220, 260, 584);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export const Warehouse3DScene: React.FC<Warehouse3DSceneProps> = ({
  cartProgressPct,
  rfidActive = true,
  irActive = true,
  bleOnline = true,
  showTopologyLabels = false,
  liveLayout = false,
  compactHeightPx = 310,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const initialPreset = liveLayout || showTopologyLabels ? 'ISO' : 'PORTAL';
  const cameraPresets = liveLayout ? LIVE_CAMERA_PRESETS : CAMERA_PRESETS;
  const [preset, setPreset] = useState<CameraPresetId>(initialPreset);
  const [inspected, setInspected] = useState<InspectedNodeInfo | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [routePlaying, setRoutePlaying] = useState(() => (
    liveLayout && typeof window !== 'undefined' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ));
  const [labelsVisible, setLabelsVisible] = useState(true);
  const [selectedTote, setSelectedTote] = useState(DEFAULT_TOTE_ID);
  const [totePart, setTotePart] = useState<TotePart>('both');
  const labelsVisibleRef = useRef(labelsVisible);
  const selectedToteRef = useRef(selectedTote);
  const totePartRef = useRef(totePart);
  const routePlayingRef = useRef(routePlaying);
  labelsVisibleRef.current = labelsVisible;
  totePartRef.current = totePart;
  routePlayingRef.current = routePlaying;

  // Mutable live props mirrored into refs so React updates never tear down WebGL
  const propsRef = useRef({ cartProgressPct, rfidActive, irActive, bleOnline });
  propsRef.current = { cartProgressPct, rfidActive, irActive, bleOnline };

  const presetTriggerRef = useRef<{ id: CameraPresetId; active: boolean }>({
    id: initialPreset,
    active: false,
  });

  const handleSelectPreset = useCallback((next: CameraPresetId, toteId = selectedToteRef.current, part: TotePart = 'both') => {
    const needsCameraMove = next !== 'TOTE' || presetTriggerRef.current.id !== 'TOTE' || selectedToteRef.current !== toteId;
    selectedToteRef.current = toteId;
    totePartRef.current = part;
    setSelectedTote(toteId);
    setTotePart(part);
    setPreset(next);
    setInspected(next === 'TOTE' && !liveLayout ? { id: toteId, ...TOTE_PARTS[part] } : null);
    if (needsCameraMove) presetTriggerRef.current = { id: next, active: true };
  }, [liveLayout]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(300, container.clientWidth);
    const height = Math.max(220, container.clientHeight);

    const scene = new THREE.Scene();
    const backdrop = getComputedStyle(container).getPropertyValue('--color-inset').trim() || '#edf2fa';
    scene.background = new THREE.Color(backdrop);
    scene.fog = new THREE.Fog(backdrop, 14, 34);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 60);
    const initPreset = cameraPresets[initialPreset];
    camera.position.set(...initPreset.pos);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, powerPreference: 'high-performance' });
    } catch {
      setWebglUnavailable(true);
      return;
    }
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(renderer.domElement);

    // Mandatory studio environment map for metallic portal aluminum & steel rack
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // 3-Point Warm/Cool Industrial Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x334155, 0.78);
    hemiLight.position.set(0, 12, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff5e6, 1.55);
    keyLight.position.set(7.5, 11, 6.5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 28;
    keyLight.shadow.camera.left = -8;
    keyLight.shadow.camera.right = 8;
    keyLight.shadow.camera.top = 8;
    keyLight.shadow.camera.bottom = -8;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    rimLight.position.set(-7, 6, -6);
    scene.add(rimLight);

    // Procedural warehouse floor slab
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const floorTex = createWarehouseFloorTexture(maxAniso, liveLayout);
    const floorGeo = liveLayout ? new THREE.PlaneGeometry(LIVE_FLOOR_SIZE, LIVE_FLOOR_SIZE) : new THREE.PlaneGeometry(16, 14);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.78,
      metalness: 0.06,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);
    const entranceGroup = new THREE.Group();
    if (liveLayout) {
      const apronDepth = 1.5;
      const apron = new THREE.Mesh(
        new THREE.PlaneGeometry(LIVE_FLOOR_SIZE, apronDepth),
        new THREE.MeshStandardMaterial({ color: 0xc7cbd3, roughness: 0.95 }),
      );
      apron.rotation.x = -Math.PI / 2;
      apron.position.set(0, -0.002, LIVE_ENTRANCE_Z - apronDepth / 2);
      apron.receiveShadow = true;
      const threshold = new THREE.Mesh(
        new THREE.BoxGeometry(1.7, 0.012, 0.12),
        new THREE.MeshStandardMaterial({ color: 0x315584, roughness: 0.7 }),
      );
      threshold.position.z = LIVE_ENTRANCE_Z;
      entranceGroup.add(apron, threshold);
    }
    scene.add(entranceGroup);

    const inspectables: THREE.Object3D[] = [];
    const registerInspectable = (obj: THREE.Object3D, info: InspectedNodeInfo) => {
      obj.userData.inspectInfo = info;
      inspectables.push(obj);
    };
    const callouts: Array<{
      group: THREE.Group;
      sprite: THREE.Sprite;
      line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
      parent: THREE.Object3D;
      anchor: THREE.Vector3;
      ideal: THREE.Vector3;
      aspect: number;
      visibleIn: readonly CameraPresetId[];
      tote?: { id: string; part: Exclude<TotePart, 'both'> };
    }> = [];
    const addCallout = (
      parent: THREE.Object3D,
      anchor: THREE.Vector3,
      offset: [number, number, number],
      text: string,
      color: string,
      visibleIn: readonly CameraPresetId[],
      tote?: { id: string; part: Exclude<TotePart, 'both'> },
    ) => {
      const group = new THREE.Group();
      const { sprite, aspect } = makeLabel(text, color);
      const ideal = anchor.clone().add(new THREE.Vector3(...offset));
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([anchor, ideal]),
        new THREE.LineBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity: 0.85 }),
      );
      line.frustumCulled = false;
      line.renderOrder = 10;
      group.add(line, sprite);
      group.visible = false;
      scene.add(group);
      callouts.push({ group, sprite, line, parent, anchor: anchor.clone(), ideal, aspect, visibleIn, tote });
    };
    const portalViews = ['ISO', 'PORTAL', 'TOP'] as const;
    const rackViews = ['ISO', 'PORTAL', 'RACK', 'TOP'] as const;
    const rfidColor = '#284580';
    const bleColor = '#524285';
    const irColor = '#884600';
    const structureColor = '#33434d';
    const anchorWorld = new THREE.Vector3();
    const projected = new THREE.Vector3();
    const cameraSpace = new THREE.Vector3();
    const sightline = new THREE.Ray();
    const rackHit = new THREE.Vector3();
    const labelBounds: Array<{ x: number; y: number; width: number }> = [];
    const labelOffsets = [0, -1, 1, -2, 2, -3, 3];
    let viewportWidth = width;
    let viewportHeight = height;

    function updateCallouts(currentPreset: CameraPresetId, toteId: string) {
      const labelHeight = 24;
      const scale = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / viewportHeight;
      let placed = 0;
      camera.updateMatrixWorld();
      for (const callout of callouts) {
        const { group, sprite, line, parent, anchor, ideal, aspect, visibleIn, tote } = callout;
        group.visible = false;
        if (!labelsVisibleRef.current || !visibleIn.includes(currentPreset)) continue;
        if (tote && (tote.id !== toteId || (totePartRef.current !== 'both' && tote.part !== totePartRef.current))) continue;

        parent.localToWorld(anchorWorld.copy(anchor));
        if (!liveLayout && !tote && parent !== rackGroup && !rackBounds.containsPoint(camera.position)) {
          sightline.origin.copy(camera.position);
          sightline.direction.subVectors(anchorWorld, camera.position).normalize();
          if (sightline.intersectBox(rackBounds, rackHit) && camera.position.distanceToSquared(rackHit) < camera.position.distanceToSquared(anchorWorld)) continue;
        }
        projected.copy(anchorWorld).project(camera);
        if (projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) continue;
        parent.localToWorld(projected.copy(ideal));
        cameraSpace.copy(projected).applyMatrix4(camera.matrixWorldInverse);
        projected.project(camera);

        const labelWidth = aspect * labelHeight;
        const halfWidth = labelWidth / 2;
        const halfHeight = labelHeight / 2;
        const x = THREE.MathUtils.clamp((projected.x + 1) * viewportWidth / 2, halfWidth + 6, viewportWidth - halfWidth - 6);
        const idealY = (1 - projected.y) * viewportHeight / 2;
        let y: number | undefined;
        findPosition: for (const step of labelOffsets) {
          const candidate = THREE.MathUtils.clamp(idealY + step * (labelHeight + 4), 46, viewportHeight - halfHeight - 6);
          for (let index = 0; index < placed; index++) {
            const other = labelBounds[index];
            if (Math.abs(x - other.x) < (labelWidth + other.width) / 2 + 4 && Math.abs(candidate - other.y) < labelHeight + 3) {
              continue findPosition;
            }
          }
          y = candidate;
          break;
        }
        if (y === undefined) continue;

        const worldHeight = -cameraSpace.z * scale * labelHeight;
        sprite.scale.set(worldHeight * aspect, worldHeight, 1);
        sprite.position.set(2 * x / viewportWidth - 1, 1 - 2 * y / viewportHeight, projected.z).unproject(camera);
        const points = line.geometry.getAttribute('position');
        points.setXYZ(0, anchorWorld.x, anchorWorld.y, anchorWorld.z);
        points.setXYZ(1, sprite.position.x, sprite.position.y, sprite.position.z);
        points.needsUpdate = true;
        const bounds = labelBounds[placed] ?? (labelBounds[placed] = { x: 0, y: 0, width: 0 });
        bounds.x = x;
        bounds.y = y;
        bounds.width = labelWidth;
        placed++;
        group.visible = true;
      }
    }

    // Shared PBR Material Library (varied roughness/metalness >= 0.25 between adjacent finishes)
    const aluminumMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.85, roughness: 0.26 });
    const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.65, roughness: 0.48 });
    const gantryTrimMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.55 });
    const antennaHousingMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.12, roughness: 0.35 });
    const antennaEmissiveMat = new THREE.MeshStandardMaterial({
      color: 0x1d6fe8,
      emissive: 0x1d6fe8,
      emissiveIntensity: 0.65,
      roughness: 0.25,
      metalness: 0.1,
    });
    const rfConeMat = new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const irBollardMat = new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.3, roughness: 0.38 });
    const irLensMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xef4444,
      emissiveIntensity: 0.9,
      roughness: 0.2,
    });
    const brokenLensMat = new THREE.MeshStandardMaterial({ color: 0xffa420, emissive: 0xff8c10, emissiveIntensity: 0.9 });
    const irBeamMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const toteBlueMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, metalness: 0.08, roughness: 0.68 });
    const toteLidMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.12, roughness: 0.72 });
    const strayToteMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.1, roughness: 0.65 });
    const blePuckMat = new THREE.MeshStandardMaterial({ color: 0x164db5, roughness: 0.38 });
    const bleLedMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 0.45,
      roughness: 0.3,
    });
    const rubberWheelMat = new THREE.MeshStandardMaterial({ color: 0x172233, roughness: 0.9 });

    // =========================================================================
    // 1. COMPOSITE ALUMINUM DOCK-DOOR PORTAL GANTRY (8 distinct sub-parts)
    // =========================================================================
    const portalGroup = new THREE.Group();
    const postGeo = new THREE.BoxGeometry(0.18, 2.75, 0.22);
    const leftPost = new THREE.Mesh(postGeo, aluminumMat);
    leftPost.position.set(-1.35, 1.375, 0);
    leftPost.castShadow = true;
    portalGroup.add(leftPost);

    const rightPost = new THREE.Mesh(postGeo, aluminumMat);
    rightPost.position.set(1.35, 1.375, 0);
    rightPost.castShadow = true;
    portalGroup.add(rightPost);

    const basePlateGeo = new THREE.BoxGeometry(0.42, 0.05, 0.44);
    const leftBase = new THREE.Mesh(basePlateGeo, darkSteelMat);
    leftBase.position.set(-1.35, 0.025, 0);
    const rightBase = new THREE.Mesh(basePlateGeo, darkSteelMat);
    rightBase.position.set(1.35, 0.025, 0);
    portalGroup.add(leftBase, rightBase);

    const lintelGeo = new THREE.BoxGeometry(3.04, 0.22, 0.28);
    const lintel = new THREE.Mesh(lintelGeo, aluminumMat);
    lintel.position.set(0, 2.78, 0);
    lintel.castShadow = true;
    portalGroup.add(lintel);

    const readerBox = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.16), gantryTrimMat);
    readerBox.position.set(0, 2.95, 0);
    portalGroup.add(readerBox);

    // RFID panels are positioned for the selected layout.
    const antConeGeo = new THREE.ConeGeometry(0.85, 2.1, 20, 1, true);
    const antFaceGeo = new THREE.BoxGeometry(0.3, 0.3, 0.06);
    const antLedGeo = new THREE.BoxGeometry(0.18, 0.04, 0.02);
    const rfCones: THREE.Mesh[] = [];

    (liveLayout ? LIVE_ANTENNAS : ANTENNAS).forEach((spec) => {
      const antGroup = new THREE.Group();
      antGroup.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
      antGroup.rotation.set(spec.rot[0], spec.rot[1], spec.rot[2]);

      const panel = new THREE.Mesh(antFaceGeo, antennaHousingMat);
      panel.castShadow = true;
      const led = new THREE.Mesh(antLedGeo, antennaEmissiveMat);
      led.position.set(0, 0.08, 0.035);
      antGroup.add(panel, led);
      if (liveLayout) {
        const stand = new THREE.Mesh(new THREE.BoxGeometry(0.09, spec.pos[1], 0.09), darkSteelMat);
        stand.position.set(0, -spec.pos[1] / 2, -0.07);
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.05, 0.38), aluminumMat);
        base.position.y = 0.025 - spec.pos[1];
        antGroup.add(stand, base);
      } else {
        const cone = new THREE.Mesh(antConeGeo, rfConeMat);
        cone.position.set(0, -1.05, 0.25);
        cone.rotation.x = Math.PI;
        rfCones.push(cone);
        antGroup.add(cone);
      }
      const label = 'label' in spec ? spec.label : spec.id;
      registerInspectable(panel, {
        id: spec.id,
        label: 'label' in spec ? label : `UHF antenna ${spec.id}`,
        detail: 'zone' in spec ? `${spec.zone}. This circularly polarized panel reads passive RFID tags on cartons.`
          : 'This antenna reads RFID tags on cartons.',
      });
      portalGroup.add(antGroup);
      const side = Math.sign(spec.pos[0]);
      addCallout(portalGroup, antGroup.position, liveLayout ? [0, 0.65, 0] : [side * 0.58, 0.2, -0.12], label, rfidColor, portalViews);
    });
    const archParts = [leftPost, rightPost, leftBase, rightBase, lintel];
    if (liveLayout) {
      for (const part of archParts) part.visible = false;
      readerBox.position.set(-2.45, 0.78, -1.22);
      readerBox.scale.set(1.35, 1.25, 1.8);
      const support = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.69, 0.23), aluminumMat);
      support.position.set(readerBox.position.x, 0.345, readerBox.position.z);
      const readerInfo = { ...READER_INFO, label: 'UHF RFID reader' };
      portalGroup.add(support);
      registerInspectable(readerBox, readerInfo);
      addCallout(portalGroup, readerBox.position, [-0.35, 0.35, 0.45], readerInfo.label, rfidColor, portalViews);
    } else {
      for (const part of archParts) registerInspectable(part, ARCH_INFO);
      registerInspectable(readerBox, READER_INFO);
      addCallout(portalGroup, readerBox.position, [0.18, 0.62, 0], 'UHF reader', rfidColor, portalViews);
      addCallout(portalGroup, lintel.position, [-0.98, 0.29, 0.64], ARCH_INFO.label, structureColor, portalViews);
      const gateway = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.20, 0.15), antennaHousingMat);
      gateway.position.set(-1.45, 1.75, 0.18);
      const gatewayLight = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.025, 0.012), bleLedMat);
      gatewayLight.position.set(-0.065, -0.03, 0.079);
      gateway.add(gatewayLight);
      portalGroup.add(gateway);
      registerInspectable(gateway, BLE_GATEWAY_INFO);
      addCallout(portalGroup, gateway.position, [-0.74, 0.03, 0.36], BLE_GATEWAY_INFO.label, bleColor, portalViews);
      portalGroup.scale.set(0.8, 0.84, 1);
    }
    scene.add(portalGroup);

    const equipmentGroup = new THREE.Group();
    if (liveLayout) {
      equipmentGroup.position.set(LIVE_STATION_X, 0, LIVE_STATION_Z);
      const bench = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 0.85), gantryTrimMat);
      bench.position.y = 0.79;
      bench.castShadow = true;
      equipmentGroup.add(bench);
      const benchLeg = new THREE.BoxGeometry(0.075, 0.75, 0.075);
      for (const x of [-0.70, 0.70]) {
        for (const z of [-0.34, 0.34]) {
          const leg = new THREE.Mesh(benchLeg, darkSteelMat);
          leg.position.set(x, 0.375, z);
          equipmentGroup.add(leg);
        }
      }
      const monitorStand = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.34, 0.12), darkSteelMat);
      monitorStand.position.set(0.02, 1, -0.25);
      equipmentGroup.add(monitorStand);
      const screenSurface = new THREE.MeshBasicMaterial({ color: 0x3972c0 });
      const lightMaterial = new THREE.MeshBasicMaterial({ color: 0x85c9cb });
      const socketGeometry = new THREE.BoxGeometry(0.038, 0.027, 0.009);
      for (const { id, label, detail, size, position, color, callout } of LIVE_EQUIPMENT) {
        const device = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial({ color, roughness: 0.55 }));
        device.position.set(position[0], position[1], position[2]);
        device.castShadow = true;
        registerInspectable(device, { id, label, detail });
        equipmentGroup.add(device);
        const isGateway = id === BLE_GATEWAY_INFO.id;
        addCallout(equipmentGroup, device.position, [...callout], label, isGateway ? bleColor : structureColor,
          isGateway ? ['ISO', 'TOP', 'EQUIPMENT'] : ['EQUIPMENT']);
        if (id === 'DASHBOARD-SCREEN') {
          const face = new THREE.Mesh(new THREE.BoxGeometry(0.61, 0.33, 0.01), screenSurface);
          face.position.z = 0.026;
          device.add(face);
        } else if (id === 'NETWORK-SWITCH') {
          for (let port = 0; port < 5; port++) {
            const socket = new THREE.Mesh(socketGeometry, darkSteelMat);
            socket.position.set(-0.13 + port * 0.062, -0.006, size[2] / 2 + 0.005);
            device.add(socket);
          }
        } else {
          const light = new THREE.Mesh(socketGeometry, lightMaterial);
          light.position.set(0.045, 0.025, size[2] / 2 + 0.005);
          device.add(light);
        }
      }
    }
    scene.add(equipmentGroup);

    // Proposed locator brackets sit outside the opening with staggered aisle views.
    const locatorGroup = new THREE.Group();
    const locatorPanelGeo = new THREE.BoxGeometry(0.32, 0.19, 0.085);
    const locatorBracketGeo = new THREE.BoxGeometry(0.2, 0.045, 0.42);
    const locatorMat = new THREE.MeshStandardMaterial({ color: 0x574791, roughness: 0.4 });
    for (const { id, label, x, z, rotation } of liveLayout ? [] : AOA_LOCATORS) {
      const bracket = new THREE.Mesh(locatorBracketGeo, darkSteelMat);
      bracket.position.set(x * 0.9, 2.14, z / 2);
      const locator = new THREE.Mesh(locatorPanelGeo, locatorMat);
      locator.position.set(x, 2.12, z);
      locator.rotation.set(0.42, rotation, 0);
      registerInspectable(locator, {
        id, label,
        detail: 'Proposed BLE angle-of-arrival locator. A compatible tag transmission and calibrated geometry are required for a usable position estimate.',
      });
      addCallout(locatorGroup, locator.position, [x < 0 ? -0.54 : 0.5, 0.28, 0.42], label, bleColor, portalViews);
      locatorGroup.add(bracket, locator);
    }
    scene.add(locatorGroup);

    // =========================================================================
    // 2. DUAL IR OPTICAL GATE BOLLARDS (IR-GATE-1 & IR-GATE-2)
    // =========================================================================
    const irGroup = new THREE.Group();
    const irHardware: Array<{ z: number; beam: THREE.Mesh; lenses: THREE.Mesh[] }> = [];
    const bollardGeo = new THREE.CylinderGeometry(0.06, 0.075, 1.05, 16);
    const lensGeo = new THREE.SphereGeometry(0.045, 12, 12);
    const beamGeo = new THREE.CylinderGeometry(0.017, 0.017, 2.06, 8);
    beamGeo.rotateZ(Math.PI / 2);

    (liveLayout ? [] : IR_GATES).forEach(({ id, label, z, labelSide }) => {
      const bLeft = new THREE.Mesh(bollardGeo, irBollardMat);
      bLeft.position.set(-1.08, 0.525, z);
      bLeft.castShadow = true;
      const bRight = new THREE.Mesh(bollardGeo, irBollardMat);
      bRight.position.set(1.08, 0.525, z);
      bRight.castShadow = true;

      const lensL = new THREE.Mesh(lensGeo, irLensMat);
      lensL.position.set(-1.03, 0.78, z);
      const lensR = new THREE.Mesh(lensGeo, irLensMat);
      lensR.position.set(1.03, 0.78, z);

      const beam = new THREE.Mesh(beamGeo, irBeamMat);
      beam.position.set(0, 0.78, z);
      irHardware.push({ z, beam, lenses: [lensL, lensR] });
      const gateInfo = { id, label, detail: 'A cart interrupts this beam. Gate 1 then Gate 2 means inbound; the reverse means outbound.' };
      for (const part of [bLeft, bRight, lensL, lensR]) registerInspectable(part, gateInfo);
      const lens = labelSide < 0 ? lensL : lensR;
      addCallout(irGroup, lens.position, [labelSide * 0.48, 0.18, 0.24], label, irColor, portalViews);
      irGroup.add(bLeft, bRight, lensL, lensR, beam);
    });
    scene.add(irGroup);

    // =========================================================================
    // 3. ROLLING CART WITH SIX PAIRED TOTES
    // =========================================================================
    const cartGroup = new THREE.Group();
    const cartFrameMat = new THREE.MeshStandardMaterial({ color: 0x1b355f, metalness: 0.3, roughness: 0.5 });
    const cartShelfMat = new THREE.MeshStandardMaterial({ color: 0x6c87a8, metalness: 0.28, roughness: 0.55 });
    const cartAccentMat = new THREE.MeshStandardMaterial({ color: 0x38a89b, metalness: 0.15, roughness: 0.55 });
    const deckGeo = new THREE.BoxGeometry(0.94, 0.065, 1.24);
    const shelfEndGeo = new THREE.BoxGeometry(0.96, 0.075, 0.035);
    const shelfSideGeo = new THREE.BoxGeometry(0.035, 0.075, 1.24);
    const cartTierPitch = 0.55;
    const deckHeight = 0.22;
    const tierCount = liveLayout ? 1 : Math.ceil(CART_TOTE_COUNT / 2);
    const cartInfo = liveLayout ? LIVE_CART_INFO : CART_INFO;
    const rackInfo = RACK_INFO;

    for (let tier = 0; tier < tierCount; tier++) {
      const y = deckHeight + tier * cartTierPitch;
      const shelf = new THREE.Mesh(deckGeo, cartShelfMat);
      shelf.position.y = y;
      shelf.castShadow = true;
      shelf.receiveShadow = true;
      const front = new THREE.Mesh(shelfEndGeo, cartAccentMat);
      const rear = new THREE.Mesh(shelfEndGeo, cartFrameMat);
      front.position.set(0, y, 0.62);
      rear.position.set(0, y, -0.62);
      const left = new THREE.Mesh(shelfSideGeo, cartFrameMat);
      const right = new THREE.Mesh(shelfSideGeo, cartFrameMat);
      left.position.set(-0.467, y, 0);
      right.position.set(0.467, y, 0);
      for (const part of [shelf, front, rear, left, right]) {
        registerInspectable(part, cartInfo);
        cartGroup.add(part);
      }
    }
    const railHeight = (tierCount - 1) * cartTierPitch + 0.09;
    const railGeo = new THREE.BoxGeometry(0.047, railHeight, 0.047);
    for (const x of [-0.45, 0.45]) {
      for (const z of [-0.6, 0.6]) {
        const rail = new THREE.Mesh(railGeo, cartFrameMat);
        rail.position.set(x, deckHeight + railHeight / 2, z);
        rail.castShadow = true;
        registerInspectable(rail, cartInfo);
        cartGroup.add(rail);
      }
    }

    // The handle sits behind the trays so the carton and beacon labels stay visible.
    const handleHeight = liveLayout ? 0.9 : 1.58;
    const handlePostGeo = new THREE.CylinderGeometry(0.022, 0.022, handleHeight - deckHeight, 12);
    const hLeft = new THREE.Mesh(handlePostGeo, aluminumMat);
    hLeft.position.set(-0.39, (handleHeight + deckHeight) / 2, -0.68);
    const hRight = new THREE.Mesh(handlePostGeo, aluminumMat);
    hRight.position.set(0.39, (handleHeight + deckHeight) / 2, -0.68);
    const hBar = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.84, 14), cartAccentMat);
    hBar.rotation.z = Math.PI / 2;
    hBar.position.set(0, handleHeight, -0.68);
    for (const part of [hLeft, hRight, hBar]) registerInspectable(part, cartInfo);
    cartGroup.add(hLeft, hRight, hBar);
    addCallout(cartGroup, hBar.position, liveLayout ? [-0.63, 0.4, 0.12] : [-0.63, 0.56, 0.75], cartInfo.label, structureColor, liveLayout ? ['ISO', 'TOP'] : portalViews);

    const casterWheels: THREE.Group[] = [];
    const wheelRadius = 0.11;
    const wheelGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.072, 20);
    wheelGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.09, 16);
    hubGeo.rotateZ(Math.PI / 2);
    const mountGeo = new THREE.BoxGeometry(0.12, 0.065, 0.12);
    [
      [-0.39, 0.11, -0.45],
      [0.39, 0.11, -0.45],
      [-0.39, 0.11, 0.45],
      [0.39, 0.11, 0.45],
    ].forEach(([wx, wy, wz]) => {
      const caster = new THREE.Group();
      caster.position.set(wx, wy, wz);
      const tire = new THREE.Mesh(wheelGeo, rubberWheelMat);
      tire.castShadow = true;
      const hub = new THREE.Mesh(hubGeo, cartShelfMat);
      caster.add(tire, hub);
      const mount = new THREE.Mesh(mountGeo, cartFrameMat);
      mount.position.set(wx, deckHeight - 0.02, wz);
      for (const part of [tire, hub, mount]) registerInspectable(part, cartInfo);
      casterWheels.push(caster);
      cartGroup.add(caster, mount);
    });

    const toteBaseGeo = new THREE.BoxGeometry(0.76, 0.055, 0.5);
    const toteFrontGeo = new THREE.BoxGeometry(0.76, 0.28, 0.034);
    const toteSideGeo = new THREE.BoxGeometry(0.034, 0.28, 0.434);
    const cartonGeo = new THREE.BoxGeometry(0.58, 0.36, 0.4);
    const cartonTapeGeo = new THREE.BoxGeometry(0.044, 0.004, 0.397);
    const rfidTagGeo = new THREE.PlaneGeometry(0.245, 0.079);
    const blePuckGeo = new THREE.CylinderGeometry(0.063, 0.063, 0.032, 18);
    const bleLedGeo = new THREE.SphereGeometry(0.016, 8, 8);
    const bleImuLabelGeo = new THREE.PlaneGeometry(0.105, 0.034);
    const cartonMat = new THREE.MeshStandardMaterial({ color: 0xd7ac72, roughness: 0.84 });
    const cartonTapeMat = new THREE.MeshStandardMaterial({ color: 0xf4d6a4, roughness: 0.72 });
    const rfidTagTexture = makeLabelTexture('UHF RFID', '#884600');
    const bleImuTexture = makeLabelTexture('BLE IMU', '#213d82');
    const rfidTagMat = new THREE.MeshBasicMaterial({ map: rfidTagTexture, transparent: true, toneMapped: false });
    const bleImuLabelMat = new THREE.MeshBasicMaterial({ map: bleImuTexture, transparent: true, toneMapped: false });
    blePuckGeo.rotateX(Math.PI / 2);
    const totesById = new Map<string, THREE.Group>();

    const buildTote = (id: string, onCart: boolean) => {
      const toteSub = new THREE.Group();
      if (!liveLayout) totesById.set(id, toteSub);
      const toteMat = onCart ? toteBlueMat : strayToteMat;
      const base = new THREE.Mesh(toteBaseGeo, toteLidMat);
      base.position.y = -0.152;
      const sides = [
        new THREE.Mesh(toteFrontGeo, toteMat), new THREE.Mesh(toteFrontGeo, toteMat),
        new THREE.Mesh(toteSideGeo, toteMat), new THREE.Mesh(toteSideGeo, toteMat),
      ];
      sides[0].position.set(0, -0.03, 0.233);
      sides[1].position.set(0, -0.03, -0.233);
      sides[2].position.set(0.363, -0.03, 0);
      sides[3].position.set(-0.363, -0.03, 0);
      const carton = new THREE.Mesh(cartonGeo, cartonMat);
      carton.position.y = 0.055;
      carton.castShadow = true;
      if (onCart) {
        const tape = new THREE.Mesh(cartonTapeGeo, cartonTapeMat);
        tape.position.y = 0.182;
        carton.add(tape);
      }
      const tag = new THREE.Mesh(rfidTagGeo, rfidTagMat);
      const puck = new THREE.Mesh(blePuckGeo, blePuckMat);
      const led = new THREE.Mesh(bleLedGeo, bleLedMat);
      led.position.set(0, 0.025, 0.02);
      const imuLabel = new THREE.Mesh(bleImuLabelGeo, bleImuLabelMat);
      imuLabel.position.set(0, -0.012, 0.018);
      puck.add(led, imuLabel);
      if (liveLayout) {
        tag.position.set(-0.15, 0.095, 0.201);
        puck.position.set(0.18, 0.025, 0.266);
        carton.add(tag);
        toteSub.add(base, ...sides, carton, puck);
        for (const part of [base, ...sides]) registerInspectable(part, LIVE_TOTE_INFO);
        registerInspectable(carton, LIVE_PACKAGE_INFO);
        registerInspectable(tag, LIVE_RFID_INFO);
        registerInspectable(puck, LIVE_BLE_INFO);
        addCallout(toteSub, sides[0].position, [0, -0.18, 0.22], LIVE_TOTE_INFO.label, structureColor, ['TOTE']);
        addCallout(toteSub, carton.position, [0, 0.4, 0], LIVE_PACKAGE_INFO.label, structureColor, ['TOTE']);
        addCallout(carton, tag.position, [-0.35, 0.17, 0.16], LIVE_RFID_INFO.label, rfidColor, ['TOTE']);
        addCallout(toteSub, puck.position, [0.39, 0.12, 0.16], LIVE_BLE_INFO.label, bleColor, ['TOTE']);
        return toteSub;
      }
      tag.position.set(-0.15, 0.165, 0.201);
      puck.position.set(0.18, 0.025, 0.265);
      toteSub.add(base, ...sides, carton, tag, puck);

      const toteInfo = { id, ...TOTE_PARTS.both, totePart: 'both' } as const;
      for (const part of [base, ...sides]) registerInspectable(part, toteInfo);
      const tagInfo = { id, ...TOTE_PARTS.rfid, totePart: 'rfid' } as const;
      registerInspectable(carton, tagInfo);
      registerInspectable(tag, tagInfo);
      registerInspectable(puck, { id, ...TOTE_PARTS.ble, totePart: 'ble' });

      addCallout(toteSub, tag.position, [-0.18, 0.17, 0.09], TOTE_PARTS.rfid.label, rfidColor, ['TOTE'], { id, part: 'rfid' });
      addCallout(toteSub, puck.position, [0.14, -0.18, 0.08], TOTE_PARTS.ble.label, bleColor, ['TOTE'], { id, part: 'ble' });
      return toteSub;
    };

    if (liveLayout) {
      const tote = buildTote(LIVE_TOTE_INFO.id, true);
      tote.position.y = deckHeight + 0.21;
      cartGroup.rotation.y = Math.PI;
      cartGroup.add(tote);
    }
    for (let index = 0; !liveLayout && index < CART_TOTE_COUNT; index++) {
      const tote = buildTote(TOTE_IDS[index], true);
      tote.position.set(0, 0.44 + Math.floor(index / 2) * cartTierPitch, index % 2 === 0 ? -0.28 : 0.28);
      if (index % 2 === 0) tote.rotation.y = Math.PI;
      cartGroup.add(tote);
    }
    scene.add(cartGroup);

    // =========================================================================
    // 4. 2.5m LATERAL STEEL STORAGE RACK (Stationary Stray Zone at x = +2.85)
    // =========================================================================
    const rackGroup = new THREE.Group();
    rackGroup.position.set(RACK_X, 0, 0);
    const rackPostGeo = new THREE.BoxGeometry(0.08, 2.5, 0.08);
    [
      [-0.45, -1.28],
      [0.45, -1.28],
      [-0.45, 1.28],
      [0.45, 1.28],
    ].forEach(([rx, rz]) => {
      const rp = new THREE.Mesh(rackPostGeo, darkSteelMat);
      rp.position.set(rx, 1.25, rz);
      rp.castShadow = true;
      registerInspectable(rp, rackInfo);
      rackGroup.add(rp);
    });

    const shelfGeo = new THREE.BoxGeometry(0.98, 0.06, 2.68);
    SHELF_HEIGHTS.forEach((sy) => {
      const shelf = new THREE.Mesh(shelfGeo, gantryTrimMat);
      shelf.position.set(0, sy, 0);
      shelf.receiveShadow = true;
      registerInspectable(shelf, rackInfo);
      rackGroup.add(shelf);
    });

    for (let index = 0; !liveLayout && index < RACK_TOTE_COUNT; index++) {
      const tote = buildTote(TOTE_IDS[CART_TOTE_COUNT + index], false);
      tote.position.set(0, SHELF_HEIGHTS[Math.floor(index / SHELF_SLOTS.length)] + 0.2, SHELF_SLOTS[index % SHELF_SLOTS.length]);
      tote.rotation.y = Math.PI / 2;
      rackGroup.add(tote);
    }
    if (!liveLayout) addCallout(rackGroup, new THREE.Vector3(0.42, 2.5, 0), [0.32, 0.38, 0.47], RACK_INFO.label, structureColor, rackViews);
    scene.add(rackGroup);
    const rackBounds = new THREE.Box3().setFromObject(rackGroup);
    rackGroup.visible = !liveLayout;

    let displayedPreset: CameraPresetId | undefined;
    let displayedTote: THREE.Group | undefined;
    function updateVisibleHardware(view: CameraPresetId, tote: THREE.Group | undefined) {
      if (displayedPreset === view && displayedTote === tote) return;
      displayedPreset = view;
      displayedTote = tote;
      const showLane = view !== 'RACK' && view !== 'TOTE' && view !== 'EQUIPMENT';
      floorMesh.visible = entranceGroup.visible = view !== 'TOTE' && view !== 'EQUIPMENT';
      portalGroup.visible = locatorGroup.visible = irGroup.visible = showLane;
      equipmentGroup.visible = liveLayout && view !== 'TOTE';
      for (const group of [cartGroup, rackGroup]) {
        group.visible = liveLayout ? group === cartGroup && view !== 'EQUIPMENT' : tote ? tote.parent === group : group !== cartGroup || showLane;
        for (const part of group.children) part.visible = !tote || part === tote;
      }
    }

    // Controls & Raycaster
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...initPreset.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 1.35;
    controls.maxDistance = 16;

    controls.addEventListener('start', () => {
      presetTriggerRef.current.active = false;
    });

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let pointerDownX = 0;
    let pointerDownY = 0;

    const onPointerDown = (e: PointerEvent) => {
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hit = raycaster.intersectObjects(inspectables, false).find(({ object }) => {
        for (let part: THREE.Object3D | null = object; part; part = part.parent) {
          if (!part.visible) return false;
        }
        return true;
      });
      const info = hit?.object.userData.inspectInfo as InspectedNodeInfo | undefined;
      if (info?.totePart) handleSelectPreset('TOTE', info.id, info.totePart);
      else if (info) setInspected(info);
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // Pre-warm shaders on GPU
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(260, container.clientWidth);
      const h = Math.max(220, container.clientHeight);
      viewportWidth = w;
      viewportHeight = h;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let disposed = false;
    let frameId = 0;
    let lastTime = performance.now();
    const parkedCartZ = liveLayout ? LIVE_CART_OUTSIDE_Z : 2.35;
    let currentCartZ = parkedCartZ;
    let routeElapsed = 0;
    let routeCartZ = parkedCartZ;
    cartGroup.position.z = currentCartZ;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const { cartProgressPct: pct, rfidActive: rfOn, irActive: irOn, bleOnline: bleOn } = propsRef.current;
      const currentPreset = presetTriggerRef.current.id;

      const previousCartZ = currentCartZ;
      if (liveLayout) {
        if (currentPreset === 'TOTE') {
          currentCartZ = 0;
        } else {
          if (routePlayingRef.current) {
            routeElapsed = (routeElapsed + dt) % LIVE_CART_ROUTE_SECONDS;
            const progress = (1 - Math.cos(routeElapsed / LIVE_CART_ROUTE_SECONDS * 2 * Math.PI)) / 2;
            const nextZ = THREE.MathUtils.lerp(LIVE_CART_OUTSIDE_Z, LIVE_CART_INSIDE_Z, progress);
            for (const wheel of casterWheels) wheel.rotation.x -= (nextZ - routeCartZ) / wheelRadius;
            routeCartZ = nextZ;
          }
          currentCartZ = routeCartZ;
        }
        cartGroup.position.z = currentCartZ;
      } else if (pct !== undefined) {
        const clampedPct = Math.max(0, Math.min(100, pct));
        const targetZ = ((clampedPct - 50) / 50) * 2.35;
        currentCartZ = THREE.MathUtils.damp(currentCartZ, targetZ, 7, dt);
        cartGroup.position.z = currentCartZ;
        const dz = currentCartZ - previousCartZ;
        for (const wheel of casterWheels) {
          wheel.rotation.x += dz / wheelRadius;
        }
      } else {
        currentCartZ = parkedCartZ;
        cartGroup.position.z = parkedCartZ;
      }

      // Dynamic sensor emissive states (never fabricated)
      antennaEmissiveMat.emissive.setHex(rfOn ? 0x1d6fe8 : 0xef4444);
      antennaEmissiveMat.color.setHex(rfOn ? 0x1d6fe8 : 0xef4444);
      rfConeMat.opacity = rfOn ? 0.11 : 0.02;
      for (const c of rfCones) c.visible = rfOn;

      irLensMat.emissive.setHex(irOn ? 0x10b981 : 0x64748b);
      irLensMat.color.setHex(irOn ? 0x10b981 : 0x64748b);
      irBeamMat.color.setHex(irOn ? 0xf1573f : 0x736b62);
      irBeamMat.opacity = irOn ? 0.75 : 0.28;
      for (const { z, beam, lenses } of irHardware) {
        const interrupted = irOn && pct !== undefined && Math.abs(currentCartZ - z) <= 0.55;
        beam.visible = !interrupted;
        for (const lens of lenses) lens.material = interrupted ? brokenLensMat : irLensMat;
      }

      bleLedMat.emissive.setHex(bleOn ? 0x10b981 : 0x64748b);
      bleLedMat.color.setHex(bleOn ? 0x10b981 : 0x64748b);
      const toteId = selectedToteRef.current;
      const detailTote = currentPreset === 'TOTE' ? totesById.get(toteId) : undefined;
      updateVisibleHardware(currentPreset, detailTote);
      if (detailTote?.parent === cartGroup && !presetTriggerRef.current.active) {
        const cartStep = currentCartZ - previousCartZ;
        camera.position.z += cartStep;
        controls.target.z += cartStep;
      }

      // Smooth damped camera preset transition
      if (presetTriggerRef.current.active) {
        const p = cameraPresets[currentPreset];
        if (detailTote) {
          detailTote.localToWorld(_camGoalPos.set(0.3, 0.28, 1.54));
          detailTote.localToWorld(_camGoalTarget.set(0, 0.08, 0.17));
        } else {
          _camGoalPos.set(...p.pos);
          _camGoalTarget.set(...p.target);
        }
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoalPos.x, 6, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoalPos.y, 6, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoalPos.z, 6, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _camGoalTarget.x, 6, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _camGoalTarget.y, 6, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _camGoalTarget.z, 6, dt);
        if (camera.position.distanceTo(_camGoalPos) < 0.03) {
          camera.position.copy(_camGoalPos);
          controls.target.copy(_camGoalTarget);
          controls.target.copy(_camGoalTarget);
          presetTriggerRef.current.active = false;
        }
      }

      controls.update();
      updateCallouts(currentPreset, toteId);
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    if (isSoftwareGl) {
      renderer.render(scene, camera);
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      envTarget.dispose();
      floorTex.dispose();
      rfidTagTexture.dispose();
      bleImuTexture.dispose();
      irLensMat.dispose();
      brokenLensMat.dispose();
      for (const { sprite, line } of callouts) {
        sprite.material.map?.dispose();
        sprite.material.dispose();
        line.geometry.dispose();
        line.material.dispose();
      }
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
          else m.material.dispose();
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [cameraPresets, handleSelectPreset, initialPreset, liveLayout]);

  return (
    <section className="space-y-3" aria-label={liveLayout ? 'Live hardware layout' : 'Demo warehouse portal layout'}>
      <div
        className="relative w-full overflow-hidden rounded-xl border border-outline bg-inset"
        style={{ height: compactHeightPx }}
      >
        <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
        {webglUnavailable && liveLayout ? (
          <div className="absolute inset-0 grid place-items-center" role="img" aria-label="Square floor with Antenna 1 and Antenna 2 diagonally offset, a UHF RFID reader, and one cart holding a BLE-equipped tote with an RFID-tagged package">
            <div className="relative mt-11 aspect-square w-56 max-w-[85%] rounded-lg border-2 border-accent/30 bg-canvas shadow-sm">
              <span className="absolute -top-10 left-3 rounded-md bg-accent px-2 py-1 text-caption font-semibold text-white">{LIVE_ANTENNAS[0].label}</span>
              <span className="absolute top-0 left-1/2 h-1 w-14 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/75" />
              <span className="absolute right-3 bottom-3 rounded-md bg-accent px-2 py-1 text-caption font-semibold text-white">{LIVE_ANTENNAS[1].label}</span>
              <span className="absolute top-3 left-3 rounded-md border border-outline bg-white px-2 py-1 text-caption text-ink">UHF reader</span>
              <span className="absolute top-3 right-3 rounded-md border border-outline bg-white px-2 py-1 text-caption text-ink">BLE gateway</span>
              <div className="absolute inset-x-4 top-1/2 -translate-y-1/2 rounded-lg border border-outline bg-white px-2 py-1.5 text-center text-caption text-ink">
                <div className="font-semibold">Cart with a BLE-equipped tote</div>
                <div className="text-slate-600">Package with RFID tag</div>
              </div>
            </div>
          </div>
        ) : webglUnavailable && (
          <p className="absolute inset-0 grid place-items-center p-4 text-center text-xs text-slate-600">
            The 3D view is unavailable on this device.
          </p>
        )}
        {preset !== 'RACK' && (
          <span className="pointer-events-none absolute top-3 left-3 rounded-lg border border-outline bg-white/95 px-2.5 py-1 text-caption font-semibold text-slate-700">
            {liveLayout ? (preset === 'TOTE' || preset === 'EQUIPMENT' ? cameraPresets[preset].label : webglUnavailable ? 'Live layout' : 'Route preview')
              : preset === 'TOTE' ? selectedTote : cartProgressPct === undefined ? 'Hardware layout' : 'Demo motion'}
          </span>
        )}
      </div>

      {!webglUnavailable && (
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Portal view" className="warehouse-toggle-group flex flex-wrap items-center text-caption">
            {(liveLayout ? LIVE_VIEWS : DEMO_VIEWS).map((key) => (
              <button key={key} type="button" onClick={() => handleSelectPreset(key)} aria-pressed={preset === key} className="warehouse-toggle-option">
                {cameraPresets[key].label}
              </button>
            ))}
          </div>
          {liveLayout && (preset === 'ISO' || preset === 'TOP') && (
            <button
              type="button"
              onClick={() => setRoutePlaying((playing) => !playing)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-outline bg-white px-2.5 text-caption font-medium text-slate-700 hover:bg-inset"
              aria-label={routePlaying ? 'Pause route preview' : 'Play route preview'}
            >
              {routePlaying ? <Pause className="size-3.5" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
              {routePlaying ? 'Pause route' : 'Play route'}
            </button>
          )}
          <button type="button" onClick={() => setLabelsVisible((visible) => !visible)} aria-pressed={labelsVisible} className="warehouse-toggle-option border border-outline text-caption">
            Labels
          </button>
          <button type="button" onClick={() => handleSelectPreset(initialPreset)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-outline bg-white px-2.5 text-caption font-medium text-slate-700 hover:bg-inset" aria-label="Reset 3D camera view">
            <RotateCcw className="size-3" aria-hidden="true" /> Reset
          </button>
        </div>
      )}

      {liveLayout && (preset === 'EQUIPMENT' || webglUnavailable) && (
        <div role="group" aria-label="Inspect equipment" className="flex flex-wrap gap-2">
          {LIVE_EQUIPMENT.map(({ id, label, detail }) => (
            <button key={id} type="button" className="warehouse-toggle-option border border-outline text-caption"
              aria-pressed={inspected?.id === id} onClick={() => setInspected({ id, label, detail })}>
              {label}
            </button>
          ))}
        </div>
      )}

      {!webglUnavailable && !liveLayout && preset === 'TOTE' && (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-caption font-semibold text-slate-700">
            Tote
            <select className="warehouse-field" value={selectedTote} onChange={(event) => handleSelectPreset('TOTE', event.target.value, totePart)}>
              <optgroup label="Cart">
                {TOTE_IDS.slice(0, CART_TOTE_COUNT).map((id) => <option key={id}>{id}</option>)}
              </optgroup>
              <optgroup label="Rack">
                {TOTE_IDS.slice(CART_TOTE_COUNT).map((id) => <option key={id}>{id}</option>)}
              </optgroup>
            </select>
          </label>
          <div role="group" aria-label="Inspect component" className="warehouse-toggle-group flex flex-wrap text-caption">
            <button type="button" className="warehouse-toggle-option" aria-pressed={totePart === 'both'} onClick={() => handleSelectPreset('TOTE', selectedTote, 'both')}>Both</button>
            <button type="button" className="warehouse-toggle-option" data-tone="accent" aria-pressed={totePart === 'rfid'} onClick={() => handleSelectPreset('TOTE', selectedTote, 'rfid')}>RFID tag</button>
            <button type="button" className="warehouse-toggle-option" data-tone="accent" aria-pressed={totePart === 'ble'} onClick={() => handleSelectPreset('TOTE', selectedTote, 'ble')}>BLE beacon</button>
          </div>
        </div>
      )}

      <div aria-live="polite" className="empty:hidden">
        {inspected && (
          <div className="rounded-xl border border-outline bg-inset px-3.5 py-2.5 text-xs">
            <p className="font-semibold text-ink">{inspected.label}{inspected.id.startsWith('TOTE-') && ` · ${inspected.id}`}</p>
            <p className="mt-0.5 text-slate-600">{inspected.detail}</p>
          </div>
        )}
      </div>
    </section>
  );
};
