import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AGENTS_CATALOG } from '../engine/agentsCatalog';
import { AgentDefinition, AgentReport, AgentStatus } from '../engine/types';
import { ChevronDown, ChevronUp, Cpu, Layers, RotateCcw, ShieldAlert } from 'lucide-react';
import { useLocale } from '../i18n/LocaleContext';

interface Workspace3DProps {
  agentReports?: AgentReport[];
  isRunningDebate?: boolean;
  onSelectAgent?: (agent: AgentDefinition) => void;
}

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function getStatusColor(status: AgentStatus, stance?: string): number {
  if (status === 'LỖI' || stance === 'VETO') return 0xef4444;
  if (status === 'PHẢN BIỆN' || stance === 'SHORT') return 0xf59e0b;
  if (stance === 'LONG' || status === 'HOÀN TẤT') return 0x10b981;
  if (status === 'PHÂN TÍCH' || status === 'THU THẬP') return 0x06b6d4;
  return 0x3b82f6;
}

export const Workspace3D: React.FC<Workspace3DProps> = ({
  agentReports = [],
  isRunningDebate = false,
  onSelectAgent,
}) => {
  const { locale, t, td } = useLocale();
  const mountRef = useRef<HTMLDivElement>(null);
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [selectedAgent, setSelectedAgent] = useState<AgentDefinition>(AGENTS_CATALOG[14]); // AG-15 Synthesis default
  const [ringFilter, setRingFilter] = useState<0 | 1 | 2 | 3>(0);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const cameraPresetRef = useRef<(preset: 'overview' | 'top' | 'risk') => void>(() => {});
  const onSelectRef = useRef(onSelectAgent);
  onSelectRef.current = onSelectAgent;

  const reportsById = new Map<string, AgentReport>();
  for (const r of agentReports) reportsById.set(r.agentId, r);

  const getAgentStatus = (ag: AgentDefinition): AgentStatus => {
    if (isRunningDebate) {
      if (ag.ring === 1) return 'THU THẬP';
      if (ag.ring === 2) return 'PHÂN TÍCH';
      return 'PHẢN BIỆN';
    }
    const rep = reportsById.get(ag.id);
    if (!rep) return 'CHỜ';
    if (!rep.dataAvailable && ag.id !== 'AGENT_10_MACRO' && ag.id !== 'AGENT_06_ONCHAIN') return 'LỖI';
    return 'HOÀN TẤT';
  };

  useEffect(() => {
    if (viewMode !== '3d' || !mountRef.current) return;
    const container = mountRef.current;
    const width = Math.max(300, container.clientWidth);
    const height = Math.max(360, container.clientHeight);
    const isSoftwareGl = detectSoftwareGl();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('Thiết bị không hỗ trợ WebGL — tự động chuyển sang chế độ 2D.');
      setViewMode('2d');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = false;
    container.replaceChildren();
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a0908);
    scene.fog = new THREE.FogExp2(0x0a0908, 0.028);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(46, width / height, 0.1, 120);
    camera.position.set(0, 10.5, 16.5);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 7;
    controls.maxDistance = 28;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.target.set(0, 0.5, 0);

    // 3-point warm sovereign lighting
    const hemi = new THREE.HemisphereLight(0xfbbf24, 0x1c1917, 0.9);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfff1e0, 1.5);
    keyLight.position.set(8, 14, 10);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xfb923c, 1.15);
    rimLight.position.set(-10, 6, -8);
    scene.add(rimLight);

    // Ground schematic grid & radial floor plate
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x12100e,
      roughness: 0.78,
      metalness: 0.2,
    });
    const floorDisc = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 12.8, 0.2, 48), floorMat);
    floorDisc.position.y = -0.3;
    scene.add(floorDisc);

    const gridHelper = new THREE.GridHelper(24, 24, 0x292524, 0x171411);
    gridHelper.position.y = -0.18;
    scene.add(gridHelper);

    // Ring tracks on floor
    [3.8, 6.6, 9.2].forEach((radius, idx) => {
      const ringGeo = new THREE.RingGeometry(radius - 0.03, radius + 0.03, 64);
      const ringMat = new THREE.MeshBasicMaterial({
        color: idx === 2 ? 0xef4444 : idx === 1 ? 0xf59e0b : 0xfbbf24,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.35,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.rotation.x = -Math.PI / 2;
      ringMesh.position.y = -0.15;
      scene.add(ringMesh);
    });

    // Composite Central Intelligence Core (3-part assembly)
    const coreGroup = new THREE.Group();
    const coreCrystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.15, 0),
      new THREE.MeshPhysicalMaterial({
        color: 0xfbbf24,
        emissive: 0x78350f,
        emissiveIntensity: 0.72,
        metalness: 0.42,
        roughness: 0.14,
        clearcoat: 1.0,
      })
    );
    coreCrystal.position.y = 1.6;
    coreGroup.add(coreCrystal);

    const coreGyroOuter = new THREE.Mesh(
      new THREE.TorusGeometry(1.65, 0.06, 12, 48),
      new THREE.MeshStandardMaterial({ color: 0xd6d3d1, metalness: 0.9, roughness: 0.2 })
    );
    coreGyroOuter.position.y = 1.6;
    coreGyroOuter.rotation.x = Math.PI / 3;
    coreGroup.add(coreGyroOuter);

    const corePedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.35, 0.55, 16),
      new THREE.MeshStandardMaterial({ color: 0x292524, metalness: 0.65, roughness: 0.35 })
    );
    corePedestal.position.y = 0.15;
    coreGroup.add(corePedestal);
    scene.add(coreGroup);

    // 15 Orbital Agent Nodes (composite 3-part assembly + invisible raycast proxy)
    const interactables: THREE.Object3D[] = [];
    const nodeGroups: Array<{ agent: AgentDefinition; group: THREE.Group; baseMat: THREE.MeshStandardMaterial }> = [];

    const ringCounts: Record<number, AgentDefinition[]> = { 1: [], 2: [], 3: [] };
    AGENTS_CATALOG.forEach((a) => ringCounts[a.ring].push(a));

    AGENTS_CATALOG.forEach((agent) => {
      const list = ringCounts[agent.ring];
      const idxInRing = list.indexOf(agent);
      const radius = agent.ring === 1 ? 3.8 : agent.ring === 2 ? 6.6 : 9.2;
      const angle = (idxInRing / list.length) * Math.PI * 2 + agent.ring * 0.4;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;

      const rep = reportsById.get(agent.id);
      const st = getAgentStatus(agent);
      const colorHex = getStatusColor(st, rep?.stance);

      const g = new THREE.Group();
      g.position.set(x, 0, z);

      const pedestal = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.55, 0.25, 16),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.4 })
      );
      pedestal.position.y = 0.05;
      g.add(pedestal);

      const headMat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: agent.hasVetoPower ? 0.45 : 0.25,
        metalness: 0.45,
        roughness: 0.2,
      });
      const head = new THREE.Mesh(
        agent.hasVetoPower ? new THREE.DodecahedronGeometry(0.42, 0) : new THREE.CylinderGeometry(0.28, 0.36, 0.72, 12),
        headMat
      );
      head.position.y = 0.72;
      g.add(head);

      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.54, 0.03, 8, 24),
        new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.8, roughness: 0.25 })
      );
      halo.rotation.x = Math.PI / 2;
      halo.position.y = 0.22;
      g.add(halo);

      // Raycast proxy mesh on layer 1
      const proxy = new THREE.Mesh(
        new THREE.CylinderGeometry(0.7, 0.7, 1.6, 8),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      proxy.position.y = 0.7;
      proxy.layers.set(1);
      proxy.userData.agent = agent;
      g.add(proxy);
      interactables.push(proxy);

      // Data link filament to core
      const points = [
        new THREE.Vector3(0, 1.5, 0),
        new THREE.Vector3(x * 0.5, 1.35, z * 0.5),
        new THREE.Vector3(x, 0.65, z),
      ];
      const curve = new THREE.QuadraticBezierCurve3(points[0], points[1], points[2]);
      const lineGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(16));
      const lineMat = new THREE.LineBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.42,
      });
      scene.add(new THREE.Line(lineGeo, lineMat));

      scene.add(g);
      nodeGroups.push({ agent, group: g, baseMat: headMat });
    });

    // Software-WebGL safe rendering loop (on-demand + afterDraw pacing)
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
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

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        controls.update();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    // Raycasting click/tap handler
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();

    const handlePick = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(interactables, false);
      if (hits.length > 0) {
        const picked = hits[0].object.userData.agent as AgentDefinition;
        if (picked) {
          setSelectedAgent(picked);
          onSelectRef.current?.(picked);
          nodeGroups.forEach(({ agent, group }) => {
            const s = agent.id === picked.id ? 1.25 : 1.0;
            group.scale.set(s, s, s);
          });
          requestRender();
        }
      }
    };

    const onClickCanvas = (e: MouseEvent) => handlePick(e.clientX, e.clientY);
    renderer.domElement.addEventListener('click', onClickCanvas);

    cameraPresetRef.current = (preset) => {
      if (preset === 'overview') {
        camera.position.set(0, 10.5, 16.5);
        controls.target.set(0, 0.5, 0);
      } else if (preset === 'top') {
        camera.position.set(0, 21, 0.1);
        controls.target.set(0, 0, 0);
      } else {
        camera.position.set(8.5, 5.5, 11.5);
        controls.target.set(0, 0.8, 0);
      }
      requestRender();
    };

    const onControlsChange = () => requestRender();
    controls.addEventListener('change', onControlsChange);

    const onResize = () => {
      if (!mountRef.current || disposed) return;
      const w = Math.max(300, mountRef.current.clientWidth);
      const h = Math.max(360, mountRef.current.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    window.addEventListener('resize', onResize);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('WebGL tạm ngưng — chuyển sang chế độ 2D ổn định.');
      setViewMode('2d');
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', onResize);
      controls.removeEventListener('change', onControlsChange);
      renderer.domElement.removeEventListener('click', onClickCanvas);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      controls.dispose();
      renderer.dispose();
    };
  }, [viewMode, isRunningDebate, agentReports.length]);

  const selectedReport = reportsById.get(selectedAgent.id);
  const filteredAgents = ringFilter === 0 ? AGENTS_CATALOG : AGENTS_CATALOG.filter((a) => a.ring === ringFilter);

  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-xl border border-stone-800 bg-[#0A0908]" style={{ minHeight: 460 }}>
        {/* Top Minimal Overlay Bar */}
        <div className="absolute top-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
          <div className="pointer-events-auto rounded-lg border border-stone-800 bg-[#12100E]/95 px-3 py-2">
            <div className="text-xs font-semibold text-amber-300">
              {t('Trung tâm Chỉ huy 3D Nexus Core', 'Nexus Core 3D Command Center')}
            </div>
            <div className="text-[11px] text-stone-400">
              {t(
                '15 Tác nhân Độc lập · Chạm vào khối 3D hoặc chọn bên dưới để kiểm tra',
                '15 Independent Agents · Click 3D nodes or select below to inspect'
              )}
            </div>
          </div>
          <div className="pointer-events-auto flex items-center gap-1.5 rounded-lg border border-stone-800 bg-[#12100E]/95 p-1">
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors min-h-[36px] ${
                viewMode === '3d'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                  : 'text-stone-400 hover:text-stone-100'
              }`}
            >
              {t('Chế độ 3D', '3D View')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('2d')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors min-h-[36px] ${
                viewMode === '2d'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                  : 'text-stone-400 hover:text-stone-100'
              }`}
            >
              {t('Sơ đồ 2D', '2D Map')}
            </button>
          </div>
        </div>

        {/* Canvas or 2D Schematic */}
        {viewMode === '3d' ? (
          <div
            ref={mountRef}
            data-testid="nexus-3d-canvas"
            className="w-full h-[460px] lg:h-[520px] cursor-grab active:cursor-grabbing"
          />
        ) : (
          <div className="p-4 pt-20 pb-24 min-h-[460px] bg-[#0A0908]">
            {webglError && (
              <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
                {webglError}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {filteredAgents.map((ag) => {
                const rep = reportsById.get(ag.id);
                const st = getAgentStatus(ag);
                const active = selectedAgent.id === ag.id;
                return (
                  <button
                    key={ag.id}
                    type="button"
                    onClick={() => {
                      setSelectedAgent(ag);
                      onSelectAgent?.(ag);
                    }}
                    className={`text-left rounded-lg border p-3 transition-colors ${
                      active
                        ? 'border-amber-500/60 bg-amber-950/20'
                        : 'border-stone-800 bg-[#12100E] hover:border-stone-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-amber-400">{ag.code}</span>
                      <span className="text-[11px] font-medium text-stone-300">
                        {rep ? `${rep.stance} · ${rep.confidence}%` : td(st)}
                      </span>
                    </div>
                    <div className="mt-1 text-xs font-semibold text-stone-100 truncate">
                      {locale === 'en' ? ag.nameEn || ag.nameVi : ag.nameVi}
                    </div>
                    <div className="mt-0.5 text-[11px] text-stone-400 line-clamp-1">
                      {locale === 'en' ? ag.roleEn || ag.roleVi : ag.roleVi}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Collapsible Bottom Control Dock (Zero Center Occlusion) */}
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[min(94%,740px)]">
          <div className="flex justify-center mb-1.5">
            <button
              type="button"
              onClick={() => setDockCollapsed((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-[#12100E]/95 px-3 py-1 text-[11px] font-medium text-stone-300 hover:text-stone-100"
            >
              {dockCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              <span>{dockCollapsed ? t('Mở thanh điều khiển 3D', 'Expand 3D Controls') : t('Thu gọn', 'Collapse')}</span>
            </button>
          </div>
          {!dockCollapsed && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-800 bg-[#12100E]/95 px-3 py-2">
              <div className="flex items-center gap-1 overflow-x-auto">
                {[
                  { id: 0 as const, label: t('Tất cả (15)', 'All (15)') },
                  { id: 1 as const, label: t('Vòng 1: Tình báo', 'Ring 1: Intel') },
                  { id: 2 as const, label: t('Vòng 2: Định lượng', 'Ring 2: Quant') },
                  { id: 3 as const, label: t('Vòng 3: Rủi ro', 'Ring 3: Risk') },
                ].map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setRingFilter(r.id)}
                    className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md whitespace-nowrap transition-colors ${
                      ringFilter === r.id ? 'bg-amber-500/15 text-amber-300' : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              {viewMode === '3d' && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => cameraPresetRef.current('overview')}
                    className="inline-flex items-center gap-1 rounded-md border border-stone-700 px-2.5 py-1 text-[11px] text-stone-300 hover:bg-stone-800 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{t('Góc chuẩn', 'Default')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => cameraPresetRef.current('top')}
                    className="inline-flex items-center gap-1 rounded-md border border-stone-700 px-2.5 py-1 text-[11px] text-stone-300 hover:bg-stone-800 whitespace-nowrap"
                  >
                    <Layers className="w-3 h-3" />
                    <span>{t('Nhìn từ trên', 'Top View')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => cameraPresetRef.current('risk')}
                    className="inline-flex items-center gap-1 rounded-md border border-stone-700 px-2.5 py-1 text-[11px] text-stone-300 hover:bg-stone-800 whitespace-nowrap"
                  >
                    <ShieldAlert className="w-3 h-3" />
                    <span>{t('Cổng Rủi ro', 'Risk Gate')}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Selected Agent Inspector Card */}
      <div className="rounded-xl border border-stone-800 bg-[#12100E] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-3">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-stone-100">
                {selectedAgent.code} · {locale === 'en' ? selectedAgent.nameEn || selectedAgent.nameVi : selectedAgent.nameVi}
              </h3>
              <p className="text-xs text-stone-400">
                {locale === 'en' ? selectedAgent.roleEn || selectedAgent.roleVi : selectedAgent.roleVi}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
            <span className="text-stone-400">{t('Vòng:', 'Ring:')} {selectedAgent.ring}</span>
            {selectedAgent.hasVetoPower && (
              <span className="font-semibold text-rose-400">{t('Có quyền Phủ quyết', 'Veto Authority')}</span>
            )}
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <div className="font-semibold text-stone-300 mb-1">
              {t('Nhiệm vụ & Đầu vào dữ liệu', 'Mandate & Data Inputs')}
            </div>
            <p className="text-stone-400 leading-relaxed">{selectedAgent.descriptionVi}</p>
            <div className="mt-2 text-stone-500">
              {t('Dữ liệu đầu vào:', 'Inputs:')} {selectedAgent.inputsRequired.join(' · ')}
            </div>
          </div>
          <div>
            <div className="font-semibold text-stone-300 mb-1">
              {t('Báo cáo Phiên gần nhất', 'Latest Session Report')}
            </div>
            {selectedReport ? (
              <div className="space-y-1.5">
                <div className="font-mono text-amber-300">
                  {t('Lập trường:', 'Stance:')} {selectedReport.stance} · {t('Độ tin cậy:', 'Confidence:')} {selectedReport.confidence}%
                </div>
                <p className="text-stone-300 leading-relaxed">{selectedReport.thesis}</p>
                <div className="text-orange-300/90">
                  {t('Vô hiệu hóa:', 'Invalidation:')} {selectedReport.invalidationCondition}
                </div>
              </div>
            ) : (
              <p className="text-stone-400">
                {t(
                  'Chưa có phiên phân tích nào được chạy. Chọn một đồng coin và nhấn "Phân tích Đa tác nhân" để kích hoạt Agent này.',
                  'No analysis session executed yet. Select a coin and run Multi-Agent Debate to activate this agent.'
                )}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
