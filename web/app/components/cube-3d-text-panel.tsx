"use client";

import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { Font } from "three/examples/jsm/loaders/FontLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  AlertTriangle,
  Box,
  Camera,
  Copy,
  Download,
  FileJson,
  Grid3X3,
  Image as ImageIcon,
  Layers,
  Loader2,
  Move3D,
  Palette,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Type,
  Upload,
} from "lucide-react";
import {
  BUILTIN_FONTS,
  loadCubeFont,
  registerCustomTtfFont,
} from "../../lib/cube3d/fonts";
import { materialLoader } from "../../lib/cube3d/materialLoader";
import { builtinOverlayRenderers } from "../../lib/cube3d/overlay";
import {
  materialGradientLightBlue,
  materialGradientMediumYellow,
} from "../../lib/cube3d/presetMaterials";
import {
  buildText3DGroup,
  cloneTextMaterials,
  disposeObject3D,
  exportCurrentViewPng,
  exportFittedTransparentPng,
  exportText3DModel,
  MATERIAL_PRESET_LABELS,
  OVERLAY_LABELS,
} from "../../lib/cube3d/scene-builder";
import type {
  Text3DData,
  TextMaterialColorOption,
  TextMaterialGradientOption,
  TextMaterialImageOption,
  TextMaterialOption,
  TextMaterials,
} from "../../lib/cube3d/types";
import { Panel } from "./dashboard-widgets";

type InspectorTab = "text" | "material" | "overlay" | "transform";
type FaceKey = keyof TextMaterials;
type BackdropMode = "dark" | "light" | "slate" | "chroma";

const FACE_OPTIONS: Array<{ key: FaceKey; label: string }> = [
  { key: "front", label: "正面" },
  { key: "back", label: "背面" },
  { key: "up", label: "顶面" },
  { key: "down", label: "底面" },
  { key: "left", label: "左侧" },
  { key: "right", label: "右侧" },
  { key: "outline", label: "描边" },
];

const BACKDROP_COLORS: Record<BackdropMode, { label: string; bg: string }> = {
  dark: { label: "深邃暗灰", bg: "#141820" },
  slate: { label: "画布蓝灰", bg: "#1e293b" },
  light: { label: "浅灰明亮", bg: "#e8ecf2" },
  chroma: { label: "绿幕抠图", bg: "#00b140" },
};

function createDefaultLayer(index: number): Text3DData {
  if (index === 0) {
    return {
      content: "落月工坊",
      fontId: "汉仪力量黑(简)",
      position: [0, 3.2, 0],
      rotation: [0, 0, 0],
      opts: {
        size: 10,
        depth: 4,
        x: 0,
        y: 3.2,
        z: 0,
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        materials: cloneTextMaterials(materialGradientMediumYellow),
        overlay: builtinOverlayRenderers.find((o) => o.key === "highlight-top"),
        outlineWidth: 0.75,
        letterSpacing: 0.35,
        spacingWidth: 0.25,
      },
    };
  }
  return {
    content: "MINECRAFT",
    fontId: "Minecraft Ten",
    position: [0, -7.2, 0],
    rotation: [0, 0, 0],
    opts: {
      size: 6,
      depth: 3,
      x: 0,
      y: -7.2,
      z: 0,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      materials: cloneTextMaterials(materialGradientLightBlue),
      overlay: builtinOverlayRenderers.find((o) => o.key === "highlight-top"),
      outlineWidth: 0.7,
      letterSpacing: 0.4,
      spacingWidth: 0.25,
    },
  };
}

