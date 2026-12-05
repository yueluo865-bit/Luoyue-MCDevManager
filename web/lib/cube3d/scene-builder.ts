import * as THREE from "three";
import type { Font } from "three/examples/jsm/loaders/FontLoader.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { OBJExporter } from "three/examples/jsm/exporters/OBJExporter.js";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";
import type { Text3DData, TextMaterials, TextOptions } from "./types";
import { createCubeMaterial, createMeshBasicMaterialFromOption } from "./textMaterial";
import {
  createSpacedTextGeometry,
  createSpacedTextGeometryOutline,
  createTextShapes2D,
} from "./textGeometry";
import { getBuiltinFontMeta } from "./fonts";
import { renderTitlePng } from "./renderTitlePng";

export const MATERIAL_PRESET_LABELS: Record<string, string> = {
  gold: "流光金",
  crystal: "水晶紫",
  cherry: "樱花粉",
  deepdark: "深暗之域",
  cracked: "裂纹石",
  grass: "草方块",
  snow: "冰雪白",
  winter: "凛冬蓝",
  atmosphere: "大气青",
  education: "教育版",
  bedrock_preview: "基岩预览",
  gradient_blue: "海蓝渐变",
  gradient_cyan: "青碧渐变",
  gradient_green: "翠绿渐变",
  gradient_orange: "烈橙渐变",
  gradient_pink: "桃粉渐变",
  gradient_purple: "星紫渐变",
  gradient_red: "绯红渐变",
};

export const OVERLAY_LABELS: Record<string, string> = {
  "highlight-top": "顶部高光",
  "highlight-bottom": "底部高光",
  "highlight-top-bottom": "上下高光",
  "inner-stroke": "内描边",
  "inner-highlight": "内高光",
  shine: "斜向光泽",
  glass: "玻璃反光",
};

function assignFaceGroups(geometry: THREE.BufferGeometry): void {
  const positionAttribute = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
  const normalAttribute = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
  if (!positionAttribute || !normalAttribute) return;

  geometry.clearGroups();
  for (let i = 0; i < positionAttribute.count; i += 3) {
    const normal = new THREE.Vector3(
      normalAttribute.getX(i),
      normalAttribute.getY(i),
      normalAttribute.getZ(i),
    ).normalize();

    let groupIndex = normal.z < 0 ? 5 : 4; // back / front
    if (Math.abs(normal.x) > 0.8) {
      groupIndex = normal.x > 0 ? 0 : 1; // right / left
    } else if (Math.abs(normal.y) > 0.5) {
      groupIndex = normal.y > 0 ? 2 : 3; // up / down
    }
    geometry.addGroup(i, 3, groupIndex);
  }
}

function buildOverlayMaterials(
  boundingBox: THREE.Box3,
  content: string,
  opts: TextOptions,
  font: Font,
): THREE.Material[] | null {
  if (!opts.overlay || !content.trim()) return null;
  const boxHeight = boundingBox.max.y - boundingBox.min.y;
  const boxWidth = boundingBox.max.x - boundingBox.min.x;
  if (boxHeight <= 0 || boxWidth <= 0) return null;

  const aspect = boxWidth / boxHeight;
  const canvas = document.createElement("canvas");
  canvas.height = 200;
  canvas.width = Math.max(32, Math.round(aspect * 200));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const { shapes, totalWidth, totalHeight } = createTextShapes2D({
    text: content,
    font,
    letterSpacing: opts.letterSpacing,
    spacingWidth: opts.spacingWidth,
  });
  if (!totalWidth || !totalHeight) return null;

  const scale = Math.min(canvas.width / totalWidth, canvas.height / totalHeight);
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(scale, -scale);
  ctx.translate(-totalWidth / 2, -totalHeight / 2);
  opts.overlay.renderer(ctx, shapes, canvas.width / scale, canvas.height / scale);
  ctx.restore();

  const cubeMaterials: THREE.Material[] = Array.from({ length: 6 }, () =>
    new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0,
      side: THREE.FrontSide,
    }),
  );

  const canvasTexture = new THREE.CanvasTexture(canvas);
  canvasTexture.needsUpdate = true;
  canvasTexture.repeat.set(1, 1);
  canvasTexture.wrapS = THREE.RepeatWrapping;
  canvasTexture.wrapT = THREE.RepeatWrapping;
  canvasTexture.magFilter = THREE.NearestFilter;
  canvasTexture.minFilter = THREE.NearestFilter;
  canvasTexture.colorSpace = THREE.SRGBColorSpace;

  cubeMaterials[4] = new THREE.MeshBasicMaterial({
    map: canvasTexture,
    transparent: true,
    opacity: 1,
    side: THREE.FrontSide,
    blending: THREE.NormalBlending,
  });

  return cubeMaterials;
}

