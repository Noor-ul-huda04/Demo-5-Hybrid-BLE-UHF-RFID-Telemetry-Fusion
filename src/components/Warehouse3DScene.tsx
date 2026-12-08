import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, Eye, RotateCcw } from 'lucide-react';

type CameraPresetId = 'ISO' | 'PORTAL' | 'RACK' | 'TOP';

interface InspectedNodeInfo {
  id: string;
  label: string;
  detail: string;
}

interface Warehouse3DSceneProps {
  cartProgressPct?: number;
  rfidActive?: boolean;
  irActive?: boolean;
  bleOnline?: boolean;
  showTopologyLabels?: boolean;
  compactHeightPx?: number;
}

const CAMERA_PRESETS: Record<
  CameraPresetId,
  { label: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  ISO: { label: 'Isometric', pos: [6.4, 4.4, 6.2], target: [0.9, 1.15, 0] },
  PORTAL: { label: 'Portal', pos: [0.1, 2.0, 6.4], target: [0.2, 1.25, 0] },
  RACK: { label: 'Rack 2.5m', pos: [6.5, 2.7, 3.8], target: [2.4, 1.2, 0] },
  TOP: { label: 'Top Plan', pos: [0.9, 9.2, 0.2], target: [0.9, 0, 0] },
};

// Pre-allocated math helpers (zero per-frame allocations)
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();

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