function toHexColor(raw: string | undefined, fallback = "#ffaa00"): string {
  if (!raw) return fallback;
  const s = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  const shortHex = /^#([0-9a-fA-F]{3})$/.exec(s);
  if (shortHex) {
    const [r, g, b] = shortHex[1].split("");
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
  if (rgb) {
    const hex = [rgb[1], rgb[2], rgb[3]]
      .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0"))
      .join("");
    return `#${hex}`;
  }
  return fallback;
}

function getFacePreviewStyle(option: TextMaterialOption | undefined): CSSProperties {
  if (!option) return { backgroundColor: "#64748b" };
  if (option.mode === "color") {
    return { backgroundColor: option.color };
  }
  if (option.mode === "gradient") {
    return {
      backgroundImage: `linear-gradient(180deg, ${option.colorGradualStart}, ${option.colorGradualEnd})`,
    };
  }
  if (option.mode === "image" && option.image) {
    return {
      backgroundImage: `url(${option.image})`,
      backgroundSize: "auto 100%",
      backgroundRepeat: "repeat-x",
      backgroundPosition: "center",
      imageRendering: "pixelated",
    };
  }
  return { backgroundColor: "#475569" };
}

function getOutlinePreviewColor(option: TextMaterialOption | undefined): string {
  if (!option) return "rgba(15, 23, 42, 0.4)";
  if (option.mode === "color") return option.color;
  if (option.mode === "gradient") return option.colorGradualEnd;
  return "rgba(15, 23, 42, 0.45)";
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function radToDeg(rad: number): number {
  return Math.round((rad * 180) / Math.PI);
}

export function Cube3DTextPanel({ active }: { active: boolean }) {
  const [layers, setLayers] = useState<Text3DData[]>(() => [
    createDefaultLayer(0),
    createDefaultLayer(1),
  ]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [globalFontId, setGlobalFontId] = useState("汉仪力量黑(简)");
  const [customFonts, setCustomFonts] = useState<Array<{ id: string; label: string }>>([]);
  const [loadedFonts, setLoadedFonts] = useState<Record<string, Font>>({});
  const [fontLoadingMsg, setFontLoadingMsg] = useState("");
  const [unsupportedWarning, setUnsupportedWarning] = useState("");

  // Preset materials from /cube3d/materials/
  const [presetIds, setPresetIds] = useState<string[]>([]);
  const [presetMaterials, setPresetMaterials] = useState<Record<string, TextMaterials>>({});
  const [activePresetByLayer, setActivePresetByLayer] = useState<Record<number, string>>({});
  const [isLoadingPreset, setIsLoadingPreset] = useState(false);

  // Inspector & viewport state
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("text");
  const [activeFace, setActiveFace] = useState<FaceKey>("front");
  const [backdrop, setBackdrop] = useState<BackdropMode>("dark");
  const [showGrid, setShowGrid] = useState(false);
  const [cameraMode, setCameraMode] = useState<"perspective" | "orthographic">("perspective");
  const [fov, setFov] = useState(55);
  const [exportingMsg, setExportingMsg] = useState("");
  const [toastMsg, setToastMsg] = useState("");
  const [viewportError, setViewportError] = useState("");

  // Three.js refs
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const textRootRef = useRef<THREE.Group | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | THREE.OrthographicCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rafRef = useRef<number>(0);

  const fontUploadRef = useRef<HTMLInputElement | null>(null);
  const textureUploadRef = useRef<HTMLInputElement | null>(null);
  const workspaceUploadRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const presetsLoadedRef = useRef(false);
  const loadedFontsRef = useRef<Record<string, Font>>({});

  const safeIdx = Math.min(selectedIdx, Math.max(0, layers.length - 1));
  const selectedLayer = layers[safeIdx] ?? layers[0];

  function showToast(msg: string) {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(""), 2000);
  }

  // Load material preset index + all 18 preset preview definitions once when panel activates
  useEffect(() => {
    if (!active || presetsLoadedRef.current) return;
    let alive = true;
    (async () => {
      try {
        const list = await materialLoader.loadIndex();
        if (!alive) return;
        setPresetIds(list);
        const loadedMap = await materialLoader.loadAllMaterials();
        if (!alive) return;
        const record: Record<string, TextMaterials> = {};
        loadedMap.forEach((mat, key) => {
          record[key] = mat;
        });
        presetsLoadedRef.current = true;
        setPresetMaterials(record);
      } catch {
        // retry on next activation
      }
    })();
    return () => {
      alive = false;
    };
  }, [active]);

  // Ensure all fonts referenced by layers are loaded (stable string key so typing doesn't cancel load)
  const requiredFontKey = useMemo(() => {
    const ids = new Set<string>();
    ids.add(globalFontId);
    for (const layer of layers) {
      ids.add(layer.fontId || globalFontId);
    }
    return Array.from(ids).sort().join("\u0000");
  }, [layers, globalFontId]);

  useEffect(() => {
    if (!active) return;
    const ids = requiredFontKey ? requiredFontKey.split("\u0000") : [];
    const missing = ids.filter((id) => !loadedFontsRef.current[id]);
    if (!missing.length) return;

    let alive = true;
    setFontLoadingMsg(`正在加载字体（${missing[0]}）…`);
    Promise.all(
      missing.map(async (id) => {
        const font = await loadCubeFont(id);
        return [id, font] as const;
      }),
    )
      .then((results) => {
        for (const [id, font] of results) {
          loadedFontsRef.current[id] = font;
        }
        if (!alive) return;
        setLoadedFonts((prev) => {
          const next = { ...prev };
          for (const [id, font] of results) next[id] = font;
          return next;
        });
      })
      .catch((err) => {
        if (alive) {
          setViewportError(err instanceof Error ? err.message : "字体加载失败");
        }
      })
      .finally(() => {
        if (alive) setFontLoadingMsg("");
      });

    return () => {
      alive = false;
    };
  }, [active, requiredFontKey]);

  // Initialize Three.js WebGL viewport once panel becomes active
  useEffect(() => {
    if (!active) return;
    const container = mountRef.current;
    if (!container || rendererRef.current) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      });
    } catch (error) {
      setViewportError(
        `WebGL 初始化失败：${error instanceof Error ? error.message : "当前浏览器不支持 WebGL"}`,
      );
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);

    const width = Math.max(300, container.clientWidth);
    const height = Math.max(320, container.clientHeight);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const ambient = new THREE.AmbientLight(0xffffff, 1.0);
    scene.add(ambient);

    const textRoot = new THREE.Group();
    scene.add(textRoot);

    const grid = new THREE.GridHelper(80, 40, 0x64748b, 0x334155);
    grid.position.y = -14;
    grid.visible = showGrid;
    scene.add(grid);

    const camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 2000);
    camera.position.set(0, -14, 52);
    camera.lookAt(0, 0, 0);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0, 0);
    controls.update();

    rendererRef.current = renderer;
    sceneRef.current = scene;
    textRootRef.current = textRoot;
    gridRef.current = grid;
    cameraRef.current = camera;
    controlsRef.current = controls;

    const resizeObserver = new ResizeObserver(() => {
      if (!container || !rendererRef.current || !cameraRef.current) return;
      const w = Math.max(240, container.clientWidth);
      const h = Math.max(240, container.clientHeight);
      rendererRef.current.setSize(w, h, false);
      if (cameraRef.current instanceof THREE.PerspectiveCamera) {
        cameraRef.current.aspect = w / h;
        cameraRef.current.updateProjectionMatrix();
      } else if (cameraRef.current instanceof THREE.OrthographicCamera) {
        const frustum = 36;
        const aspect = w / h;
        cameraRef.current.left = (-frustum * aspect) / 2;
        cameraRef.current.right = (frustum * aspect) / 2;
        cameraRef.current.top = frustum / 2;
        cameraRef.current.bottom = -frustum / 2;
        cameraRef.current.updateProjectionMatrix();
      }
    });
    resizeObserver.observe(container);

    const animate = () => {
      rafRef.current = window.requestAnimationFrame(animate);
      controlsRef.current?.update();
      if (rendererRef.current && sceneRef.current && cameraRef.current) {
        rendererRef.current.render(sceneRef.current, cameraRef.current);
      }
    };
    animate();

    return () => {
      window.cancelAnimationFrame(rafRef.current);
      resizeObserver.disconnect();
      controls.dispose();
      if (textRootRef.current) disposeObject3D(textRootRef.current);
      renderer.dispose();
      renderer.domElement.remove();
      rendererRef.current = null;
      sceneRef.current = null;
      textRootRef.current = null;
      gridRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
    };
  }, [active]);

  // Toggle grid visibility
  useEffect(() => {
    if (gridRef.current) {
      gridRef.current.visible = showGrid;
    }
  }, [showGrid]);

  // Switch Perspective <-> Orthographic camera or update FOV
  useEffect(() => {
    const renderer = rendererRef.current;
    const container = mountRef.current;
    const oldCam = cameraRef.current;
    const oldControls = controlsRef.current;
    if (!renderer || !container || !oldCam || !oldControls) return;

    const w = Math.max(240, container.clientWidth);
    const h = Math.max(240, container.clientHeight);
    const aspect = w / h;

    if (cameraMode === "perspective") {
      if (oldCam instanceof THREE.PerspectiveCamera) {
        oldCam.fov = fov;
        oldCam.aspect = aspect;
        oldCam.updateProjectionMatrix();
        return;
      }
      const nextCam = new THREE.PerspectiveCamera(fov, aspect, 0.1, 2000);
      nextCam.position.copy(oldCam.position);
      nextCam.lookAt(oldControls.target);
      cameraRef.current = nextCam;
      oldControls.object = nextCam;
      oldControls.update();
    } else {
      const frustum = 36;
      if (oldCam instanceof THREE.OrthographicCamera) return;
      const nextCam = new THREE.OrthographicCamera(
        (-frustum * aspect) / 2,
        (frustum * aspect) / 2,
        frustum / 2,
        -frustum / 2,
        -500,
        2000,
      );
      nextCam.position.copy(oldCam.position);
      nextCam.lookAt(oldControls.target);
      cameraRef.current = nextCam;
      oldControls.object = nextCam;
      oldControls.update();
    }
  }, [cameraMode, fov]);

  // Rebuild 3D meshes whenever layers or loaded fonts change
  useEffect(() => {
    const textRoot = textRootRef.current;
    if (!textRoot) return;

    while (textRoot.children.length > 0) {
      const child = textRoot.children[0];
      textRoot.remove(child);
      disposeObject3D(child);
    }

    const unsupportedAll = new Set<string>();
    for (const layer of layers) {
      const fontId = layer.fontId || globalFontId;
      const font = loadedFonts[fontId];
      if (!font) continue;
      const { group, unsupportedChars } = buildText3DGroup(layer, font, fontId);
      for (const ch of unsupportedChars) unsupportedAll.add(ch);
      textRoot.add(group);
    }

    if (unsupportedAll.size > 0) {
      setUnsupportedWarning(
        `当前字体缺少以下字形（可切换「汉仪力量黑」或「Fusion Pixel」支持中文）：${Array.from(unsupportedAll).join(" ")}`,
      );
    } else {
      setUnsupportedWarning("");
    }
  }, [layers, loadedFonts, globalFontId]);

  function setCameraPreset(preset: "front" | "classic" | "tilt") {
    const cam = cameraRef.current;
    const controls = controlsRef.current;
    if (!cam || !controls) return;
    controls.target.set(0, 0, 0);
    if (preset === "front") {
      cam.position.set(0, 0, 52);
    } else if (preset === "classic") {
      cam.position.set(0, -14, 52);
    } else {
      cam.position.set(16, -12, 48);
    }
    cam.lookAt(0, 0, 0);
    controls.update();
  }

  function updateSelectedLayer(updater: (layer: Text3DData) => Text3DData) {
    setLayers((prev) => prev.map((item, idx) => (idx === safeIdx ? updater(item) : item)));
  }

  function updateSelectedFace(updater: (opt: TextMaterialOption) => TextMaterialOption) {
    updateSelectedLayer((layer) => ({
      ...layer,
      opts: {
        ...layer.opts,
        materials: {
          ...layer.opts.materials,
          [activeFace]: updater(layer.opts.materials[activeFace]),
        },
      },
    }));
  }

  async function handleApplyPreset(presetId: string) {
    const cached = presetMaterials[presetId];
    if (cached) {
      updateSelectedLayer((layer) => ({
        ...layer,
        opts: {
          ...layer.opts,
          materials: cloneTextMaterials(cached),
        },
      }));
      setActivePresetByLayer((prev) => ({ ...prev, [safeIdx]: presetId }));
      return;
    }
    setIsLoadingPreset(true);
    try {
      const mat = await materialLoader.loadMaterial(presetId);
      setPresetMaterials((prev) => ({ ...prev, [presetId]: mat }));
      updateSelectedLayer((layer) => ({
        ...layer,
        opts: {
          ...layer.opts,
          materials: cloneTextMaterials(mat),
        },
      }));
      setActivePresetByLayer((prev) => ({ ...prev, [safeIdx]: presetId }));
    } catch {
      showToast("加载材质预设失败");
    } finally {
      setIsLoadingPreset(false);
    }
  }

  async function handleUploadCustomFont(file: File) {
    setFontLoadingMsg(`正在解析字体 ${file.name}…`);
    try {
      const { id, label, font } = await registerCustomTtfFont(file);
      loadedFontsRef.current[id] = font;
      setCustomFonts((prev) => (prev.some((f) => f.id === id) ? prev : [...prev, { id, label }]));
      setLoadedFonts((prev) => ({ ...prev, [id]: font }));
      updateSelectedLayer((layer) => ({ ...layer, fontId: id }));
      showToast(`已载入本地字体：${label}`);
    } catch (error) {
      showToast(`字体解析失败：${error instanceof Error ? error.message : "请确认 TTF/OTF 格式"}`);
    } finally {
      setFontLoadingMsg("");
    }
  }

  function handleUploadFaceTexture(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) return;
      updateSelectedFace(
        (): TextMaterialImageOption => ({
          mode: "image",
          image: dataUrl,
          repeatX: 1,
          repeatY: 1,
          offsetX: 0,
          offsetY: 0,
        }),
      );
      showToast("已应用自定义贴图");
    };
    reader.readAsDataURL(file);
  }

  async function handleExportPng(mode: "view" | "hd") {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    const textRoot = textRootRef.current;
    const grid = gridRef.current;
    if (!renderer || !scene || !camera || !textRoot) return;

    const prevGridVis = grid?.visible ?? false;
    if (grid) grid.visible = false;
    setExportingMsg(mode === "hd" ? "正在渲染 1920×1080 透明标题…" : "正在导出透明 PNG…");

    try {
      const blob =
        mode === "hd"
          ? await exportFittedTransparentPng(renderer, scene, textRoot, 1920, 1080, 0.08)
          : await exportCurrentViewPng(renderer, scene, camera, 2);
      const baseTitle = (layers[0]?.content || "cube-3d-text")
        .replace(/[\\/:*?"<>|\s]+/g, "_")
        .slice(0, 32);
      downloadBlob(blob, `${baseTitle || "3d-text"}_${mode === "hd" ? "1080p" : "2x"}.png`);
      showToast("透明 PNG 已导出");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "PNG 导出失败");
    } finally {
      if (grid) grid.visible = prevGridVis;
      setExportingMsg("");
    }
  }

  async function handleExportModel(format: "glb" | "obj" | "stl") {
    const textRoot = textRootRef.current;
    if (!textRoot) return;
    setExportingMsg(`正在导出 .${format} 模型…`);
    try {
      const { blob, ext } = await exportText3DModel(textRoot, format);
      const baseTitle = (layers[0]?.content || "cube-3d-text")
        .replace(/[\\/:*?"<>|\s]+/g, "_")
        .slice(0, 32);
      downloadBlob(blob, `${baseTitle || "3d-text"}.${ext}`);
      showToast(`已导出 .${ext} 3D 模型`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "模型导出失败");
    } finally {
      setExportingMsg("");
    }
  }

  function handleExportWorkspaceJson() {
    const payload = {
      fontId: globalFontId,
      texts: layers.map((layer) => ({
        ...layer,
        opts: {
          ...layer.opts,
          overlay: layer.opts.overlay
            ? { key: layer.opts.overlay.key, name: layer.opts.overlay.name }
            : undefined,
        },
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    downloadBlob(blob, "cube-3d-text-workspace.json");
    showToast("工程配置已导出");
  }

  function handleImportWorkspaceJson(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}")) as {
          fontId?: string;
          texts?: Array<
            Omit<Text3DData, "opts"> & {
              opts: Omit<Text3DData["opts"], "overlay"> & {
                overlay?: { key?: string; name?: string };
              };
            }
          >;
        };
        if (!Array.isArray(parsed.texts) || !parsed.texts.length) {
          throw new Error("未找到有效的文字图层数据");
        }
        if (parsed.fontId) setGlobalFontId(parsed.fontId);
        const restored: Text3DData[] = parsed.texts.map((item) => ({
          ...item,
          opts: {
            ...item.opts,
            overlay:
              item.opts.overlay?.key || item.opts.overlay?.name
                ? builtinOverlayRenderers.find(
                    (o) =>
                      o.key === item.opts.overlay?.key || o.name === item.opts.overlay?.name,
                  )
                : undefined,
          },
        }));
        setLayers(restored);
        setSelectedIdx(0);
        showToast("已导入工程配置");
      } catch (error) {
        showToast(error instanceof Error ? error.message : "工程 JSON 解析失败");
      }
    };
    reader.readAsText(file);
  }

  function handleAddLayer() {
    const nextY = layers.length ? (layers[layers.length - 1].position[1] ?? 0) - 9 : 0;
    const next: Text3DData = {
      ...createDefaultLayer(layers.length === 0 ? 0 : 1),
      content: `第 ${layers.length + 1} 行`,
      fontId: selectedLayer?.fontId || globalFontId,
      position: [0, nextY, 0],
    };
    setLayers((prev) => [...prev, next]);
    setSelectedIdx(layers.length);
  }

  function handleDuplicateLayer() {
    if (!selectedLayer) return;
    const copy: Text3DData = {
      ...selectedLayer,
      position: [
        selectedLayer.position[0],
        Number((selectedLayer.position[1] - 8).toFixed(1)),
        selectedLayer.position[2],
      ],
      rotation: [...selectedLayer.rotation] as [number, number, number],
      opts: {
        ...selectedLayer.opts,
        materials: cloneTextMaterials(selectedLayer.opts.materials),
      },
    };
    setLayers((prev) => [...prev, copy]);
    setSelectedIdx(layers.length);
  }

  function handleDeleteLayer(index: number) {
    if (layers.length <= 1) return;
    setLayers((prev) => prev.filter((_, idx) => idx !== index));
    setSelectedIdx((cur) => Math.max(0, Math.min(cur, layers.length - 2)));
  }

  const activeFaceOption = selectedLayer?.opts.materials[activeFace];
  const allFontOptions = [
    ...BUILTIN_FONTS.map((f) => ({ id: f.id, label: `${f.label} · ${f.note}` })),
    ...customFonts,
  ];

  return (
    <Panel
      className="cube3d-panel"
      hidden={!active}
      id="cube-3d-text"
      eyebrow="源自 EaseCation 开源项目 · 本地 Three.js 渲染"
      title="立体文字"
      titleNote={
        <a
          href="https://github.com/EaseCation/cube-3d-text"
          target="_blank"
          rel="noreferrer"
        >
          源自 EaseCation 开源项目
        </a>
      }
      action={
        <div className="panel-action-group">
          <input
            ref={workspaceUploadRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) handleImportWorkspaceJson(file);
            }}
          />
          <button
            type="button"
            className="panel-tool"
            onClick={() => workspaceUploadRef.current?.click()}
            title="导入立体文字工程 JSON"
          >
            <Upload size={14} aria-hidden="true" />
            导入工程
          </button>
          <button
            type="button"
            className="panel-tool"
            onClick={handleExportWorkspaceJson}
            title="保存当前立体文字工程 JSON"
          >
            <FileJson size={14} aria-hidden="true" />
            保存工程
          </button>
          <button
            type="button"
            className="panel-tool"
            disabled={Boolean(exportingMsg)}
            onClick={() => void handleExportModel("glb")}
            title="导出为 .glb 3D 模型"
          >
            <Box size={14} aria-hidden="true" />
            GLB
          </button>
          <button
            type="button"
            className="panel-tool"
            disabled={Boolean(exportingMsg)}
            onClick={() => void handleExportPng("hd")}
            title="自动居中构图并导出 1920×1080 透明 PNG"
          >
            <Camera size={14} aria-hidden="true" />
            1080P PNG
          </button>
          <button
            type="button"
            className="panel-tool primary-tool"
            disabled={Boolean(exportingMsg)}
            onClick={() => void handleExportPng("view")}
          >
            {exportingMsg ? (
              <Loader2 size={14} className="is-spinning" aria-hidden="true" />
            ) : (
              <Download size={14} aria-hidden="true" />
            )}
            导出透明 PNG
          </button>
        </div>
      }
    >
      {viewportError ? (
        <div className="chunker-alert is-error" role="alert">
          <AlertTriangle size={17} aria-hidden="true" />
          <div>
            <strong>3D 渲染提示</strong>
            <p>{viewportError}</p>
          </div>
        </div>
      ) : null}

      {unsupportedWarning ? (
        <div className="chunker-alert is-warn">
          <AlertTriangle size={16} aria-hidden="true" />
          <div>
            <p>{unsupportedWarning}</p>
          </div>
        </div>
      ) : null}

      <div className="cube3d-studio-layout">
        {/* Left: Native Three.js Interactive Viewport + Text Layers Bar */}
        <div className="cube3d-viewport-col">
          <div className="cube3d-viewport-card">
            <div className="cube3d-viewport-bar">
              <div className="cube3d-bar-group">
                <button
                  type="button"
                  className="panel-tool"
                  onClick={() => setCameraPreset("classic")}
                >
                  经典视角
                </button>
                <button
                  type="button"
                  className="panel-tool"
                  onClick={() => setCameraPreset("front")}
                >
                  正视
                </button>
                <button
                  type="button"
                  className="panel-tool"
                  onClick={() => setCameraPreset("tilt")}
                >
                  侧斜
                </button>
                <button
                  type="button"
                  className={`panel-tool ${showGrid ? "primary-tool" : ""}`}
                  onClick={() => setShowGrid((g) => !g)}
                  title="显示/隐藏参考网格"
                >
                  <Grid3X3 size={14} aria-hidden="true" />
                  网格
                </button>
              </div>

              <div className="cube3d-bar-group">
                <div className="chunker-segmented is-compact" role="group" aria-label="相机投影模式">
                  <button
                    type="button"
                    className={cameraMode === "perspective" ? "is-active" : ""}
                    onClick={() => setCameraMode("perspective")}
                  >
                    透视
                  </button>
                  <button
                    type="button"
                    className={cameraMode === "orthographic" ? "is-active" : ""}
                    onClick={() => setCameraMode("orthographic")}
                  >
                    正交
                  </button>
                </div>

                <div className="cube3d-backdrop-swatches" role="group" aria-label="预览背景色">
                  {(Object.keys(BACKDROP_COLORS) as BackdropMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={`cube3d-swatch ${backdrop === mode ? "is-active" : ""}`}
                      style={{ background: BACKDROP_COLORS[mode].bg }}
                      title={`预览背景：${BACKDROP_COLORS[mode].label}（导出 PNG 始终透明）`}
                      aria-label={BACKDROP_COLORS[mode].label}
                      onClick={() => setBackdrop(mode)}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div
              className="cube3d-canvas-wrap"
              style={{ background: BACKDROP_COLORS[backdrop].bg }}
            >
              <div ref={mountRef} className="cube3d-canvas-mount" />
              {fontLoadingMsg || exportingMsg ? (
                <div className="cube3d-loading-badge">
                  <Loader2 size={14} className="is-spinning" aria-hidden="true" />
                  <span>{exportingMsg || fontLoadingMsg}</span>
                </div>
              ) : null}
              <span className="cube3d-canvas-tip">
                左键旋转 · 滚轮缩放 · 右键平移（导出 PNG 自动透明背景与裁切白边）
              </span>
            </div>

            {/* Layer Selector Strip */}
            <div className="cube3d-layer-strip">
              <div className="cube3d-layer-pills">
                {layers.map((layer, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`cube3d-layer-pill ${idx === safeIdx ? "is-active" : ""}`}
                    onClick={() => setSelectedIdx(idx)}
                  >
                    <Layers size={13} aria-hidden="true" />
                    <span>{layer.content.trim() || `第 ${idx + 1} 行`}</span>
                  </button>
                ))}
              </div>
              <div className="cube3d-layer-actions">
                <button type="button" className="panel-tool" onClick={handleAddLayer}>
                  <Plus size={14} aria-hidden="true" />
                  添加一行
                </button>
                <button
                  type="button"
                  className="panel-tool"
                  onClick={handleDuplicateLayer}
                  title="复制当前文字行"
                >
                  <Copy size={14} aria-hidden="true" />
                </button>
                {layers.length > 1 ? (
                  <button
                    type="button"
                    className="panel-tool"
                    onClick={() => handleDeleteLayer(safeIdx)}
                    title="删除当前文字行"
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Native Tabbed Inspector */}
        {selectedLayer ? (
          <div className="cube3d-inspector-card">
            <div className="chunker-tabs" role="tablist" aria-label="立体文字属性">
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === "text"}
                className={inspectorTab === "text" ? "is-active" : ""}
                onClick={() => setInspectorTab("text")}
              >
                <Type size={14} aria-hidden="true" />
                文字
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === "material"}
                className={inspectorTab === "material" ? "is-active" : ""}
                onClick={() => setInspectorTab("material")}
              >
                <Palette size={14} aria-hidden="true" />
                材质
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === "overlay"}
                className={inspectorTab === "overlay" ? "is-active" : ""}
                onClick={() => setInspectorTab("overlay")}
              >
                <Sparkles size={14} aria-hidden="true" />
                高光
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === "transform"}
                className={inspectorTab === "transform" ? "is-active" : ""}
                onClick={() => setInspectorTab("transform")}
              >
                <Move3D size={14} aria-hidden="true" />
                位姿
              </button>
            </div>

            {/* TAB 1: Text & Typography */}
            {inspectorTab === "text" ? (
              <div className="cube3d-tab-body">
                <label className="chunker-field">
                  <span>文字内容</span>
                  <input
                    type="text"
                    className="chunker-input"
                    value={selectedLayer.content}
                    placeholder="输入中文、英文或数字…"
                    onChange={(e) =>
                      updateSelectedLayer((layer) => ({ ...layer, content: e.target.value }))
                    }
                  />
                </label>

                <div className="chunker-field">
                  <span>字体（离线内置 7 款 + 支持本地 TTF/OTF）</span>
                  <div className="chunker-path-row">
                    <select
                      className="chunker-select"
                      value={selectedLayer.fontId || globalFontId}
                      onChange={(e) => {
                        const nextFont = e.target.value;
                        updateSelectedLayer((layer) => ({ ...layer, fontId: nextFont }));
                      }}
                    >
                      {allFontOptions.map((font) => (
                        <option key={font.id} value={font.id}>
                          {font.label}
                        </option>
                      ))}
                    </select>
                    <input
                      ref={fontUploadRef}
                      type="file"
                      accept=".ttf,.otf"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void handleUploadCustomFont(file);
                      }}
                    />
                    <button
                      type="button"
                      className="panel-tool"
                      onClick={() => fontUploadRef.current?.click()}
                      title="导入本机 TTF / OTF 字体文件"
                    >
                      <Upload size={14} aria-hidden="true" />
                      本地字体
                    </button>
                  </div>
                </div>

                <div className="cube3d-slider-list">
                  <label className="cube3d-slider-row">
                    <div>
                      <span>字号大小</span>
                      <b>{selectedLayer.opts.size.toFixed(1)}</b>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={22}
                      step={0.5}
                      value={selectedLayer.opts.size}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateSelectedLayer((l) => ({ ...l, opts: { ...l.opts, size: val } }));
                      }}
                    />
                  </label>

                  <label className="cube3d-slider-row">
                    <div>
                      <span>立体厚度 (Depth)</span>
                      <b>{selectedLayer.opts.depth.toFixed(1)}</b>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={14}
                      step={0.5}
                      value={selectedLayer.opts.depth}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateSelectedLayer((l) => ({ ...l, opts: { ...l.opts, depth: val } }));
                      }}
                    />
                  </label>

                  <label className="cube3d-slider-row">
                    <div>
                      <span>外描边粗细</span>
                      <b>{selectedLayer.opts.outlineWidth.toFixed(2)}</b>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2.4}
                      step={0.05}
                      value={selectedLayer.opts.outlineWidth}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateSelectedLayer((l) => ({
                          ...l,
                          opts: { ...l.opts, outlineWidth: val },
                        }));
                      }}
                    />
                  </label>

                  <label className="cube3d-slider-row">
                    <div>
                      <span>字间距</span>
                      <b>{selectedLayer.opts.letterSpacing.toFixed(2)}</b>
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={5}
                      step={0.1}
                      value={selectedLayer.opts.letterSpacing}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateSelectedLayer((l) => ({
                          ...l,
                          opts: { ...l.opts, letterSpacing: val },
                        }));
                      }}
                    />
                  </label>

                  {cameraMode === "perspective" ? (
                    <label className="cube3d-slider-row">
                      <div>
                        <span>透视张角 (FOV)</span>
                        <b>{fov}°</b>
                      </div>
                      <input
                        type="range"
                        min={20}
                        max={90}
                        step={1}
                        value={fov}
                        onChange={(e) => setFov(Number(e.target.value))}
                      />
                    </label>
                  ) : null}
                </div>

                <div className="cube3d-export-extra">
                  <span className="chunker-sub-label">其他 3D 格式导出</span>
                  <div className="cube3d-bar-group">
                    <button
                      type="button"
                      className="panel-tool"
                      disabled={Boolean(exportingMsg)}
                      onClick={() => void handleExportModel("obj")}
                    >
                      导出 .OBJ
                    </button>
                    <button
                      type="button"
                      className="panel-tool"
                      disabled={Boolean(exportingMsg)}
                      onClick={() => void handleExportModel("stl")}
                    >
                      导出 .STL
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {/* TAB 2: Presets & Per-Face Materials */}
            {inspectorTab === "material" ? (
              <div className="cube3d-tab-body">
                <div className="chunker-field">
                  <span>材质预设（{presetIds.length || 18} 套一键套用）</span>
                  <div className="cube3d-preset-grid">
                    {presetIds.map((id) => {
                      const preset = presetMaterials[id];
                      const isActive = activePresetByLayer[safeIdx] === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          disabled={isLoadingPreset}
                          className={`cube3d-preset-card ${isActive ? "is-active" : ""}`}
                          onClick={() => void handleApplyPreset(id)}
                          title={MATERIAL_PRESET_LABELS[id] || id}
                        >
                          <div
                            className="cube3d-preset-swatch"
                            style={{ borderColor: getOutlinePreviewColor(preset?.outline) }}
                          >
                            <div
                              className="cube3d-preset-front"
                              style={getFacePreviewStyle(preset?.front)}
                            />
                            <div
                              className="cube3d-preset-bevel"
                              style={getFacePreviewStyle(preset?.down)}
                            />
                          </div>
                          <span>{MATERIAL_PRESET_LABELS[id] || id}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="cube3d-face-editor">
                  <span className="chunker-sub-label">逐面细节自定义</span>
                  <div className="cube3d-face-tabs">
                    {FACE_OPTIONS.map((face) => (
                      <button
                        key={face.key}
                        type="button"
                        className={activeFace === face.key ? "is-active" : ""}
                        onClick={() => setActiveFace(face.key)}
                      >
                        <i
                          className="cube3d-face-dot"
                          style={getFacePreviewStyle(selectedLayer.opts.materials[face.key])}
                          aria-hidden="true"
                        />
                        {face.label}
                      </button>
                    ))}
                  </div>

                  {activeFaceOption ? (
                    <div className="cube3d-face-controls">
                      <div className="chunker-segmented is-compact">
                        {(
                          [
                            ["color", "纯色"],
                            ["gradient", "渐变"],
                            ["image", "贴图"],
                          ] as const
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            className={activeFaceOption.mode === mode ? "is-active" : ""}
                            onClick={() => {
                              if (activeFaceOption.mode === mode) return;
                              if (mode === "color") {
                                const fallbackColor =
                                  activeFaceOption.mode === "gradient"
                                    ? toHexColor(activeFaceOption.colorGradualStart)
                                    : "#ffaa00";
                                updateSelectedFace(
                                  (): TextMaterialColorOption => ({
                                    mode: "color",
                                    color: fallbackColor,
                                  }),
                                );
                              } else if (mode === "gradient") {
                                const base =
                                  activeFaceOption.mode === "color"
                                    ? toHexColor(activeFaceOption.color)
                                    : "#ffd07b";
                                updateSelectedFace(
                                  (): TextMaterialGradientOption => ({
                                    mode: "gradient",
                                    colorGradualStart: base,
                                    colorGradualEnd: "#ff8800",
                                    repeat: 1,
                                    offset: 0,
                                  }),
                                );
                              } else {
                                updateSelectedFace(
                                  (): TextMaterialImageOption => ({
                                    mode: "image",
                                    image: "",
                                    repeatX: 1,
                                    repeatY: 1,
                                    offsetX: 0,
                                    offsetY: 0,
                                  }),
                                );
                              }
                            }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      {activeFaceOption.mode === "color" ? (
                        <div className="cube3d-color-row">
                          <label>
                            <span>颜色</span>
                            <input
                              type="color"
                              value={toHexColor(activeFaceOption.color)}
                              onChange={(e) => {
                                const color = e.target.value;
                                updateSelectedFace(() => ({ mode: "color", color }));
                              }}
                            />
                            <code>{toHexColor(activeFaceOption.color)}</code>
                          </label>
                        </div>
                      ) : activeFaceOption.mode === "gradient" ? (
                        <div className="cube3d-gradient-controls">
                          <div className="cube3d-color-row">
                            <label>
                              <span>起始色</span>
                              <input
                                type="color"
                                value={toHexColor(activeFaceOption.colorGradualStart)}
                                onChange={(e) => {
                                  const colorGradualStart = e.target.value;
                                  updateSelectedFace((opt) =>
                                    opt.mode === "gradient"
                                      ? { ...opt, colorGradualStart }
                                      : opt,
                                  );
                                }}
                              />
                              <code>{toHexColor(activeFaceOption.colorGradualStart)}</code>
                            </label>
                            <label>
                              <span>结束色</span>
                              <input
                                type="color"
                                value={toHexColor(activeFaceOption.colorGradualEnd)}
                                onChange={(e) => {
                                  const colorGradualEnd = e.target.value;
                                  updateSelectedFace((opt) =>
                                    opt.mode === "gradient" ? { ...opt, colorGradualEnd } : opt,
                                  );
                                }}
                              />
                              <code>{toHexColor(activeFaceOption.colorGradualEnd)}</code>
                            </label>
                          </div>
                          <label className="cube3d-slider-row">
                            <div>
                              <span>渐变偏移</span>
                              <b>{activeFaceOption.offset.toFixed(2)}</b>
                            </div>
                            <input
                              type="range"
                              min={-1}
                              max={1}
                              step={0.05}
                              value={activeFaceOption.offset}
                              onChange={(e) => {
                                const offset = Number(e.target.value);
                                updateSelectedFace((opt) =>
                                  opt.mode === "gradient" ? { ...opt, offset } : opt,
                                );
                              }}
                            />
                          </label>
                        </div>
                      ) : (
                        <div className="cube3d-image-controls">
                          <input
                            ref={textureUploadRef}
                            type="file"
                            accept="image/*"
                            hidden
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = "";
                              if (file) handleUploadFaceTexture(file);
                            }}
                          />
                          <div className="cube3d-texture-row">
                            {activeFaceOption.image ? (
                              <img
                                className="cube3d-texture-thumb"
                                src={activeFaceOption.image}
                                alt="当前面纹理预览"
                              />
                            ) : null}
                            <button
                              type="button"
                              className="panel-tool"
                              onClick={() => textureUploadRef.current?.click()}
                            >
                              <ImageIcon size={14} aria-hidden="true" />
                              {activeFaceOption.image ? "更换纹理图片" : "上传纹理图片"}
                            </button>
                          </div>
                          <label className="cube3d-slider-row">
                            <div>
                              <span>纹理重复</span>
                              <b>{activeFaceOption.repeatX.toFixed(1)}×</b>
                            </div>
                            <input
                              type="range"
                              min={0.2}
                              max={6}
                              step={0.2}
                              value={activeFaceOption.repeatX}
                              onChange={(e) => {
                                const rep = Number(e.target.value);
                                updateSelectedFace((opt) =>
                                  opt.mode === "image"
                                    ? { ...opt, repeatX: rep, repeatY: rep }
                                    : opt,
                                );
                              }}
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* TAB 3: Overlay Effects */}
            {inspectorTab === "overlay" ? (
              <div className="cube3d-tab-body">
                <span className="chunker-sub-label">正面叠加高光与光泽效果</span>
                <div className="cube3d-overlay-grid">
                  <button
                    type="button"
                    className={`cube3d-overlay-card ${!selectedLayer.opts.overlay ? "is-active" : ""}`}
                    onClick={() =>
                      updateSelectedLayer((l) => ({
                        ...l,
                        opts: { ...l.opts, overlay: undefined },
                      }))
                    }
                  >
                    <div className="cube3d-overlay-none">无</div>
                    <span>关闭高光</span>
                  </button>

                  {builtinOverlayRenderers.map((overlay) => {
                    const isSelected = selectedLayer.opts.overlay?.key === overlay.key;
                    return (
                      <button
                        key={overlay.key}
                        type="button"
                        className={`cube3d-overlay-card ${isSelected ? "is-active" : ""}`}
                        onClick={() =>
                          updateSelectedLayer((l) => ({
                            ...l,
                            opts: { ...l.opts, overlay },
                          }))
                        }
                      >
                        <img
                          src={overlay.preview}
                          alt={OVERLAY_LABELS[overlay.key] || overlay.key}
                        />
                        <span>{OVERLAY_LABELS[overlay.key] || overlay.key}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* TAB 4: 3D Position & Rotation */}
            {inspectorTab === "transform" ? (
              <div className="cube3d-tab-body">
                <div className="selftest-field-head">
                  <span className="chunker-sub-label">当前文字行 3D 位置与旋转</span>
                  <button
                    type="button"
                    className="selftest-text-link"
                    onClick={() =>
                      updateSelectedLayer((l) => ({
                        ...l,
                        position: [0, 0, 0],
                        rotation: [0, 0, 0],
                      }))
                    }
                  >
                    <RotateCcw size={12} aria-hidden="true" /> 归零复位
                  </button>
                </div>

                <div className="cube3d-slider-list">
                  {(
                    [
                      ["位置 X（左右）", 0, -40, 40, 0.5],
                      ["位置 Y（上下）", 1, -30, 30, 0.5],
                      ["位置 Z（前后）", 2, -30, 30, 0.5],
                    ] as const
                  ).map(([label, axis, min, max, step]) => (
                    <label className="cube3d-slider-row" key={`pos-${axis}`}>
                      <div>
                        <span>{label}</span>
                        <b>{selectedLayer.position[axis].toFixed(1)}</b>
                      </div>
                      <input
                        type="range"
                        min={min}
                        max={max}
                        step={step}
                        value={selectedLayer.position[axis]}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          updateSelectedLayer((l) => {
                            const nextPos = [...l.position] as [number, number, number];
                            nextPos[axis] = val;
                            return { ...l, position: nextPos };
                          });
                        }}
                      />
                    </label>
                  ))}

                  {(
                    [
                      ["旋转 X（俯仰）", 0],
                      ["旋转 Y（偏航）", 1],
                      ["旋转 Z（滚转）", 2],
                    ] as const
                  ).map(([label, axis]) => {
                    const deg = radToDeg(selectedLayer.rotation[axis]);
                    return (
                      <label className="cube3d-slider-row" key={`rot-${axis}`}>
                        <div>
                          <span>{label}</span>
                          <b>{deg}°</b>
                        </div>
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          step={1}
                          value={deg}
                          onChange={(e) => {
                            const val = degToRad(Number(e.target.value));
                            updateSelectedLayer((l) => {
                              const nextRot = [...l.rotation] as [number, number, number];
                              nextRot[axis] = val;
                              return { ...l, rotation: nextRot };
                            });
                          }}
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {toastMsg ? (
        <div className="selftest-toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      ) : null}
    </Panel>
  );
}