export function buildText3DGroup(
  item: Text3DData,
  font: Font,
  resolvedFontId: string,
): { group: THREE.Group; unsupportedChars: string[] } {
  const group = new THREE.Group();
  group.position.set(item.position[0], item.position[1], item.position[2]);
  group.rotation.set(item.rotation[0], item.rotation[1], item.rotation[2]);

  const content = item.content || "";
  if (!content.trim()) {
    return { group, unsupportedChars: [] };
  }

  const geometry = createSpacedTextGeometry({
    text: content,
    font,
    size: item.opts.size,
    height: item.opts.depth,
    curveSegments: 12,
    bevelEnabled: false,
    letterSpacing: item.opts.letterSpacing,
    spacingWidth: item.opts.spacingWidth,
  });
  const unsupportedChars = (geometry.userData.unsupportedChars as string[] | undefined) ?? [];
  assignFaceGroups(geometry);

  const boundingBox = new THREE.Box3().setFromObject(new THREE.Mesh(geometry));
  const textureYOffset = getBuiltinFontMeta(resolvedFontId)?.textureYOffset ?? 0;
  const textMaterials = createCubeMaterial(item.opts.materials, boundingBox, textureYOffset);

  const mainMesh = new THREE.Mesh(geometry, textMaterials);
  mainMesh.renderOrder = 2;
  group.add(mainMesh);

  const height = Math.max(0.1, boundingBox.max.y - boundingBox.min.y);
  if (item.opts.outlineWidth > 0) {
    const outlineGeo = createSpacedTextGeometryOutline({
      text: content,
      font,
      size: item.opts.size,
      height: item.opts.depth,
      outlineWidth: item.opts.outlineWidth * (height / 10),
      curveSegments: 12,
      bevelEnabled: false,
      letterSpacing: item.opts.letterSpacing,
      spacingWidth: item.opts.spacingWidth,
    });
    const outlineMat = createMeshBasicMaterialFromOption(
      item.opts.materials.outline,
      false,
      [1, 1],
      [1, 1],
      [0, 0],
      { side: THREE.BackSide, depthTest: false },
    );
    const outlineMesh = new THREE.Mesh(outlineGeo, outlineMat);
    outlineMesh.renderOrder = 1;
    group.add(outlineMesh);
  }

  const overlayMaterials = buildOverlayMaterials(boundingBox, content, item.opts, font);
  if (overlayMaterials) {
    const overlayMesh = new THREE.Mesh(geometry.clone(), overlayMaterials);
    overlayMesh.renderOrder = 3;
    group.add(overlayMesh);
  }

  return { group, unsupportedChars };
}

export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        if ("map" in mat && mat.map instanceof THREE.Texture) {
          mat.map.dispose();
        }
        mat.dispose();
      }
    }
  });
}

export function cloneTextMaterials(materials: TextMaterials): TextMaterials {
  return JSON.parse(JSON.stringify(materials)) as TextMaterials;
}

export async function exportFittedTransparentPng(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  textRoot: THREE.Group,
  width: number,
  height: number,
  padding = 0.08,
): Promise<Blob> {
  return renderTitlePng(renderer, scene, textRoot, width, height, padding);
}

export async function exportCurrentViewPng(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  scale = 2,
): Promise<Blob> {
  const size = renderer.getSize(new THREE.Vector2());
  const width = Math.max(256, Math.round(size.x * scale));
  const height = Math.max(256, Math.round(size.y * scale));
  const target = new THREE.WebGLRenderTarget(width, height, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
  });
  target.texture.colorSpace = THREE.SRGBColorSpace;

  const prevTarget = renderer.getRenderTarget();
  const prevViewport = renderer.getViewport(new THREE.Vector4());
  const prevScissor = renderer.getScissor(new THREE.Vector4());
  const prevScissorTest = renderer.getScissorTest();
  const prevClearColor = renderer.getClearColor(new THREE.Color());
  const prevClearAlpha = renderer.getClearAlpha();

  try {
    renderer.setRenderTarget(target);
    renderer.setViewport(0, 0, width, height);
    renderer.setScissorTest(false);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    renderer.render(scene, camera);

    const pixels = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    const flipped = new Uint8ClampedArray(pixels.length);
    const rowBytes = width * 4;
    for (let y = 0; y < height; y += 1) {
      flipped.set(pixels.subarray(y * rowBytes, (y + 1) * rowBytes), (height - y - 1) * rowBytes);
    }

    // Auto-trim transparent margin with a small padding
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (flipped[(y * width + x) * 4 + 3] > 2) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    const canvas = document.createElement("canvas");
    if (maxX >= minX && maxY >= minY) {
      const pad = Math.round(24 * scale);
      const sx = Math.max(0, minX - pad);
      const sy = Math.max(0, minY - pad);
      const sw = Math.min(width - sx, maxX - minX + 1 + pad * 2);
      const sh = Math.min(height - sy, maxY - minY + 1 + pad * 2);
      const fullCanvas = document.createElement("canvas");
      fullCanvas.width = width;
      fullCanvas.height = height;
      fullCanvas.getContext("2d")!.putImageData(new ImageData(flipped, width, height), 0, 0);
      canvas.width = sw;
      canvas.height = sh;
      canvas.getContext("2d")!.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
    } else {
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d")!.putImageData(new ImageData(flipped, width, height), 0, 0);
    }

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG 编码失败"))), "image/png");
    });
  } finally {
    renderer.setRenderTarget(prevTarget);
    renderer.setViewport(prevViewport);
    renderer.setScissor(prevScissor);
    renderer.setScissorTest(prevScissorTest);
    renderer.setClearColor(prevClearColor, prevClearAlpha);
    target.dispose();
  }
}

export async function exportText3DModel(
  textRoot: THREE.Group,
  format: "glb" | "obj" | "stl",
): Promise<{ blob: Blob; ext: string }> {
  if (format === "glb") {
    const exporter = new GLTFExporter();
    const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        textRoot,
        (result) => {
          if (result instanceof ArrayBuffer) resolve(result);
          else resolve(new TextEncoder().encode(JSON.stringify(result)).buffer);
        },
        (err) => reject(err),
        { binary: true },
      );
    });
    return {
      blob: new Blob([arrayBuffer], { type: "model/gltf-binary" }),
      ext: "glb",
    };
  }
  if (format === "obj") {
    const exporter = new OBJExporter();
    const objText = exporter.parse(textRoot);
    return {
      blob: new Blob([objText], { type: "text/plain;charset=utf-8" }),
      ext: "obj",
    };
  }
  const exporter = new STLExporter();
  const stlResult = exporter.parse(textRoot, { binary: true });
  return {
    blob: new Blob([stlResult], { type: "model/stl" }),
    ext: "stl",
  };
}