function createWarehouseFloorTexture(maxAnisotropy: number): THREE.CanvasTexture {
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

  // Dock-door portal transit aisle lane (center strip along Z)
  ctx.fillStyle = 'rgba(29, 111, 232, 0.08)';
  ctx.fillRect(360, 0, 220, 1024);

  // Yellow safety border lines flanking portal transit lane
  ctx.fillStyle = '#d97706';
  ctx.fillRect(352, 0, 8, 1024);
  ctx.fillRect(580, 0, 8, 1024);

  // 2.5m standoff rack exclusion zone hatching on right (+X)
  ctx.fillStyle = 'rgba(239, 68, 68, 0.07)';
  ctx.fillRect(680, 220, 260, 584);
  ctx.strokeStyle = 'rgba(220, 38, 38, 0.35)';
  ctx.lineWidth = 4;
  ctx.strokeRect(680, 220, 260, 584);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export const Warehouse3DScene: React.FC<Warehouse3DSceneProps> = ({
  cartProgressPct = 50,
  rfidActive = true,
  irActive = true,
  bleOnline = true,
  showTopologyLabels = false,
  compactHeightPx = 310,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [preset, setPreset] = useState<CameraPresetId>(showTopologyLabels ? 'ISO' : 'PORTAL');
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [inspected, setInspected] = useState<InspectedNodeInfo>({
    id: 'PORTAL-DOCK-01',
    label: 'Dock-Door Hybrid Portal',
    detail: '4 UHF Antennas · Dual IR Optical Gates · 2.5m Stray Rack Zone',
  });

  // Mutable live props mirrored into refs so React updates never tear down WebGL
  const propsRef = useRef({ cartProgressPct, rfidActive, irActive, bleOnline });
  propsRef.current = { cartProgressPct, rfidActive, irActive, bleOnline };

  const presetTriggerRef = useRef<{ id: CameraPresetId; active: boolean }>({
    id: showTopologyLabels ? 'ISO' : 'PORTAL',
    active: false,
  });

  const handleSelectPreset = (next: CameraPresetId) => {
    setPreset(next);
    presetTriggerRef.current = { id: next, active: true };
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(300, container.clientWidth);
    const height = Math.max(220, container.clientHeight);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xeef3f9);
    scene.fog = new THREE.Fog(0xeef3f9, 14, 34);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 60);
    const initPreset = CAMERA_PRESETS[showTopologyLabels ? 'ISO' : 'PORTAL'];
    camera.position.set(...initPreset.pos);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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
    const floorTex = createWarehouseFloorTexture(maxAniso);
    const floorGeo = new THREE.PlaneGeometry(16, 14);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.78,
      metalness: 0.06,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    const inspectables: THREE.Object3D[] = [];
    const registerInspectable = (obj: THREE.Object3D, info: InspectedNodeInfo) => {
      obj.userData.inspectInfo = info;
      inspectables.push(obj);
    };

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
    const irBeamMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const toteBlueMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, metalness: 0.08, roughness: 0.68 });
    const toteLidMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.12, roughness: 0.72 });
    const strayToteMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.1, roughness: 0.65 });
    const bleTagMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 0.45,
      roughness: 0.3,
    });
    const rubberWheelMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.05, roughness: 0.9 });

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

    // 4 Directional UHF Patch Antennas (ANT-1..4) + translucent RF propagation cones
    const antSpecs = [
      { id: 'ANT-1', pos: [-1.18, 2.45, 0.12] as const, rot: [0.32, 0, -0.45] as const, zone: 'Upper Entry Left' },
      { id: 'ANT-2', pos: [1.18, 2.45, 0.12] as const, rot: [0.32, 0, 0.45] as const, zone: 'Upper Entry Right' },
      { id: 'ANT-3', pos: [-1.18, 1.35, -0.1] as const, rot: [0, 0, -Math.PI / 2] as const, zone: 'Mid Exit Left' },
      { id: 'ANT-4', pos: [1.18, 1.35, -0.1] as const, rot: [0, 0, Math.PI / 2] as const, zone: 'Mid Exit Right' },
    ];
    const antConeGeo = new THREE.ConeGeometry(0.85, 2.1, 20, 1, true);
    const antFaceGeo = new THREE.BoxGeometry(0.3, 0.3, 0.06);
    const antLedGeo = new THREE.BoxGeometry(0.18, 0.04, 0.02);
    const rfCones: THREE.Mesh[] = [];

    antSpecs.forEach((spec) => {
      const antGroup = new THREE.Group();
      antGroup.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
      antGroup.rotation.set(spec.rot[0], spec.rot[1], spec.rot[2]);

      const panel = new THREE.Mesh(antFaceGeo, antennaHousingMat);
      panel.castShadow = true;
      const led = new THREE.Mesh(antLedGeo, antennaEmissiveMat);
      led.position.set(0, 0.08, 0.035);
      const cone = new THREE.Mesh(antConeGeo, rfConeMat);
      cone.position.set(0, -1.05, 0.25);
      cone.rotation.x = Math.PI;
      rfCones.push(cone);

      antGroup.add(panel, led, cone);
      registerInspectable(panel, {
        id: spec.id,
        label: `UHF Patch Antenna ${spec.id}`,
        detail: `${spec.zone} · Circularly Polarized 902–928 MHz`,
      });
      portalGroup.add(antGroup);
    });
    registerInspectable(lintel, {
      id: 'RDR-PORTAL-01',
      label: 'GAO 4-Port UHF Reader & Gantry',
      detail: 'Tracks RSSI slope, read rate & sequential antenna progression',
    });
    scene.add(portalGroup);

    // =========================================================================
    // 2. DUAL IR OPTICAL GATE BOLLARDS (IR-GATE-1 & IR-GATE-2)
    // =========================================================================
    const irGroup = new THREE.Group();
    const irBeamLines: THREE.Mesh[] = [];
    const bollardGeo = new THREE.CylinderGeometry(0.06, 0.075, 1.05, 16);
    const lensGeo = new THREE.SphereGeometry(0.045, 12, 12);
    const beamGeo = new THREE.CylinderGeometry(0.012, 0.012, 2.45, 8);
    beamGeo.rotateZ(Math.PI / 2);

    [-0.75, 0.75].forEach((zOffset, idx) => {
      const gateId = idx === 0 ? 'IR-GATE-1' : 'IR-GATE-2';
      const bLeft = new THREE.Mesh(bollardGeo, irBollardMat);
      bLeft.position.set(-1.26, 0.525, zOffset);
      bLeft.castShadow = true;
      const bRight = new THREE.Mesh(bollardGeo, irBollardMat);
      bRight.position.set(1.26, 0.525, zOffset);
      bRight.castShadow = true;

      const lensL = new THREE.Mesh(lensGeo, irLensMat);
      lensL.position.set(-1.21, 0.78, zOffset);
      const lensR = new THREE.Mesh(lensGeo, irLensMat);
      lensR.position.set(1.21, 0.78, zOffset);

      const beam = new THREE.Mesh(beamGeo, irBeamMat);
      beam.position.set(0, 0.78, zOffset);
      irBeamLines.push(beam);

      registerInspectable(bLeft, {
        id: gateId,
        label: `Optical Curtain ${gateId}`,
        detail: idx === 0 ? 'Entry Gate (z = -0.75m) · Sequence 1→2 = Inbound' : 'Exit Gate (z = +0.75m) · Sequence 2→1 = Outbound',
      });
      registerInspectable(bRight, {
        id: gateId,
        label: `Optical Curtain ${gateId}`,
        detail: idx === 0 ? 'Entry Gate (z = -0.75m) · Sequence 1→2 = Inbound' : 'Exit Gate (z = +0.75m) · Sequence 2→1 = Outbound',
      });
      irGroup.add(bLeft, bRight, lensL, lensR, beam);
    });
    scene.add(irGroup);

    // =========================================================================
    // 3. COMPOSITE ROLLING TOTE CART + 4 STACKED TOTES + WHEELS
    // =========================================================================
    const cartGroup = new THREE.Group();
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.08, 1.24), darkSteelMat);
    deck.position.set(0, 0.22, 0);
    deck.castShadow = true;
    deck.receiveShadow = true;
    cartGroup.add(deck);

    // Push Handle (uprights + crossbar)
    const handlePostGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.9, 10);
    const hLeft = new THREE.Mesh(handlePostGeo, aluminumMat);
    hLeft.position.set(-0.38, 0.68, -0.58);
    const hRight = new THREE.Mesh(handlePostGeo, aluminumMat);
    hRight.position.set(0.38, 0.68, -0.58);
    const hBar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.8, 10), darkSteelMat);
    hBar.rotation.z = Math.PI / 2;
    hBar.position.set(0, 1.12, -0.58);
    cartGroup.add(hLeft, hRight, hBar);

    // 4 Caster Wheels
    const wheelMeshes: THREE.Mesh[] = [];
    const wheelGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.06, 16);
    wheelGeo.rotateZ(Math.PI / 2);
    [
      [-0.39, 0.11, -0.45],
      [0.39, 0.11, -0.45],
      [-0.39, 0.11, 0.45],
      [0.39, 0.11, 0.45],
    ].forEach(([wx, wy, wz]) => {
      const wheel = new THREE.Mesh(wheelGeo, rubberWheelMat);
      wheel.position.set(wx, wy, wz);
      wheel.castShadow = true;
      wheelMeshes.push(wheel);
      cartGroup.add(wheel);
    });

    // 4 Stacked Composite Totes with BLE Sensor Pucks
    const toteBodyGeo = new THREE.BoxGeometry(0.76, 0.34, 0.5);
    const toteRimGeo = new THREE.BoxGeometry(0.8, 0.05, 0.54);
    const blePuckGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.02, 12);
    blePuckGeo.rotateX(Math.PI / 2);

    [
      { z: -0.28, y: 0.44, id: 'TOTE-01' },
      { z: 0.28, y: 0.44, id: 'TOTE-02' },
      { z: -0.28, y: 0.83, id: 'TOTE-03' },
      { z: 0.28, y: 0.83, id: 'TOTE-04' },
    ].forEach((tSpec) => {
      const toteSub = new THREE.Group();
      toteSub.position.set(0, tSpec.y, tSpec.z);
      const body = new THREE.Mesh(toteBodyGeo, toteBlueMat);
      body.castShadow = true;
      const lid = new THREE.Mesh(toteRimGeo, toteLidMat);
      lid.position.set(0, 0.18, 0);
      const puck = new THREE.Mesh(blePuckGeo, bleTagMat);
      puck.position.set(-0.22, 0.04, 0.26);
      toteSub.add(body, lid, puck);
      registerInspectable(body, {
        id: tSpec.id,
        label: `Moving Cart Tote (${tSpec.id})`,
        detail: 'Paired UHF EPC + BLE 3-Axis IMU Beacon · Active Portal Transit',
      });
      cartGroup.add(toteSub);
    });
    scene.add(cartGroup);

    // =========================================================================
    // 4. 2.5m LATERAL STEEL STORAGE RACK (Stationary Stray Zone at x = +2.85)
    // =========================================================================
    const rackGroup = new THREE.Group();
    rackGroup.position.set(2.85, 0, 0);
    const rackPostGeo = new THREE.BoxGeometry(0.08, 2.5, 0.08);
    [
      [-0.45, -1.1],
      [0.45, -1.1],
      [-0.45, 1.1],
      [0.45, 1.1],
    ].forEach(([rx, rz]) => {
      const rp = new THREE.Mesh(rackPostGeo, darkSteelMat);
      rp.position.set(rx, 1.25, rz);
      rp.castShadow = true;
      rackGroup.add(rp);
    });

    const shelfGeo = new THREE.BoxGeometry(0.98, 0.06, 2.3);
    [0.25, 1.15, 2.05].forEach((sy) => {
      const shelf = new THREE.Mesh(shelfGeo, gantryTrimMat);
      shelf.position.set(0, sy, 0);
      shelf.receiveShadow = true;
      rackGroup.add(shelf);
    });

    // Stationary stray-risk totes sitting on 2.5m rack
    [
      { y: 0.45, z: -0.55, id: 'TOTE-05' },
      { y: 0.45, z: 0.5, id: 'TOTE-06' },
      { y: 1.35, z: -0.45, id: 'TOTE-07' },
      { y: 1.35, z: 0.55, id: 'TOTE-08' },
    ].forEach((st) => {
      const sBox = new THREE.Mesh(toteBodyGeo, strayToteMat);
      sBox.position.set(0, st.y, st.z);
      sBox.castShadow = true;
      registerInspectable(sBox, {
        id: st.id,
        label: `Stationary Rack Tote (${st.id})`,
        detail: '2.5m lateral standoff · RF multipath stray candidate (Zero BLE IMU / Zero IR)',
      });
      rackGroup.add(sBox);
    });
    scene.add(rackGroup);

    // Controls & Raycaster
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...initPreset.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 2.6;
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
      const hits = raycaster.intersectObjects(inspectables, false);
      if (hits.length > 0 && hits[0].object.userData.inspectInfo) {
        setInspected(hits[0].object.userData.inspectInfo as InspectedNodeInfo);
      }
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
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let disposed = false;
    let frameId = 0;
    let lastTime = performance.now();
    let currentCartZ = 0;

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

      // Damped cart transit along portal Z-axis (-2.4m .. +2.4m)
      const clampedPct = Math.max(0, Math.min(100, pct));
      const targetZ = ((clampedPct - 50) / 50) * 2.35;
      const prevZ = currentCartZ;
      currentCartZ = THREE.MathUtils.damp(currentCartZ, targetZ, 7, dt);
      cartGroup.position.z = currentCartZ;
      const dz = currentCartZ - prevZ;
      for (const w of wheelMeshes) {
        w.rotation.x += dz / 0.11;
      }

      // Dynamic sensor emissive states (never fabricated)
      antennaEmissiveMat.emissive.setHex(rfOn ? 0x1d6fe8 : 0xef4444);
      antennaEmissiveMat.color.setHex(rfOn ? 0x1d6fe8 : 0xef4444);
      rfConeMat.opacity = rfOn ? 0.11 : 0.02;
      for (const c of rfCones) c.visible = rfOn;

      irLensMat.emissive.setHex(irOn ? 0x10b981 : 0x64748b);
      irLensMat.color.setHex(irOn ? 0x10b981 : 0x64748b);
      irBeamMat.color.setHex(irOn ? 0xef4444 : 0x94a3b8);
      irBeamMat.opacity = irOn ? 0.65 : 0.15;
      for (const b of irBeamLines) b.visible = irOn;

      bleTagMat.emissive.setHex(bleOn ? 0x10b981 : 0xf59e0b);
      bleTagMat.color.setHex(bleOn ? 0x10b981 : 0xf59e0b);

      // Smooth damped camera preset transition
      if (presetTriggerRef.current.active) {
        const p = CAMERA_PRESETS[presetTriggerRef.current.id];
        _camGoalPos.set(...p.pos);
        _camGoalTarget.set(...p.target);
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoalPos.x, 6, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoalPos.y, 6, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoalPos.z, 6, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _camGoalTarget.x, 6, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _camGoalTarget.y, 6, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _camGoalTarget.z, 6, dt);
        if (camera.position.distanceTo(_camGoalPos) < 0.03) {
          camera.position.copy(_camGoalPos);
          controls.target.copy(_camGoalTarget);
          presetTriggerRef.current.active = false;
        }
      }

      controls.update();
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
  }, [showTopologyLabels]);

  return (
    <div
      className="relative w-full rounded-xl border border-slate-200 bg-[#eef3f9] overflow-hidden select-none"
      style={{ height: `${compactHeightPx}px` }}
      role="region"
      aria-label="Interactive 3D Warehouse Dock-Door Portal and 2.5m Rack Topology"
    >
      {/* Dedicated isolated WebGL canvas mount container */}
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Minimal Top-Left Spec Badge (Zero side-panel clutter) */}
      <div className="pointer-events-none absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2">
        <div className="bg-white/95 border border-slate-200 rounded-lg px-2.5 py-1 text-[11px] font-mono text-slate-800 shadow-xs truncate">
          <span className="font-semibold text-[#0D2144]">{inspected.id}</span> · {inspected.label}
        </div>
        <button
          type="button"
          onClick={() => handleSelectPreset(showTopologyLabels ? 'ISO' : 'PORTAL')}
          className="pointer-events-auto inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/95 border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50 shadow-xs"
          aria-label="Reset 3D camera view"
        >
          <RotateCcw className="w-3 h-3" />
          Reset
        </button>
      </div>

      {/* Single Collapsible Bottom Control Dock (Zero backdrop-filter over WebGL) */}
      <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 w-[calc(100%-20px)] max-w-[540px] flex flex-col items-center">
        <button
          type="button"
          onClick={() => setHudCollapsed((c) => !c)}
          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-t-md bg-white border border-b-0 border-slate-200 text-[10px] font-medium text-slate-700 hover:text-slate-900"
          aria-expanded={!hudCollapsed}
        >
          {hudCollapsed ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          {hudCollapsed ? 'Show 3D Controls' : 'Hide Controls'}
        </button>

        {!hudCollapsed && (
          <div className="w-full bg-white/95 border border-slate-200 rounded-xl px-3 py-2 shadow-sm flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1 flex-wrap">
              {(Object.keys(CAMERA_PRESETS) as CameraPresetId[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleSelectPreset(key)}
                  className={`px-2 py-1 rounded-md font-medium transition-colors ${
                    preset === key
                      ? 'bg-[#1D6FE8] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {CAMERA_PRESETS[key].label}
                </button>
              ))}
            </div>
            <div className="inline-flex items-center gap-1.5 text-[10px] font-mono text-slate-600 truncate max-w-[230px]">
              <Eye className="w-3 h-3 text-[#1D6FE8] shrink-0" />
              <span className="truncate" title={inspected.detail}>
                {inspected.detail}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
