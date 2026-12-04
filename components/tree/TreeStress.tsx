"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { generateTree, type TreeForm } from "@/lib/tree/generateTree";
import {
  FOG_COLOR,
  FOG_DENSITY,
  GROUND_COLOR,
  LEAF_FRAGMENT,
  LEAF_VERTEX,
  SKY_COLOR,
  SUN_COLOR,
  SUN_DIR,
  buildBranchGeometry,
  buildLeafGeometry,
  createBarkTexture,
  createLeafAtlas,
} from "@/components/tree/TreeScene";

interface BenchResult {
  n: number;
  leaves: number;
  genMs: number;
  ms: number;
  fpsEstimate: number;
}

interface StressStats {
  n: number;
  form: string;
  density: number;
  leaves: number;
  genMs: number;
  fps: number;
}

const FORMS: TreeForm[] = [
  "umbrella",
  "layered",
  "tall",
  "columnar",
  "conical",
  "weeping",
  "ancient",
];

/**
 * 多树压力测试：单渲染器、共享材质与纹理，可配 ?n= 树量与 ?density= 叶密度。
 * 暴露 window.__benchRender(frames) 做同步渲染计时（绕过 rAF 节流）。
 */
export default function TreeStress() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [stats, setStats] = useState<StressStats | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const params = new URLSearchParams(window.location.search);
    const n = Math.max(1, Math.min(40, Number(params.get("n") ?? 6) || 6));
    const density = Math.max(0.05, Math.min(1, Number(params.get("density") ?? 1) || 1));
    const camScale = Math.max(0.3, Math.min(2, Number(params.get("cam") ?? 1) || 1));
    const formParam = params.get("form");
    const form: TreeForm = FORMS.includes(formParam as TreeForm)
      ? (formParam as TreeForm)
      : "umbrella";

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.display = "block";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050403);

    const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 400);
    const cols = Math.max(1, Math.ceil(Math.sqrt(n * 1.4)));
    const rows = Math.ceil(n / cols);
    const spacingX = 8.5;
    const spacingZ = 9;
    const depth = (rows - 1) * spacingZ;
    camera.position.set(
      0,
      7 * camScale,
      (depth / 2 + 26 + cols * 1.1) * camScale,
    );
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 3, -depth / 2);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.update();

    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.28, 0.35, 0.95));
    composer.addPass(new OutputPass());

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(150, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x120d09 }),
    );
    ground.position.y = -0.005;
    scene.add(ground);

    // 共享的纹理与材质：所有树共用一套
    const atlas = createLeafAtlas();
    const barkTexture = createBarkTexture();
    const leafMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uAtlas: { value: atlas },
        uSunDir: { value: SUN_DIR },
        uSunColor: { value: SUN_COLOR },
        uSkyColor: { value: SKY_COLOR },
        uGroundColor: { value: GROUND_COLOR },
        uFogColor: { value: FOG_COLOR },
        uFogDensity: { value: FOG_DENSITY },
        uTransmit: { value: 1.0 },
        uBright: { value: 1.0 },
      },
      vertexShader: LEAF_VERTEX,
      fragmentShader: LEAF_FRAGMENT,
      depthWrite: true,
      depthTest: true,
      transparent: false,
    });
    const branchMaterial = new THREE.MeshBasicMaterial({
      map: barkTexture,
      vertexColors: true,
    });

    // 生成 n 棵树
    const disposables: Array<{ dispose: () => void }> = [];
    const t0 = performance.now();
    let leaves = 0;
    for (let i = 0; i < n; i++) {
      const tree = generateTree({
        seed: 20261218 + i * 7919,
        form,
        densityScale: density,
        withLeaves: true,
      });
      leaves += tree.leaves.length;
      const branchGeo = buildBranchGeometry(tree);
      const leafGeo = buildLeafGeometry(tree);
      disposables.push(branchGeo, leafGeo);
      const branches = new THREE.Mesh(branchGeo, branchMaterial);
      const leafMesh = new THREE.Mesh(leafGeo, leafMaterial);
      leafMesh.frustumCulled = false;
      const holder = new THREE.Group();
      holder.add(branches, leafMesh);
      const row = Math.floor(i / cols);
      const col = i % cols;
      holder.position.set(
        (col - (cols - 1) / 2) * spacingX,
        0,
        -row * spacingZ,
      );
      holder.rotation.y = i * 2.39996;
      scene.add(holder);
    }
    const genMs = performance.now() - t0;

    const resize = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (!width || !height) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      composer.setSize(width, height);
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    resize();

    // ---- 同步渲染计时：render 后用 readPixels 强制 GPU 完成，
    //      gl.finish 在后台标签页不保证等待，readPixels 可靠得多 ----
    const bench = (frames = 12): BenchResult => {
      const gl = renderer.getContext();
      const px = new Uint8Array(4);
      const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      composer.render(); // 预热，顺带编译着色器
      sync();
      const start = performance.now();
      for (let i = 0; i < frames; i++) {
        controls.update();
        composer.render();
        sync();
      }
      const ms = (performance.now() - start) / frames;
      return {
        n,
        leaves,
        genMs: Math.round(genMs),
        ms: Math.round(ms * 10) / 10,
        fpsEstimate: Math.round(1000 / ms),
      };
    };
    (window as unknown as { __benchRender?: (frames?: number) => BenchResult })
      .__benchRender = bench;
    (window as unknown as { __stressScene?: THREE.Scene }).__stressScene = scene;

    setStats({ n, form, density, leaves, genMs: Math.round(genMs), fps: 0 });

    const clock = new THREE.Clock();
    let raf = 0;
    let frames = 0;
    let fpsT = performance.now();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const elapsed = clock.elapsedTime;
      leafMaterial.uniforms.uTime.value = elapsed;
      controls.update();
      composer.render();

      frames++;
      const now = performance.now();
      if (now - fpsT >= 1000) {
        const fps = Math.round((frames * 1000) / (now - fpsT));
        frames = 0;
        fpsT = now;
        setStats((s) => (s ? { ...s, fps } : s));
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      controls.dispose();
      disposables.forEach((d) => d.dispose());
      leafMaterial.dispose();
      branchMaterial.dispose();
      atlas.dispose();
      barkTexture.dispose();
      ground.geometry.dispose();
      (ground.material as THREE.Material).dispose();
      composer.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      delete (window as unknown as { __benchRender?: unknown }).__benchRender;
    };
  }, []);

  return (
    <main className="relative h-[100svh] w-full overflow-hidden bg-[#060504] text-[#f2e8d5]">
      <div ref={containerRef} className="absolute inset-0" aria-hidden="true" />
      <header className="pointer-events-none absolute left-8 top-7 select-none">
        <h1 className="font-serif text-[15px] tracking-[0.32em] text-[#f2e8d5]/90">
          观念年轮 · 压力测试
        </h1>
        <p className="mt-2 text-[10px] tracking-[0.22em] text-[#f2e8d5]/40">
          多树单渲染器场景
        </p>
      </header>
      <div className="pointer-events-none absolute bottom-8 left-8 select-none text-[11px] leading-6 tracking-[0.14em] text-[#f2e8d5]/55">
        {stats ? (
          <>
            <div>
              树量 {stats.n} · 树形 {stats.form} · 叶密度 ×{stats.density}
            </div>
            <div>
              叶片 {stats.leaves.toLocaleString()} 张 · 生成 + 上传 {stats.genMs} ms
            </div>
            <div>
              rAF 帧率 {stats.fps}（前台可见时）· 用{" "}
              <span className="text-[#f2e8d5]/80">window.__benchRender()</span>{" "}
              测同步帧耗时
            </div>
          </>
        ) : (
          "准备中…"
        )}
      </div>
    </main>
  );
}
