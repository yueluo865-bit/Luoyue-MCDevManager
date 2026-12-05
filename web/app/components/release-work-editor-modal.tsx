"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock3,
  Coins,
  Copy,
  FileText,
  Film,
  Gamepad2,
  Image as ImageIcon,
  Info,
  Layers,
  Loader2,
  Monitor,
  Package,
  Plus,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { ImageCropperModal } from "./image-cropper-modal";
import { PeRichTextEditor } from "./pe-rich-text-editor";
import {
  createDefaultLobbySettings,
  DIAMOND_PRICE_TIERS,
  EMERALD_PRICE_REJECTED_MESSAGE,
  extractRecommendTagIds,
  formatDiscountFold,
  formatReviewElapsed,
  getWorkStatusMeta,
  PE_PRI_TYPE_ADDON,
  PE_PRI_TYPE_FALLBACK,
  PE_PRI_TYPE_LOBBY,
  PE_PRI_TYPE_PREREQUISITE,
  PE_RECOMMEND_TAG_MAX,
  validatePeWorkForm,
  type NetEaseFileInfoDTO,
  type NetEasePriceType,
  type PeChannelDef,
  type ReleaseConstsData,
  type ReleaseDiscountConfig,
  type ReleaseLobbySettings,
  type ReleaseModOption,
  type ReleaseResourceDetail,
  type ReleaseSyncItemInfo,
  type ReleaseVideoItem,
  type UploadedNetEaseFile,
  type WorkItemStatus,
} from "../../lib/mcdev-release-types";
import { formatByteSize } from "../../lib/chunker-types";
import type { SelfTestBuildResult } from "../../lib/selftest-types";

interface ChannelSlotState {
  channelId: number;
  title: string;
  width: number;
  height: number;
  version: number;
  channelUrl: string;
  fileInfo?: NetEaseFileInfoDTO;
  uploading: boolean;
}

interface CorpProofItem {
  url: string;
  fileInfo?: NetEaseFileInfoDTO;
}

interface EditorModalProps {
  mode: "create" | "edit";
  itemId?: string;
  consts: ReleaseConstsData | null;
  constsLoading: boolean;
  boundBuild?: SelfTestBuildResult | null;
  defaultPriType?: number;
  onClose: () => void;
  onSaved: (message: string) => void;
}

type EditorSectionId =
  | "basic"
  | "resource"
  | "lobby"
  | "detail"
  | "price"
  | "images"
  | "video"
  | "pc_sync"
  | "shelf";

async function uploadMediaFile(
  file: File,
  fileType: "zip_package" | "image" | "video",
): Promise<UploadedNetEaseFile> {
  const form = new FormData();
  form.append("file", file);
  form.append("fileType", fileType);
  const res = await fetch("/api/mcdev/release/upload", {
    method: "POST",
    body: form,
    credentials: "same-origin",
  });
  const rawText = await res.text();
  let payload: {
    ok?: boolean;
    file?: UploadedNetEaseFile;
    error?: string;
  } = {};
  try {
    payload = rawText ? (JSON.parse(rawText) as typeof payload) : {};
  } catch {
    throw new Error(
      res.status === 413
        ? "上传文件超出服务端体积限制，请重试"
        : `上传接口返回异常 (${res.status})：${rawText.slice(0, 120) || "空响应"}`,
    );
  }
  if (!res.ok || !payload.ok || !payload.file) {
    throw new Error(payload.error || "上传文件至网易服务器失败");
  }
  return payload.file;
}

async function uploadSelfTestBuild(buildId: string): Promise<UploadedNetEaseFile> {
  const res = await fetch("/api/mcdev/release/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ buildId }),
    credentials: "same-origin",
  });
  const rawText = await res.text();
  let payload: {
    ok?: boolean;
    file?: UploadedNetEaseFile;
    error?: string;
  } = {};
  try {
    payload = rawText ? (JSON.parse(rawText) as typeof payload) : {};
  } catch {
    throw new Error(
      res.status === 413
        ? "自测打包产物超过服务端单次上传大小限制"
        : `直传接口返回异常 (${res.status})：${rawText.slice(0, 120) || "空响应"}`,
    );
  }
  if (!res.ok || !payload.ok || !payload.file) {
    throw new Error(payload.error || "直传自测打包产物失败");
  }
  return payload.file;
}

function buildInitialChannelSlots(
  defs: PeChannelDef[],
  existing: Array<{ channelId: number; channelUrl: string; version: number }>,
): ChannelSlotState[] {
  const existingMap = new Map(existing.map((c) => [c.channelId, c]));
  const result: ChannelSlotState[] = defs.map((d) => {
    const hit = existingMap.get(d.id);
    return {
      channelId: d.id,
      title: d.title,
      width: d.width,
      height: d.height,
      version: hit?.version && hit.version > 0 ? hit.version : d.version,
      channelUrl: hit?.channelUrl || "",
      uploading: false,
    };
  });
  const defIds = new Set(defs.map((d) => d.id));
  for (const ch of existing) {
    if (!defIds.has(ch.channelId)) {
      result.push({
        channelId: ch.channelId,
        title: `展示图 #${ch.channelId}`,
        width: 0,
        height: 0,
        version: ch.version,
        channelUrl: ch.channelUrl,
        uploading: false,
      });
    }
  }
  return result;
}

function sectionForValidationMessage(msg: string | null): EditorSectionId {
  if (!msg) return "basic";
  if (msg.includes("名称") || msg.includes("模组标签")) return "basic";
  if (msg.includes("类别") || msg.includes("分类") || msg.includes("modAPI") || msg.includes("玩法") || msg.includes("主题") || msg.includes("资源文件")) {
    return "resource";
  }
  if (msg.includes("联机大厅") || msg.includes("房间") || msg.includes("人数") || msg.includes("逃跑")) {
    return "lobby";
  }
  if (msg.includes("详情")) return "detail";
  if (msg.includes("定价") || msg.includes("钻石") || msg.includes("绿宝石")) return "price";
  if (msg.includes("图片")) return "images";
  if (msg.includes("视频")) return "video";
  return "basic";
}

export function ReleaseWorkEditorModal({
  mode,
  itemId,
  consts,
  constsLoading,
  boundBuild,
  defaultPriType,
  onClose,
  onSaved,
}: EditorModalProps) {
  const [activeSection, setActiveSection] = useState<EditorSectionId>("basic");
  const [loadingDetail, setLoadingDetail] = useState(mode === "edit");
  const [detailError, setDetailError] = useState("");
  const [detailMeta, setDetailMeta] = useState<{
    itemId: string;
    modCode: string;
    itemVersion: string;
    status: WorkItemStatus;
    rawStatus: string;
    applyReviewTime: string;
    applyReviewTimestampMs: number | null;
    isOnline: boolean;
  }>({
    itemId: itemId || "",
    modCode: "",
    itemVersion: "",
    status: "draft",
    rawStatus: "",
    applyReviewTime: "",
    applyReviewTimestampMs: null,
    isOnline: false,
  });

  // 1. Basic info
  const [itemName, setItemName] = useState(boundBuild?.projectName || "");
  const [isOriginal, setIsOriginal] = useState(true);
  const [corpProofs, setCorpProofs] = useState<CorpProofItem[]>([]);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [isDomainServerItem, setIsDomainServerItem] = useState(false);
  const [syncPcFlag, setSyncPcFlag] = useState(false);
  const [syncMeta, setSyncMeta] = useState<{
    isSync: boolean;
    isSuitablePc: boolean;
    canSynchronizePcOld: boolean;
    syncItemInfo: ReleaseSyncItemInfo | null;
  }>({
    isSync: false,
    isSuitablePc: false,
    canSynchronizePcOld: false,
    syncItemInfo: null,
  });
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [activityDesc, setActivityDesc] = useState("");

  // Related mod & prerequisites
  const [isRelatedMod, setIsRelatedMod] = useState(false);
  const [relatedIsMaster, setRelatedIsMaster] = useState(true);
  const [relatedItemId, setRelatedItemId] = useState("");
  const [relatedItemName, setRelatedItemName] = useState("");
  const [relatedQuery, setRelatedQuery] = useState("");
  const [relatedOptions, setRelatedOptions] = useState<ReleaseModOption[]>([]);
  const [searchingRelated, setSearchingRelated] = useState(false);

  const [prerequisiteItems, setPrerequisiteItems] = useState<ReleaseModOption[]>([]);
  const [prereqQuery, setPrereqQuery] = useState("");
  const [prereqOptions, setPrereqOptions] = useState<ReleaseModOption[]>([]);
  const [searchingPrereq, setSearchingPrereq] = useState(false);

  // 2. PE Resource & Categories (NO MC game version!)
  const [priType, setPriType] = useState<number>(defaultPriType || 1);
  const [subType, setSubType] = useState<number>(0);
  const [modSecondType, setModSecondType] = useState<number>(0);
  const [modVersion, setModVersion] = useState<string>("");
  const [recommendTags, setRecommendTags] = useState<number[]>([]);
  const [peIsAddPlayPlan, setPeIsAddPlayPlan] = useState(false);
  const [mountCallEnabled, setMountCallEnabled] = useState(false);
  const [addVersion, setAddVersion] = useState(true);

  const [existingResInfo, setExistingResInfo] = useState<{
    resName: string;
    resSize: number;
    resMd5: string;
    resTime: string;
    resUrl: string;
  } | null>(null);
  const [activeBoundBuild, setActiveBoundBuild] = useState<SelfTestBuildResult | null>(
    boundBuild || null,
  );
  const [uploadedZip, setUploadedZip] = useState<UploadedNetEaseFile | null>(null);
  const [uploadingZip, setUploadingZip] = useState(false);
  const [dragTarget, setDragTarget] = useState<string>("");

  // 3. Lobby settings
  const [lobby, setLobby] = useState<ReleaseLobbySettings>(createDefaultLobbySettings());
  const [campInput, setCampInput] = useState("");

  // 4. Detail & Update Summary
  const [brief, setBrief] = useState("");
  const [peGameIntroduction, setPeGameIntroduction] = useState("");
  const [updateSummary, setUpdateSummary] = useState("");
  const [currentChangeLog, setCurrentChangeLog] = useState("");

  // 5. Price & Discounts
  const [priceType, setPriceType] = useState<NetEasePriceType>("free");
  const [priceRank, setPriceRank] = useState<number>(-4);
  const [emeraldPrice, setEmeraldPrice] = useState<number>(0);
  const [discounts, setDiscounts] = useState<ReleaseDiscountConfig[]>([]);

  // 6. PE Image Channels
  const [channelSlots, setChannelSlots] = useState<ChannelSlotState[]>([]);
  const [channelsTouched, setChannelsTouched] = useState(false);

  // 7. Promotional Videos
  const [videos, setVideos] = useState<ReleaseVideoItem[]>([]);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadingVideoCoverIdx, setUploadingVideoCoverIdx] = useState<number | null>(null);

  // 8. PC Sync editable fields (sync_item_info)
  const [pcPriType, setPcPriType] = useState<number>(0);
  const [pcSubType, setPcSubType] = useState<number>(0);
  const [pcAvailableScope, setPcAvailableScope] = useState<string>("all");
  const [pcIncludeMap, setPcIncludeMap] = useState<boolean>(false);
  const [pcBrief, setPcBrief] = useState<string>("");
  const [pcInfo, setPcInfo] = useState<string>("");
  const [pcTags, setPcTags] = useState<number[]>([]);
  const [pcChannelSlots, setPcChannelSlots] = useState<ChannelSlotState[]>([]);
  const [pcWeakOffline, setPcWeakOffline] = useState<boolean>(false);
  const [pcWeakOfflineReason, setPcWeakOfflineReason] = useState<string>("");

  // 9. Shelf Settings
  const [weakOffline, setWeakOffline] = useState(false);
  const [weakOfflineReason, setWeakOfflineReason] = useState("");

  // Submit state
  const [submitting, setSubmitting] = useState(false);
  const [submitStage, setSubmitStage] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [copiedKey, setCopiedKey] = useState("");
  const [reviewConfirmOpen, setReviewConfirmOpen] = useState(false);
  const [reviewNoteDraft, setReviewNoteDraft] = useState("");
  const reviewNoteTouchedRef = useRef(false);
  const [cropTask, setCropTask] = useState<{
    kind: "pe_channel" | "pc_channel" | "video_cover";
    id: number;
    file: File;
    title: string;
    width: number;
    height: number;
  } | null>(null);

  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef<Partial<Record<EditorSectionId, HTMLElement | null>>>({});
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const proofInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const channelInputsRef = useRef<Record<number, HTMLInputElement | null>>({});
  const pcChannelInputsRef = useRef<Record<number, HTMLInputElement | null>>({});
  const videoCoverInputsRef = useRef<Record<number, HTMLInputElement | null>>({});
  const rawExistingChannelsRef = useRef<
    Array<{ channelId: number; channelUrl: string; version: number }>
  >([]);
  const rawExistingPcChannelsRef = useRef<
    Array<{ channelId: number; channelUrl: string; version: number }>
  >([]);
  const detailRawRef = useRef<Record<string, unknown> | null>(null);
  const recommendTouchedRef = useRef(false);

  useEffect(() => {
    if (mode !== "edit" || !itemId) return;
    let cancelled = false;
    setLoadingDetail(true);
    setDetailError("");
    recommendTouchedRef.current = false;
    reviewNoteTouchedRef.current = false;
    setReviewNoteDraft("");
    setReviewConfirmOpen(false);

    fetch(`/api/mcdev/release?action=detail&itemId=${encodeURIComponent(itemId)}`, {
      credentials: "same-origin",
    })
      .then((r) => r.json())
      .then((payload: { ok?: boolean; detail?: ReleaseResourceDetail; error?: string }) => {
        if (cancelled) return;
        if (!payload.ok || !payload.detail) {
          setDetailError(payload.error || "加载资源详情失败");
          return;
        }
        const d = payload.detail;
        detailRawRef.current = d.raw || null;
        setDetailMeta({
          itemId: d.itemId,
          modCode: d.modCode,
          itemVersion: d.itemVersion,
          status: d.status,
          rawStatus: d.rawStatus,
          applyReviewTime: d.applyReviewTime || "",
          applyReviewTimestampMs: d.applyReviewTimestampMs ?? null,
          isOnline: d.status === "online",
        });
        setItemName(d.itemName);
        setIsOriginal(d.isOriginal);
        setCorpProofs(d.corpProofImages.map((url) => ({ url })));
        setIsDomainServerItem(d.isDomainServerItem);
        setSyncPcFlag(Boolean(d.syncPcFlag));
        setSyncMeta({
          isSync: Boolean(d.isSync),
          isSuitablePc: Boolean(d.isSuitablePc),
          canSynchronizePcOld: Boolean(d.canSynchronizePcOld),
          syncItemInfo: d.syncItemInfo || null,
        });
        if (d.syncItemInfo) {
          setPcPriType(d.syncItemInfo.priType || 0);
          setPcSubType(d.syncItemInfo.subType || 0);
          setPcAvailableScope(d.syncItemInfo.availableScope || "");
          setPcIncludeMap(Boolean(d.syncItemInfo.includeMap));
          setPcBrief(d.syncItemInfo.brief || "");
          setPcInfo(d.syncItemInfo.info || "");
          setPcTags(d.syncItemInfo.tags || []);
          rawExistingPcChannelsRef.current = d.syncItemInfo.channels || [];
          setPcChannelSlots(
            buildInitialChannelSlots(consts?.pcImageChannels || [], d.syncItemInfo.channels || []),
          );
          setPcWeakOffline(Boolean(d.syncItemInfo.weakOffline));
          setPcWeakOfflineReason(d.syncItemInfo.weakOfflineReason || "");
        } else {
          rawExistingPcChannelsRef.current = [];
          setPcChannelSlots(buildInitialChannelSlots(consts?.pcImageChannels || [], []));
        }
        setTags(d.tags);
        setActivityDesc(d.activityDesc);

        setIsRelatedMod(d.isRelatedMod);
        setRelatedIsMaster(d.relatedIsMaster);
        setRelatedItemId(d.relatedItemId);
        setRelatedItemName(d.relatedItemName || d.relatedItemId);
        setPrerequisiteItems(d.prerequisiteItems);

        setPriType(d.priType || 1);
        setSubType(d.subType || 0);
        setModSecondType(d.modSecondType || 0);
        setModVersion(d.modVersion || "");
        const resolvedRecommend =
          d.recommendTags && d.recommendTags.length > 0
            ? d.recommendTags
            : d.raw
              ? extractRecommendTagIds(d.raw, consts)
              : [];
        setRecommendTags(resolvedRecommend);
        setPeIsAddPlayPlan(d.peIsAddPlayPlan);
        setMountCallEnabled(d.mountCallEnabled);

        if (d.resList[0]) {
          setExistingResInfo({
            resName: d.resList[0].resName,
            resSize: d.resList[0].resSize,
            resMd5: d.resList[0].resMd5,
            resTime: d.resList[0].resTime,
            resUrl: d.resList[0].resUrl || d.resList[0].cdnUrl,
          });
        }

        setLobby(d.lobby || createDefaultLobbySettings());
        setBrief(d.brief);
        setPeGameIntroduction(d.info || d.peGameIntroduction);
        setUpdateSummary(d.updateSummary);
        setCurrentChangeLog(d.currentChangeLog);

        setPriceType(d.priceType);
        setPriceRank(d.priceRank);
        if (d.priceType === "point") setEmeraldPrice(d.price);
        setDiscounts(d.discounts || []);

        rawExistingChannelsRef.current = d.channels;
        setChannelSlots(buildInitialChannelSlots(consts?.peImageChannels || [], d.channels));
        setVideos(d.videos || []);
        setWeakOffline(d.weakOffline);
        setWeakOfflineReason(d.weakOfflineReason);
      })
      .catch((err) => {
        if (!cancelled) {
          setDetailError(err instanceof Error ? err.message : "加载资源详情失败");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, itemId]);

  useEffect(() => {
    if (!consts?.peImageChannels?.length) return;
    setChannelSlots((prev) => {
      if (prev.length === 0) {
        return buildInitialChannelSlots(consts.peImageChannels, rawExistingChannelsRef.current);
      }
      const prevMap = new Map(prev.map((s) => [s.channelId, s]));
      return consts.peImageChannels.map((def) => {
        const hit = prevMap.get(def.id);
        return {
          channelId: def.id,
          title: def.title,
          width: def.width,
          height: def.height,
          version: hit?.version && hit.version > 0 ? hit.version : def.version,
          channelUrl: hit?.channelUrl || "",
          fileInfo: hit?.fileInfo,
          uploading: hit?.uploading || false,
        };
      });
    });
  }, [consts]);

  useEffect(() => {
    if (!consts || recommendTouchedRef.current || !detailRawRef.current) return;
    setRecommendTags((prev) => {
      if (prev.length > 0) return prev;
      const extracted = extractRecommendTagIds(detailRawRef.current!, consts);
      return extracted.length > 0 ? extracted : prev;
    });
  }, [consts]);

  useEffect(() => {
    if (!consts?.pcImageChannels?.length) return;
    setPcChannelSlots((prev) => {
      if (prev.length === 0) {
        return buildInitialChannelSlots(consts.pcImageChannels, rawExistingPcChannelsRef.current);
      }
      const prevMap = new Map(prev.map((s) => [s.channelId, s]));
      return consts.pcImageChannels.map((def) => {
        const hit = prevMap.get(def.id);
        return {
          channelId: def.id,
          title: def.title,
          width: def.width,
          height: def.height,
          version: hit?.version && hit.version > 0 ? hit.version : def.version,
          channelUrl: hit?.channelUrl || "",
          fileInfo: hit?.fileInfo,
          uploading: hit?.uploading || false,
        };
      });
    });
  }, [consts]);

  const priTypeOptions = consts?.priTypes?.length ? consts.priTypes : PE_PRI_TYPE_FALLBACK;
  const pcPriTypeOptions = consts?.pcPriTypes || [];
  const pcSubTypeOptions = useMemo(
    () => consts?.pcSubTypesByPriType?.[pcPriType] || [],
    [consts, pcPriType],
  );
  const pcAvailableScopes = consts?.pcAvailableScopes || [];
  const pcTagOptions = consts?.pcTags || [];
  const filledPcChannelCount = useMemo(
    () => pcChannelSlots.filter((s) => Boolean(s.channelUrl || s.fileInfo)).length,
    [pcChannelSlots],
  );
  const subTypeOptions = useMemo(
    () => consts?.subTypesByPriType?.[priType] || [],
    [consts, priType],
  );
  const modSecondOptions = consts?.modSecondTypes || [];
  const selectedModSecond = useMemo(
    () => modSecondOptions.find((m) => m.id === modSecondType) || null,
    [modSecondOptions, modSecondType],
  );
  const requiresModVersion = Boolean(
    priType === PE_PRI_TYPE_ADDON && selectedModSecond?.modVersion,
  );
  const gameplayOptions = consts?.recommendTags?.gameplay || [];
  const themeOptions = consts?.recommendTags?.theme || [];
  const lobbyTagOptions = consts?.lobbyTags || [];
  const itemTagLimit = consts?.itemTagLimit || 10;

  const isPrerequisite = priType === PE_PRI_TYPE_PREREQUISITE;
  const isLobby = priType === PE_PRI_TYPE_LOBBY;

  useEffect(() => {
    if (!syncPcFlag) return;
    if (pcPriType <= 0 && pcPriTypeOptions.length > 0) {
      const peTitle = priTypeOptions.find((o) => o.id === priType)?.title || "";
      const titleHints: Record<string, string[]> = {
        地图: ["玩法组件", "玩法模组", "地图"],
        模组: ["功能组件", "功能模组"],
        材质光影: ["视觉组件", "视觉模组"],
        皮肤: ["形象组件", "形象模组"],
        联机大厅: ["联机大厅"],
        礼包: ["礼包"],
      };
      const matchedHint = Object.entries(titleHints).find(([k]) => peTitle.includes(k))?.[1] || [];
      const matchedOpt =
        pcPriTypeOptions.find((o) => matchedHint.some((h) => o.title.includes(h))) ||
        pcPriTypeOptions[0];
      if (matchedOpt) setPcPriType(matchedOpt.id);
    }
  }, [syncPcFlag, pcPriType, pcPriTypeOptions, priType, priTypeOptions]);

  useEffect(() => {
    if (!syncPcFlag) return;
    if (pcSubTypeOptions.length > 0 && !pcSubTypeOptions.some((s) => s.id === pcSubType)) {
      setPcSubType(pcSubTypeOptions[0].id);
    } else if (pcSubTypeOptions.length === 0 && pcSubType !== 0) {
      setPcSubType(0);
    }
  }, [syncPcFlag, pcSubTypeOptions, pcSubType]);

  useEffect(() => {
    if (subTypeOptions.length > 0 && !subTypeOptions.some((s) => s.id === subType)) {
      setSubType(subTypeOptions[0].id);
    } else if (subTypeOptions.length === 0 && subType !== 0) {
      setSubType(0);
    }
  }, [subTypeOptions, subType]);

  useEffect(() => {
    if (isPrerequisite && priceType !== "free") {
      setPriceType("free");
      setPriceRank(-4);
    }
  }, [isPrerequisite, priceType]);

  const hasResource = Boolean(
    uploadedZip || activeBoundBuild || existingResInfo?.resUrl || existingResInfo?.resName,
  );
  const filledChannelIds = useMemo(
    () => channelSlots.filter((s) => Boolean(s.channelUrl || s.fileInfo)).map((s) => s.channelId),
    [channelSlots],
  );
  const requiredChannelIds = useMemo(
    () => (consts?.peImageChannels || []).map((c) => c.id),
    [consts],
  );

  const selectedDiamondPrice = useMemo(() => {
    if (priceType !== "diamond") return 0;
    return DIAMOND_PRICE_TIERS.find((t) => t.rank === priceRank)?.price ?? 300;
  }, [priceType, priceRank]);

  const validationMessage = useMemo(
    () =>
      validatePeWorkForm({
        itemName,
        priType,
        subType,
        modSecondType,
        modVersion,
        requiresModVersion,
        availableSubTypesCount: subTypeOptions.length,
        availableModSecondTypesCount: modSecondOptions.length,
        tags,
        recommendTags,
        gameplayTagIds: gameplayOptions.map((g) => g.id),
        themeTagIds: themeOptions.map((t) => t.id),
        peDetail: peGameIntroduction || brief,
        hasResource,
        priceType,
        priceRank,
        requiredChannelIds,
        filledChannelIds,
        skipUntouchedChannels: mode === "edit" && !channelsTouched,
        hasVideo: videos.some((v) => Boolean(v.url || v.fileInfo)),
        lobby,
      }),
    [
      itemName,
      priType,
      subType,
      modSecondType,
      modVersion,
      requiresModVersion,
      subTypeOptions.length,
      modSecondOptions.length,
      tags,
      recommendTags,
      gameplayOptions,
      themeOptions,
      peGameIntroduction,
      brief,
      hasResource,
      priceType,
      priceRank,
      requiredChannelIds,
      filledChannelIds,
      mode,
      channelsTouched,
      videos,
      lobby,
    ],
  );

  const filteredTagSuggestions = useMemo(() => {
    const q = tagInput.trim().toLowerCase();
    const chosen = new Set(tags);
    return (consts?.tags || [])
      .filter((t) => !chosen.has(t.name) && (!q || t.name.toLowerCase().includes(q)))
      .slice(0, 32);
  }, [consts?.tags, tags, tagInput]);

  function scrollToSection(id: EditorSectionId) {
    setActiveSection(id);
    const el = sectionRefs.current[id];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function handleScrollSpy() {
    const container = scrollBodyRef.current;
    if (!container) return;
    const top = container.scrollTop + 48;
    const order: EditorSectionId[] = [
      "basic",
      "resource",
      "lobby",
      "detail",
      "price",
      "images",
      "video",
      "pc_sync",
      "shelf",
    ];
    let current: EditorSectionId = "basic";
    for (const id of order) {
      const el = sectionRefs.current[id];
      if (!el) continue;
      if (el.offsetTop <= top) current = id;
    }
    setActiveSection(current);
  }

  function copyValue(key: string, value: string) {
    if (!value) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(""), 1600);
  }

  function addTagValue(raw: string) {
    const val = raw.trim();
    if (!val) return;
    if (tags.includes(val) || tags.length >= itemTagLimit) return;
    setTags((prev) => [...prev, val]);
    setTagInput("");
  }

  function toggleRecommendTag(id: number) {
    recommendTouchedRef.current = true;
    setRecommendTags((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= PE_RECOMMEND_TAG_MAX) return prev;
      return [...prev, id];
    });
  }

  function togglePcTag(id: number) {
    setPcTags((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handlePcChannelImageSelect(
    channelId: number,
    file: File | undefined,
    skipCrop = false,
  ) {
    if (!file) return;
    if (!skipCrop) {
      const slot = pcChannelSlots.find((s) => s.channelId === channelId);
      if (slot && slot.width > 0 && slot.height > 0) {
        setCropTask({
          kind: "pc_channel",
          id: channelId,
          file,
          title: `裁剪 PC 展示图 · ${slot.title}`,
          width: slot.width,
          height: slot.height,
        });
        return;
      }
    }
    setPcChannelSlots((prev) =>
      prev.map((s) => (s.channelId === channelId ? { ...s, uploading: true } : s)),
    );
    setSubmitError("");
    try {
      const uploaded = await uploadMediaFile(file, "image");
      setPcChannelSlots((prev) =>
        prev.map((s) =>
          s.channelId === channelId
            ? { ...s, channelUrl: uploaded.url, fileInfo: uploaded.fileInfo, uploading: false }
            : s,
        ),
      );
    } catch (err) {
      setPcChannelSlots((prev) =>
        prev.map((s) => (s.channelId === channelId ? { ...s, uploading: false } : s)),
      );
      setSubmitError(err instanceof Error ? err.message : "上传 PC 展示图片失败");
    }
  }

  function toggleLobbyTag(id: number) {
    setLobby((prev) => ({
      ...prev,
      lobbyTags: prev.lobbyTags.includes(id)
        ? prev.lobbyTags.filter((x) => x !== id)
        : [...prev.lobbyTags, id],
    }));
  }

  async function searchMods(kind: "related" | "prerequisite", q: string) {
    if (kind === "related") setSearchingRelated(true);
    else setSearchingPrereq(true);
    try {
      const res = await fetch(
        `/api/mcdev/release?action=search_mods&mode=${kind}&q=${encodeURIComponent(q.trim())}`,
        { credentials: "same-origin" },
      );
      const data = (await res.json()) as { ok?: boolean; mods?: ReleaseModOption[] };
      if (data.ok && Array.isArray(data.mods)) {
        if (kind === "related") setRelatedOptions(data.mods);
        else setPrereqOptions(data.mods);
      }
    } finally {
      if (kind === "related") setSearchingRelated(false);
      else setSearchingPrereq(false);
    }
  }

  async function handleZipSelect(file: File | undefined) {
    if (!file) return;
    setUploadingZip(true);
    setSubmitError("");
    try {
      const uploaded = await uploadMediaFile(file, "zip_package");
      setUploadedZip(uploaded);
      setActiveBoundBuild(null);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "上传资源 ZIP 失败");
    } finally {
      setUploadingZip(false);
    }
  }

  async function handleChannelImageSelect(
    channelId: number,
    file: File | undefined,
    skipCrop = false,
  ) {
    if (!file) return;
    if (!skipCrop) {
      const slot = channelSlots.find((s) => s.channelId === channelId);
      if (slot && slot.width > 0 && slot.height > 0) {
        setCropTask({
          kind: "pe_channel",
          id: channelId,
          file,
          title: `裁剪 PE 展示图 · ${slot.title}`,
          width: slot.width,
          height: slot.height,
        });
        return;
      }
    }
    setChannelsTouched(true);
    setChannelSlots((prev) =>
      prev.map((s) => (s.channelId === channelId ? { ...s, uploading: true } : s)),
    );
    setSubmitError("");
    try {
      const uploaded = await uploadMediaFile(file, "image");
      setChannelSlots((prev) =>
        prev.map((s) =>
          s.channelId === channelId
            ? { ...s, channelUrl: uploaded.url, fileInfo: uploaded.fileInfo, uploading: false }
            : s,
        ),
      );
    } catch (err) {
      setChannelSlots((prev) =>
        prev.map((s) => (s.channelId === channelId ? { ...s, uploading: false } : s)),
      );
      setSubmitError(err instanceof Error ? err.message : "上传图片失败");
    }
  }

  async function handleCorpProofSelect(file: File | undefined) {
    if (!file) return;
    setUploadingProof(true);
    setSubmitError("");
    try {
      const uploaded = await uploadMediaFile(file, "image");
      setCorpProofs((prev) => [...prev, { url: uploaded.url, fileInfo: uploaded.fileInfo }]);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "上传授权证明图失败");
    } finally {
      setUploadingProof(false);
    }
  }

  async function handleVideoSelect(file: File | undefined) {
    if (!file) return;
    setUploadingVideo(true);
    setSubmitError("");
    try {
      const uploaded = await uploadMediaFile(file, "video");
      setVideos((prev) => [
        ...prev,
        { url: uploaded.url, cover: "", size: uploaded.size, fileInfo: uploaded.fileInfo },
      ]);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "上传宣传视频失败");
    } finally {
      setUploadingVideo(false);
    }
  }

  async function handleVideoCoverSelect(
    index: number,
    file: File | undefined,
    skipCrop = false,
  ) {
    if (!file) return;
    if (!skipCrop) {
      setCropTask({
        kind: "video_cover",
        id: index,
        file,
        title: `裁剪宣传视频封面 #${index + 1}`,
        width: 1280,
        height: 720,
      });
      return;
    }
    setUploadingVideoCoverIdx(index);
    setSubmitError("");
    try {
      const uploaded = await uploadMediaFile(file, "image");
      setVideos((prev) =>
        prev.map((v, i) =>
          i === index ? { ...v, cover: uploaded.url, coverFileInfo: uploaded.fileInfo } : v,
        ),
      );
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "上传视频封面失败");
    } finally {
      setUploadingVideoCoverIdx(null);
    }
  }

  useEffect(() => {
    if (!reviewConfirmOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        event.preventDefault();
        setReviewConfirmOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [reviewConfirmOpen, submitting]);

  function validateBeforeSubmit(afterAction: "" | "apply_self_test" | "apply_review"): boolean {
    if (afterAction !== "" && validationMessage) {
      setSubmitError(validationMessage);
      scrollToSection(sectionForValidationMessage(validationMessage));
      return false;
    }
    if (!itemName.trim()) {
      setSubmitError("请输入资源名称");
      scrollToSection("basic");
      return false;
    }
    if (priceType === "point") {
      setSubmitError(EMERALD_PRICE_REJECTED_MESSAGE);
      scrollToSection("price");
      return false;
    }
    return true;
  }

  function openReviewConfirm() {
    if (submitting || loadingDetail) return;
    if (!validateBeforeSubmit("apply_review")) return;
    setSubmitError("");
    if (!reviewNoteTouchedRef.current) {
      const rawReviewText =
        detailRawRef.current && typeof detailRawRef.current.apply_review_text === "string"
          ? detailRawRef.current.apply_review_text.trim()
          : "";
      setReviewNoteDraft(rawReviewText);
    }
    setReviewConfirmOpen(true);
  }

  async function handleSubmit(
    afterAction: "" | "apply_self_test" | "apply_review",
    explicitReviewText?: string,
  ) {
    if (submitting) return;
    if (!validateBeforeSubmit(afterAction)) return;

    setSubmitting(true);
    setSubmitError("");

    try {
      let finalZip = uploadedZip;
      if (!finalZip && activeBoundBuild) {
        setSubmitStage(`正在直传自测打包产物 ${activeBoundBuild.outputName}…`);
        finalZip = await uploadSelfTestBuild(activeBoundBuild.buildId);
        setUploadedZip(finalZip);
      }

      const resolvedDiamond = DIAMOND_PRICE_TIERS.find((t) => t.rank === priceRank);
      const resolvedPrice = priceType === "diamond" ? (resolvedDiamond?.price ?? 300) : 0;

      const formPayload = {
        itemName: itemName.trim(),
        priType,
        subType,
        modSecondType: priType === PE_PRI_TYPE_ADDON ? modSecondType : 0,
        modVersion: requiresModVersion ? modVersion : "",
        recommendTags: isPrerequisite ? [] : recommendTags,
        recommendTagsTouched: isPrerequisite ? false : recommendTouchedRef.current,
        tags,
        brief: brief.trim(),
        info: peGameIntroduction.trim(),
        peGameIntroduction: peGameIntroduction.trim(),
        updateSummary: updateSummary.trim(),
        currentChangeLog: currentChangeLog.trim(),
        activityDesc: activityDesc.trim(),
        isOriginal,
        corpProofUploads: corpProofs.filter((c) => c.fileInfo).map((c) => c.fileInfo!),
        corpProofUrls: corpProofs.filter((c) => !c.fileInfo && c.url).map((c) => c.url),
        isDomainServerItem,
        syncPcFlag: isPrerequisite ? false : syncPcFlag,
        syncItem:
          !isPrerequisite && syncPcFlag
            ? {
                priType: pcPriType,
                subType: pcSubType,
                availableScope: pcAvailableScope,
                includeMap: pcIncludeMap,
                brief: pcBrief.trim(),
                info: pcInfo.trim(),
                tags: pcTags,
                channels: pcChannelSlots
                  .filter((s) => Boolean(s.channelUrl || s.fileInfo))
                  .map((s) => ({
                    channelId: s.channelId,
                    version: s.version,
                    fileInfo: s.fileInfo,
                    channelUrl: s.channelUrl,
                  })),
                weakOffline: pcWeakOffline,
                weakOfflineReason: pcWeakOfflineReason.trim(),
              }
            : undefined,
        peIsAddPlayPlan,
        mountCallEnabled,
        addVersion,
        weakOffline,
        weakOfflineReason,
        priceType,
        priceRank: priceType === "free" ? -4 : priceRank,
        price: resolvedPrice,
        discounts,
        isRelatedMod,
        relatedIsMaster,
        relatedItemId,
        prerequisiteItems,
        lobby,
        resFile: finalZip
          ? {
              fileInfo: finalZip.fileInfo,
              url: finalZip.url,
              fileName: finalZip.fileName,
              addVersion,
            }
          : undefined,
        channels: channelSlots
          .filter((s) => Boolean(s.channelUrl || s.fileInfo))
          .map((s) => ({
            channelId: s.channelId,
            version: s.version,
            fileInfo: s.fileInfo,
            channelUrl: s.channelUrl,
          })),
        videos: videos.map((v) => ({
          url: v.url,
          cover: v.cover,
          size: v.size,
          fileInfo: v.fileInfo,
          coverFileInfo: v.coverFileInfo,
        })),
        isCheckApply: false,
      };

      setSubmitStage(
        mode === "create" ? "正在提交至网易开发者平台创建 PE 作品…" : "正在保存 PE 作品更新…",
      );
      const saveRes = await fetch("/api/mcdev/release", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: mode === "create" ? "create_item" : "update_item",
          itemId: mode === "edit" ? detailMeta.itemId : undefined,
          form: formPayload,
        }),
        credentials: "same-origin",
      });
      const savePayload = (await saveRes.json()) as {
        ok?: boolean;
        itemId?: string;
        error?: string;
      };
      if (!saveRes.ok || !savePayload.ok) {
        throw new Error(
          savePayload.error || (mode === "create" ? "创建 PE 资源失败" : "保存更新失败"),
        );
      }

      const targetItemId = mode === "edit" ? detailMeta.itemId : savePayload.itemId || "";
      if (afterAction === "apply_self_test" && targetItemId) {
        setSubmitStage("正在申请官方自测…");
        const stRes = await fetch("/api/mcdev/release", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "apply_self_test", itemId: targetItemId }),
          credentials: "same-origin",
        });
        const stPayload = (await stRes.json()) as { ok?: boolean; error?: string };
        if (!stRes.ok || !stPayload.ok) {
          onSaved(`资源已保存，但自动申请自测失败：${stPayload.error || "请手动点击申请自测"}`);
          return;
        }
        onSaved(mode === "create" ? "PE 新资源已创建并申请自测" : "PE 资源已更新并申请自测");
        return;
      }

      if (afterAction === "apply_review" && targetItemId) {
        setSubmitStage("正在提交官方审核…");
        const reviewText = String(explicitReviewText ?? "").trim();
        const rvRes = await fetch("/api/mcdev/release", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "apply_review",
            itemId: targetItemId,
            reviewText,
            isCheckApply: false,
          }),
          credentials: "same-origin",
        });
        const rvPayload = (await rvRes.json()) as { ok?: boolean; error?: string };
        if (!rvRes.ok || !rvPayload.ok) {
          setReviewConfirmOpen(false);
          onSaved(`资源已保存，但自动提审失败：${rvPayload.error || "请手动点击提交审核"}`);
          return;
        }
        setReviewConfirmOpen(false);
        onSaved(mode === "create" ? "PE 新资源已创建并提交审核" : "PE 资源已更新并提交审核");
        return;
      }

      onSaved(mode === "create" ? "PE 新资源草稿创建成功" : "PE 资源修改已保存");
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "提交失败");
    } finally {
      setSubmitting(false);
      setSubmitStage("");
    }
  }

  const todayYmd = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  const statusMeta = getWorkStatusMeta(detailMeta.status, detailMeta.rawStatus);

  const basicDone = Boolean(itemName.trim()) && (isPrerequisite || tags.length > 0);
  const resourceDone =
    hasResource &&
    priType > 0 &&
    (subTypeOptions.length === 0 || subType > 0) &&
    (!requiresModVersion || Boolean(modVersion));
  const detailDone = Boolean(
    String(peGameIntroduction || brief)
      .replace(/<[^>]*>/g, "")
      .trim(),
  );
  const priceDone = isPrerequisite || priceType === "free" || (priceType === "diamond" && priceRank >= 0);
  const imagesDone =
    channelSlots.length > 0 && filledChannelIds.length >= requiredChannelIds.length;
  const videoRequired = priceType === "diamond";
  const videoDone = !videoRequired || videos.length > 0;

  const outlineItems: Array<{
    id: EditorSectionId;
    label: string;
    icon: typeof Info;
    badge?: string;
    ok?: boolean;
    warn?: boolean;
    hidden?: boolean;
  }> = [
    {
      id: "basic",
      label: "基本信息",
      icon: Info,
      badge: tags.length ? `${tags.length} 标签` : undefined,
      ok: basicDone,
    },
    {
      id: "resource",
      label: "PE 资源与分类",
      icon: Package,
      badge: hasResource ? "已含包" : "待上传",
      ok: resourceDone,
      warn: !hasResource,
    },
    {
      id: "lobby",
      label: "联机大厅设置",
      icon: Gamepad2,
      hidden: !isLobby,
      ok: lobby.lobbyTags.length > 0,
      warn: isLobby && lobby.lobbyTags.length === 0,
    },
    {
      id: "detail",
      label: "详情与纪要",
      icon: FileText,
      ok: detailDone,
    },
    {
      id: "price",
      label: "定价与折扣",
      icon: Coins,
      badge:
        priceType === "diamond"
          ? `${selectedDiamondPrice} 钻${
              discounts.length === 1
                ? ` · ${formatDiscountFold(discounts[0].percent)}`
                : discounts.length > 1
                  ? ` · ${discounts.length}条折扣`
                  : ""
            }`
          : priceType === "point"
            ? "需修改"
            : "免费",
      ok: priceDone,
      warn: priceType === "point",
    },
    {
      id: "images",
      label: "PE 展示图片",
      icon: ImageIcon,
      badge: channelSlots.length ? `${filledChannelIds.length}/${channelSlots.length}` : undefined,
      ok: imagesDone,
    },
    {
      id: "video",
      label: "宣传视频",
      icon: Film,
      badge: videoRequired ? (videos.length ? "已传" : "必填") : videos.length ? `${videos.length}` : undefined,
      ok: videoDone,
      warn: videoRequired && !videos.length,
    },
    {
      id: "pc_sync",
      label: "PC 同步配置",
      icon: Monitor,
      badge: pcChannelSlots.length
        ? `${filledPcChannelCount}/${pcChannelSlots.length}`
        : syncMeta.isSync
          ? "已同步"
          : "已开启",
      ok: Boolean(pcInfo.replace(/<[^>]*>/g, "").trim()) && (!pcChannelSlots.length || filledPcChannelCount > 0),
      hidden: isPrerequisite || !syncPcFlag,
    },
    {
      id: "shelf",
      label: "下架设置",
      icon: SlidersHorizontal,
      badge: weakOffline ? "弱下架" : undefined,
      hidden: mode !== "edit",
    },
  ];

  return (
    <>
    <div
      className="mailbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={mode === "create" ? "发布新 PE 资源" : "编辑 PE 资源"}
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting && !reviewConfirmOpen && !cropTask) {
          onClose();
        }
      }}
    >
      <div className="release-editor-modal is-workspace">
        {/* Top Bar */}
        <header className="release-editor-head">
          <div className="release-editor-head-title">
            <div className="release-editor-title-line">
              <h2>
                {mode === "create"
                  ? "发布新 PE 资源"
                  : itemName || `编辑 PE 资源 ${detailMeta.itemId}`}
              </h2>
              {mode === "edit" ? (
                <>
                  <span className={`release-status-badge is-${statusMeta.tone}`}>
                    {statusMeta.label}
                  </span>
                  {(detailMeta.status === "reviewing" || detailMeta.status === "updating") &&
                  detailMeta.applyReviewTimestampMs ? (
                    <span
                      className="release-review-elapsed"
                      title={
                        detailMeta.applyReviewTime
                          ? `提审时间：${detailMeta.applyReviewTime}`
                          : undefined
                      }
                    >
                      <Clock3 size={12} aria-hidden="true" />
                      {formatReviewElapsed(detailMeta.applyReviewTimestampMs)}
                    </span>
                  ) : null}
                  <span
                    className={`release-meta-chip ${
                      syncMeta.isSync
                        ? "is-pc-sync"
                        : syncPcFlag
                          ? "is-pc-pending"
                          : "is-pe-only"
                    }`}
                  >
                    <Monitor size={11} aria-hidden="true" />
                    {syncMeta.isSync ? "已同步 PC" : syncPcFlag ? "同步至 PC" : "仅 PE"}
                  </span>
                </>
              ) : (
                <span className="release-status-badge is-info">PE 基岩版新建</span>
              )}
            </div>
            <small>
              左侧导航快速定位分区 · 右侧一页流畅编辑全部 PE 字段
              {constsLoading ? " · 正在同步官方配置…" : ""}
            </small>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭编辑器"
            disabled={submitting}
            onClick={onClose}
          >
            <X size={17} aria-hidden="true" />
          </button>
        </header>

        {/* Two-Column Split Workspace */}
        <div className="release-editor-workspace">
          {/* Left Sticky Outline */}
          <aside className="release-editor-rail" aria-label="PE 编辑分区导航">
            {outlineItems
              .filter((o) => !o.hidden)
              .map((o) => {
                const Icon = o.icon;
                return (
                  <button
                    key={o.id}
                    type="button"
                    className={`release-rail-item ${activeSection === o.id ? "is-active" : ""}`}
                    onClick={() => scrollToSection(o.id)}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span className="release-rail-label">{o.label}</span>
                    {o.badge ? (
                      <em className={`release-rail-badge ${o.warn ? "is-warn" : ""}`}>{o.badge}</em>
                    ) : o.ok ? (
                      <CheckCircle2 size={14} className="release-rail-ok" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })}
          </aside>

          {/* Right Continuous Scrollable Form */}
          <div
            ref={scrollBodyRef}
            className="release-editor-canvas"
            onScroll={handleScrollSpy}
          >
            {loadingDetail ? (
              <div className="mailbox-empty">
                <Loader2 size={24} className="is-spinning" aria-hidden="true" />
                <span>正在拉取 PE 资源完整配置…</span>
              </div>
            ) : detailError ? (
              <div className="mailbox-empty is-error">
                <AlertTriangle size={24} aria-hidden="true" />
                <p>{detailError}</p>
              </div>
            ) : (
              <div className="release-editor-stack">
                {/* SECTION 1: BASIC INFO */}
                <section
                  ref={(el) => {
                    sectionRefs.current.basic = el;
                  }}
                  className="release-section-card"
                >
                  <header className="release-section-head">
                    <h3>
                      <Info size={16} aria-hidden="true" />
                      1. 基本信息
                    </h3>
                    <small>名称、原创声明、关联/前置模组与检索标签</small>
                  </header>

                  {mode === "edit" ? (
                    <div className="release-readonly-strip">
                      <div>
                        <span>资源 ID</span>
                        <strong>{detailMeta.itemId}</strong>
                        <button
                          type="button"
                          className="release-copy-btn"
                          onClick={() => copyValue("id", detailMeta.itemId)}
                        >
                          {copiedKey === "id" ? <Check size={12} /> : <Copy size={12} />}
                          {copiedKey === "id" ? "已复制" : "复制"}
                        </button>
                      </div>
                      {detailMeta.modCode ? (
                        <div>
                          <span>模组码</span>
                          <strong>{detailMeta.modCode}</strong>
                          <button
                            type="button"
                            className="release-copy-btn"
                            onClick={() => copyValue("code", detailMeta.modCode)}
                          >
                            {copiedKey === "code" ? <Check size={12} /> : <Copy size={12} />}
                            {copiedKey === "code" ? "已复制" : "复制"}
                          </button>
                        </div>
                      ) : null}
                      {detailMeta.itemVersion ? (
                        <div>
                          <span>当前版本</span>
                          <strong>v{detailMeta.itemVersion}</strong>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="release-grid-2">
                    <label className="release-field">
                      <span>资源名称 *</span>
                      <input
                        type="text"
                        value={itemName}
                        onChange={(e) => setItemName(e.target.value)}
                        placeholder="输入 PE 作品展示名称"
                        maxLength={60}
                      />
                    </label>
                    <label className="release-field">
                      <span>活动参与说明（选填）</span>
                      <input
                        type="text"
                        value={activityDesc}
                        onChange={(e) => setActivityDesc(e.target.value)}
                        placeholder="参与官方创作活动时填写"
                      />
                    </label>
                  </div>

                  <div className={`release-switch-grid ${isPrerequisite ? "" : "is-cols-2"}`}>
                    <label className="release-switch-card">
                      <div>
                        <strong>原创作品</strong>
                        <small>非原创需上传授权证明图</small>
                      </div>
                      <input
                        type="checkbox"
                        checked={isOriginal}
                        onChange={(e) => setIsOriginal(e.target.checked)}
                      />
                    </label>

                    <label className="release-switch-card">
                      <div>
                        <strong>加入「我的山头」专区</strong>
                        <small>官方 `is_domain_server_item` 标识</small>
                      </div>
                      <input
                        type="checkbox"
                        checked={isDomainServerItem}
                        onChange={(e) => setIsDomainServerItem(e.target.checked)}
                      />
                    </label>

                    {!isPrerequisite ? (
                      <label className="release-switch-card">
                        <div>
                          <strong>同步至 PC 端</strong>
                          <small>
                            {syncMeta.isSync
                              ? "状态：已同步生成 PC 模组"
                              : syncPcFlag
                                ? "状态：已开启同步（下方可编辑 PC 内容）"
                                : "开启后可编辑 PC 分类、介绍与展示图"}
                          </small>
                        </div>
                        <input
                          type="checkbox"
                          checked={syncPcFlag}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setSyncPcFlag(next);
                            if (next) {
                              if (!pcBrief && brief) setPcBrief(brief);
                              if (!pcInfo && peGameIntroduction) setPcInfo(peGameIntroduction);
                            }
                          }}
                        />
                      </label>
                    ) : null}

                    <label className="release-switch-card">
                      <div>
                        <strong>关联模组（主包 / 副包）</strong>
                        <small>配置 DLC 关联关系</small>
                      </div>
                      <input
                        type="checkbox"
                        checked={isRelatedMod}
                        onChange={(e) => setIsRelatedMod(e.target.checked)}
                      />
                    </label>
                  </div>

                  {!isPrerequisite && (syncMeta.isSync || syncPcFlag || syncMeta.syncItemInfo) ? (
                    <div className="release-pc-sync-strip">
                      <div className="release-pc-sync-main">
                        <Monitor size={15} aria-hidden="true" />
                        <strong>PC 端同步状态</strong>
                        <span
                          className={`release-meta-chip ${
                            syncMeta.isSync ? "is-pc-sync" : "is-pc-pending"
                          }`}
                        >
                          {syncMeta.isSync ? "已同步 PC" : "已勾选同步至 PC"}
                        </span>
                        {syncMeta.syncItemInfo?.rawStatus ? (
                          <span
                            className={`release-status-badge is-${
                              getWorkStatusMeta(
                                syncMeta.syncItemInfo.status,
                                syncMeta.syncItemInfo.rawStatus,
                              ).tone
                            }`}
                          >
                            PC：
                            {
                              getWorkStatusMeta(
                                syncMeta.syncItemInfo.status,
                                syncMeta.syncItemInfo.rawStatus,
                              ).label
                            }
                          </span>
                        ) : null}
                        {syncMeta.syncItemInfo?.weakOffline ? (
                          <span className="release-status-badge is-danger">PC 弱下架</span>
                        ) : null}
                        {syncPcFlag ? (
                          <button
                            type="button"
                            className="panel-tool release-pc-jump-btn"
                            onClick={() => scrollToSection("pc_sync")}
                          >
                            编辑 PC 介绍与图片 →
                          </button>
                        ) : null}
                      </div>
                      <div className="release-pc-sync-meta">
                        {syncMeta.syncItemInfo?.itemId ? (
                          <span>
                            PC 资源 ID：<b>{syncMeta.syncItemInfo.itemId}</b>
                            <button
                              type="button"
                              className="release-copy-btn"
                              onClick={() =>
                                copyValue("pc-id", syncMeta.syncItemInfo?.itemId || "")
                              }
                            >
                              {copiedKey === "pc-id" ? <Check size={11} /> : <Copy size={11} />}
                              {copiedKey === "pc-id" ? "已复制" : "复制"}
                            </button>
                          </span>
                        ) : (
                          <span>已在左侧新增「PC 同步配置」分区，可完整编辑 PC 端分类、简介、详情、标签与展示图。</span>
                        )}
                      </div>
                    </div>
                  ) : null}

                  {!isOriginal ? (
                    <div className="release-subcard">
                      <div className="release-subcard-head">
                        <strong>
                          <ShieldAlert size={15} aria-hidden="true" />
                          授权信息图片
                        </strong>
                        <button
                          type="button"
                          className="panel-tool"
                          disabled={uploadingProof}
                          onClick={() => proofInputRef.current?.click()}
                        >
                          {uploadingProof ? <Loader2 size={13} className="is-spinning" /> : <Plus size={13} />}
                          添加授权图片
                        </button>
                        <input
                          ref={proofInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          hidden
                          onChange={(e) => {
                            void handleCorpProofSelect(e.target.files?.[0]);
                            e.target.value = "";
                          }}
                        />
                      </div>
                      <p className="release-hint-note">
                        请如实上传搬运/合作证明截图，发生版权纠纷时网易将以此为判断依据（不会在客户端展示）。中国版售卖模组均视为商业用途，转载需准备公开商业授权许可。
                      </p>
                      {corpProofs.length ? (
                        <div className="release-proof-grid">
                          {corpProofs.map((img, idx) => (
                            <div className="release-proof-item" key={idx}>
                              <img src={img.url} alt={`授权图片 ${idx + 1}`} />
                              <button
                                type="button"
                                aria-label="删除授权图片"
                                onClick={() =>
                                  setCorpProofs((prev) => prev.filter((_, i) => i !== idx))
                                }
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {isRelatedMod ? (
                    <div className="release-subcard">
                      <div className="release-subcard-head">
                        <strong>关联模组设置</strong>
                        <div className="release-seg-inline">
                          <button
                            type="button"
                            className={relatedIsMaster ? "is-active" : ""}
                            onClick={() => setRelatedIsMaster(true)}
                          >
                            主包
                          </button>
                          <button
                            type="button"
                            className={!relatedIsMaster ? "is-active" : ""}
                            onClick={() => setRelatedIsMaster(false)}
                          >
                            副包
                          </button>
                        </div>
                      </div>
                      {relatedItemId ? (
                        <div className="release-selected-chip">
                          <span>
                            当前关联：{relatedItemName || relatedItemId} ({relatedItemId})
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setRelatedItemId("");
                              setRelatedItemName("");
                            }}
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ) : null}
                      <div className="release-search-row">
                        <input
                          type="text"
                          value={relatedQuery}
                          onChange={(e) => setRelatedQuery(e.target.value)}
                          placeholder="输入名称或 ID 搜索我的 PE 模组…"
                        />
                        <button
                          type="button"
                          className="panel-tool"
                          disabled={searchingRelated}
                          onClick={() => void searchMods("related", relatedQuery)}
                        >
                          {searchingRelated ? <Loader2 size={13} className="is-spinning" /> : <Search size={13} />}
                          搜索模组
                        </button>
                      </div>
                      {relatedOptions.length ? (
                        <div className="release-mod-results">
                          {relatedOptions.map((m) => (
                            <button
                              key={m.itemId}
                              type="button"
                              className="release-mod-pick"
                              onClick={() => {
                                setRelatedItemId(m.itemId);
                                setRelatedItemName(m.itemName);
                                setRelatedOptions([]);
                              }}
                            >
                              <strong>{m.itemName}</strong>
                              <small>ID {m.itemId}</small>
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {!isPrerequisite ? (
                    <div className="release-subcard">
                      <div className="release-subcard-head">
                        <strong>
                          <Tag size={14} aria-hidden="true" />
                          模组标签 *
                        </strong>
                        <small>
                          已选 {tags.length} / {itemTagLimit}（从官方标签库点选，或输入自定义标签回车添加）
                        </small>
                      </div>
                      {tags.length ? (
                        <div className="release-chip-list">
                          {tags.map((t) => (
                            <span className="release-selected-chip" key={t}>
                              {t}
                              <button
                                type="button"
                                aria-label={`移除标签 ${t}`}
                                onClick={() => setTags((prev) => prev.filter((x) => x !== t))}
                              >
                                <X size={12} />
                              </button>
                            </span>
                          ))}
                        </div>
                      ) : null}
                      <div className="release-search-row">
                        <input
                          type="text"
                          value={tagInput}
                          onChange={(e) => setTagInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              addTagValue(tagInput);
                            }
                          }}
                          placeholder="搜索官方标签库 / 输入自定义标签后按回车添加"
                        />
                        <button
                          type="button"
                          className="panel-tool"
                          disabled={!tagInput.trim() || tags.length >= itemTagLimit}
                          onClick={() => addTagValue(tagInput)}
                        >
                          <Plus size={13} />
                          添加标签
                        </button>
                      </div>
                      {filteredTagSuggestions.length ? (
                        <div className="release-tag-pool">
                          {filteredTagSuggestions.map((t) => (
                            <button
                              key={t.id + t.name}
                              type="button"
                              className="release-tag-option"
                              onClick={() => addTagValue(t.name)}
                            >
                              + {t.name}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {!isPrerequisite ? (
                    <div className="release-subcard">
                      <div className="release-subcard-head">
                        <strong>前置模组（选填）</strong>
                        <small>已绑定 {prerequisiteItems.length} 个</small>
                      </div>
                      {prerequisiteItems.length ? (
                        <div className="release-chip-list">
                          {prerequisiteItems.map((p) => (
                            <span className="release-selected-chip" key={p.itemId}>
                              {p.itemName} ({p.itemId})
                              <button
                                type="button"
                                onClick={() =>
                                  setPrerequisiteItems((prev) =>
                                    prev.filter((x) => x.itemId !== p.itemId),
                                  )
                                }
                              >
                                <X size={12} />
                              </button>
                            </span>
                          ))}
                        </div>
                      ) : null}
                      <div className="release-search-row">
                        <input
                          type="text"
                          value={prereqQuery}
                          onChange={(e) => setPrereqQuery(e.target.value)}
                          placeholder="搜索网易前置模组名称…"
                        />
                        <button
                          type="button"
                          className="panel-tool"
                          disabled={searchingPrereq}
                          onClick={() => void searchMods("prerequisite", prereqQuery)}
                        >
                          {searchingPrereq ? <Loader2 size={13} className="is-spinning" /> : <Search size={13} />}
                          搜索前置
                        </button>
                      </div>
                      {prereqOptions.length ? (
                        <div className="release-mod-results">
                          {prereqOptions.map((m) => (
                            <button
                              key={m.itemId}
                              type="button"
                              className="release-mod-pick"
                              onClick={() => {
                                if (!prerequisiteItems.some((x) => x.itemId === m.itemId)) {
                                  setPrerequisiteItems((prev) => [...prev, m]);
                                }
                              }}
                            >
                              <strong>{m.itemName}</strong>
                              <small>ID {m.itemId}</small>
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </section>

                {/* SECTION 2: PE RESOURCE & CATEGORIES */}
                <section
                  ref={(el) => {
                    sectionRefs.current.resource = el;
                  }}
                  className="release-section-card"
                >
                  <header className="release-section-head">
                    <h3>
                      <Package size={16} aria-hidden="true" />
                      2. PE 资源包与分类
                    </h3>
                    <small>PE 类别联动、玩法/主题推荐标签与资源 ZIP 拖放上传</small>
                  </header>

                  <div className="release-grid-2">
                    <label className="release-field">
                      <span>PE 资源类别 *</span>
                      <select
                        value={priType}
                        onChange={(e) => setPriType(Number(e.target.value))}
                      >
                        {priTypeOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.title}
                          </option>
                        ))}
                      </select>
                    </label>

                    {subTypeOptions.length > 0 ? (
                      <label className="release-field">
                        <span>具体类别 *</span>
                        <select
                          value={subType}
                          onChange={(e) => setSubType(Number(e.target.value))}
                        >
                          <option value={0}>选择具体类别</option>
                          {subTypeOptions.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.title}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}

                    {priType === PE_PRI_TYPE_ADDON && modSecondOptions.length > 0 ? (
                      <label className="release-field">
                        <span>次级分类 *</span>
                        <select
                          value={modSecondType}
                          onChange={(e) => setModSecondType(Number(e.target.value))}
                        >
                          <option value={0}>选择次级分类</option>
                          {modSecondOptions.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.title}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}

                    {requiresModVersion ? (
                      <label className="release-field">
                        <span>modAPI 版本 *</span>
                        <select
                          value={modVersion}
                          onChange={(e) => setModVersion(e.target.value)}
                        >
                          <option value="">选择 modAPI 版本</option>
                          {(consts?.modVersions || []).map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                  </div>

                  {priType === PE_PRI_TYPE_ADDON && (gameplayOptions.length > 0 || themeOptions.length > 0) ? (
                    <div className="release-subcard">
                      {gameplayOptions.length > 0 ? (
                        <div className="release-rec-group">
                          <div className="release-subcard-head">
                            <strong>推荐标签 · 玩法 *</strong>
                            <small>
                              至少选 1 个 · 已选 {recommendTags.length}/{PE_RECOMMEND_TAG_MAX}
                            </small>
                          </div>
                          <div className="release-tag-pool">
                            {gameplayOptions.map((opt) => {
                              const on = recommendTags.includes(opt.id);
                              const atLimit = !on && recommendTags.length >= PE_RECOMMEND_TAG_MAX;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  className={`release-tag-option ${on ? "is-selected" : ""}`}
                                  disabled={atLimit}
                                  onClick={() => toggleRecommendTag(opt.id)}
                                >
                                  {opt.title}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}

                      {themeOptions.length > 0 ? (
                        <div className="release-rec-group">
                          <div className="release-subcard-head">
                            <strong>推荐标签 · 主题 *</strong>
                            <small>至少选 1 个（与玩法合计最多 {PE_RECOMMEND_TAG_MAX} 个）</small>
                          </div>
                          <div className="release-tag-pool">
                            {themeOptions.map((opt) => {
                              const on = recommendTags.includes(opt.id);
                              const atLimit = !on && recommendTags.length >= PE_RECOMMEND_TAG_MAX;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  className={`release-tag-option ${on ? "is-selected" : ""}`}
                                  disabled={atLimit}
                                  onClick={() => toggleRecommendTag(opt.id)}
                                >
                                  {opt.title}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="release-switch-grid">
                    <label className="release-switch-card">
                      <div>
                        <strong>加入模组畅玩计划</strong>
                        <small>`pe_is_add_play_plan`</small>
                      </div>
                      <input
                        type="checkbox"
                        checked={peIsAddPlayPlan}
                        onChange={(e) => setPeIsAddPlayPlan(e.target.checked)}
                      />
                    </label>
                    <label className="release-switch-card">
                      <div>
                        <strong>启用坐骑召唤功能</strong>
                        <small>`mount_call_enabled`</small>
                      </div>
                      <input
                        type="checkbox"
                        checked={mountCallEnabled}
                        onChange={(e) => setMountCallEnabled(e.target.checked)}
                      />
                    </label>
                    <label className="release-switch-card">
                      <div>
                        <strong>换包时提升版本号</strong>
                        <small>`add_version`</small>
                      </div>
                      <input
                        type="checkbox"
                        checked={addVersion}
                        onChange={(e) => setAddVersion(e.target.checked)}
                      />
                    </label>
                  </div>

                  {/* Drag-and-Drop PE Resource ZIP */}
                  <div
                    className={`release-subcard ${dragTarget === "zip" ? "is-dragover" : ""}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragTarget("zip");
                    }}
                    onDragLeave={() => setDragTarget("")}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragTarget("");
                      const f = e.dataTransfer.files?.[0];
                      if (f) void handleZipSelect(f);
                    }}
                  >
                    <div className="release-subcard-head">
                      <strong>
                        <Package size={15} aria-hidden="true" />
                        PE 资源文件（.zip） *
                      </strong>
                      <div className="release-inline-btns">
                        <button
                          type="button"
                          className="panel-tool"
                          disabled={uploadingZip}
                          onClick={() => zipInputRef.current?.click()}
                        >
                          {uploadingZip ? <Loader2 size={13} className="is-spinning" /> : <Upload size={13} />}
                          {uploadingZip ? "上传中…" : "选择 / 替换 .zip"}
                        </button>
                        {uploadedZip || activeBoundBuild ? (
                          <button
                            type="button"
                            className="panel-tool"
                            onClick={() => {
                              setUploadedZip(null);
                              setActiveBoundBuild(null);
                            }}
                          >
                            移除待上传包
                          </button>
                        ) : null}
                      </div>
                      <input
                        ref={zipInputRef}
                        type="file"
                        accept=".zip"
                        hidden
                        onChange={(e) => {
                          void handleZipSelect(e.target.files?.[0]);
                          e.target.value = "";
                        }}
                      />
                    </div>

                    {uploadedZip ? (
                      <div className="release-file-pill is-ready">
                        <Check size={15} />
                        <div>
                          <strong>已上传至网易服务器：{uploadedZip.fileName}</strong>
                          <small>{formatByteSize(uploadedZip.size)}</small>
                        </div>
                      </div>
                    ) : activeBoundBuild ? (
                      <div className="release-file-pill is-bound">
                        <Sparkles size={15} />
                        <div>
                          <strong>已绑定「自测打包」产物：{activeBoundBuild.outputName}</strong>
                          <small>
                            {formatByteSize(activeBoundBuild.size)} · 点击保存时由服务端自动直传网易，免二次上传
                          </small>
                        </div>
                      </div>
                    ) : existingResInfo ? (
                      <div className="release-file-pill">
                        <Layers size={15} />
                        <div>
                          <strong>当前已上传包：{existingResInfo.resName}</strong>
                          <small>
                            {existingResInfo.resSize ? formatByteSize(existingResInfo.resSize) : ""}
                            {existingResInfo.resTime ? ` · ${existingResInfo.resTime}` : ""}
                            {existingResInfo.resMd5 ? ` · MD5 ${existingResInfo.resMd5.slice(0, 10)}…` : ""}
                          </small>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="release-drop-zone"
                        onClick={() => zipInputRef.current?.click()}
                      >
                        <Upload size={20} aria-hidden="true" />
                        <span>拖拽 .zip 到此处或点击选择（也支持从「自测打包」一键导入）</span>
                      </button>
                    )}
                  </div>
                </section>

                {/* SECTION 3: LOBBY SETTINGS (when priType === 6) */}
                {isLobby ? (
                  <section
                    ref={(el) => {
                      sectionRefs.current.lobby = el;
                    }}
                    className="release-section-card"
                  >
                    <header className="release-section-head">
                      <h3>
                        <Gamepad2 size={16} aria-hidden="true" />
                        3. 联机大厅设置
                      </h3>
                      <small>联机大厅房间人数、专区分类与竞技对抗规则</small>
                    </header>

                    <div className="release-grid-3">
                      <label className="release-field">
                        <span>建议最少人数（0 或 2–{lobby.lobbyForceMaxNum}）</span>
                        <input
                          type="number"
                          min={0}
                          max={lobby.lobbyForceMaxNum}
                          value={lobby.lobbyMinNum}
                          onChange={(e) =>
                            setLobby((p) => ({ ...p, lobbyMinNum: Number(e.target.value) || 0 }))
                          }
                        />
                      </label>
                      <label className="release-field">
                        <span>建议最多人数</span>
                        <input
                          type="number"
                          min={0}
                          max={lobby.lobbyForceMaxNum}
                          value={lobby.lobbyMaxNum}
                          onChange={(e) =>
                            setLobby((p) => ({ ...p, lobbyMaxNum: Number(e.target.value) || 0 }))
                          }
                        />
                      </label>
                      <label className="release-field">
                        <span>房间限制人数（2–10） *</span>
                        <input
                          type="number"
                          min={2}
                          max={10}
                          value={lobby.lobbyForceMaxNum}
                          onChange={(e) =>
                            setLobby((p) => ({
                              ...p,
                              lobbyForceMaxNum: Number(e.target.value) || 10,
                            }))
                          }
                        />
                      </label>
                    </div>

                    <div className="release-subcard">
                      <div className="release-subcard-head">
                        <strong>联机大厅专区分类 *</strong>
                        <small>至少选择 1 个</small>
                      </div>
                      <div className="release-tag-pool">
                        {lobbyTagOptions.map((opt) => {
                          const on = lobby.lobbyTags.includes(opt.id);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              className={`release-tag-option ${on ? "is-selected" : ""}`}
                              onClick={() => toggleLobbyTag(opt.id)}
                            >
                              {opt.title}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="release-switch-grid">
                      <label className="release-switch-card">
                        <div>
                          <strong>开启竞技对抗配置</strong>
                          <small>配置开局人数、普通模式与逃跑时间</small>
                        </div>
                        <input
                          type="checkbox"
                          checked={lobby.isLobbyCompetitive}
                          onChange={(e) =>
                            setLobby((p) => ({ ...p, isLobbyCompetitive: e.target.checked }))
                          }
                        />
                      </label>
                      {lobby.isLobbyCompetitive ? (
                        <>
                          <label className="release-switch-card">
                            <div>
                              <strong>非对称对抗</strong>
                              <small>开启后配置多个阵营名称</small>
                            </div>
                            <input
                              type="checkbox"
                              checked={lobby.isAsymmetric}
                              onChange={(e) =>
                                setLobby((p) => ({ ...p, isAsymmetric: e.target.checked }))
                              }
                            />
                          </label>
                          <label className="release-switch-card">
                            <div>
                              <strong>在普通模式中显示</strong>
                              <small>`lobby_normal_mode`</small>
                            </div>
                            <input
                              type="checkbox"
                              checked={lobby.lobbyNormalMode}
                              onChange={(e) =>
                                setLobby((p) => ({ ...p, lobbyNormalMode: e.target.checked }))
                              }
                            />
                          </label>
                        </>
                      ) : null}
                    </div>

                    {lobby.isLobbyCompetitive ? (
                      <div className="release-grid-2">
                        <label className="release-field">
                          <span>游戏开始人数（1–15）</span>
                          <input
                            type="number"
                            min={1}
                            max={15}
                            value={lobby.lobbyPlayerNum}
                            onChange={(e) =>
                              setLobby((p) => ({
                                ...p,
                                lobbyPlayerNum: Number(e.target.value) || 2,
                              }))
                            }
                          />
                        </label>
                        <label className="release-field">
                          <span>逃跑时间（1–99 分钟）</span>
                          <input
                            type="number"
                            min={1}
                            max={99}
                            value={lobby.lobbyReconnectTime}
                            onChange={(e) =>
                              setLobby((p) => ({
                                ...p,
                                lobbyReconnectTime: Number(e.target.value) || 5,
                              }))
                            }
                          />
                        </label>
                      </div>
                    ) : null}

                    {lobby.isLobbyCompetitive && lobby.isAsymmetric ? (
                      <div className="release-subcard">
                        <div className="release-subcard-head">
                          <strong>阵营分类</strong>
                        </div>
                        <div className="release-chip-list">
                          {lobby.lobbyCamps.map((c, idx) => (
                            <span className="release-selected-chip" key={idx}>
                              阵营 {idx + 1}：{c}
                              <button
                                type="button"
                                onClick={() =>
                                  setLobby((p) => ({
                                    ...p,
                                    lobbyCamps: p.lobbyCamps.filter((_, i) => i !== idx),
                                  }))
                                }
                              >
                                <X size={12} />
                              </button>
                            </span>
                          ))}
                        </div>
                        <div className="release-search-row">
                          <input
                            type="text"
                            value={campInput}
                            onChange={(e) => setCampInput(e.target.value)}
                            placeholder="输入阵营名称后点击添加"
                          />
                          <button
                            type="button"
                            className="panel-tool"
                            disabled={!campInput.trim()}
                            onClick={() => {
                              const val = campInput.trim();
                              if (!val) return;
                              setLobby((p) => ({ ...p, lobbyCamps: [...p.lobbyCamps, val] }));
                              setCampInput("");
                            }}
                          >
                            <Plus size={13} />
                            添加阵营
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </section>
                ) : null}

                {/* SECTION 4: DETAIL & UPDATE SUMMARY (REAL WYSIWYG EDITOR!) */}
                <section
                  ref={(el) => {
                    sectionRefs.current.detail = el;
                  }}
                  className="release-section-card"
                >
                  <header className="release-section-head">
                    <h3>
                      <FileText size={16} aria-hidden="true" />
                      {isLobby ? "4" : "3"}. PE 详情介绍与更新纪要
                    </h3>
                    <small>可视化富文本编辑，支持加粗、配色、列表与直传网易配图</small>
                  </header>

                  <label className="release-field">
                    <span>一句话简介（Brief）</span>
                    <input
                      type="text"
                      value={brief}
                      onChange={(e) => setBrief(e.target.value)}
                      placeholder="简短概括玩法特色与亮点"
                    />
                  </label>

                  <div className="release-field">
                    <span>PE 详情介绍 *</span>
                    <PeRichTextEditor
                      value={peGameIntroduction}
                      onChange={setPeGameIntroduction}
                      onUploadImage={async (file) => {
                        const uploaded = await uploadMediaFile(file, "image");
                        return uploaded.url;
                      }}
                    />
                  </div>

                  <div className="release-grid-2">
                    <label className="release-field">
                      <span>PE 更新纪要（Update Summary）</span>
                      <textarea
                        rows={3}
                        value={updateSummary}
                        onChange={(e) => setUpdateSummary(e.target.value)}
                        placeholder="展示在客户端更新弹窗中的更新要点"
                      />
                    </label>
                    <label className="release-field">
                      <span>本次更新日志（Change Log）</span>
                      <textarea
                        rows={3}
                        value={currentChangeLog}
                        onChange={(e) => setCurrentChangeLog(e.target.value)}
                        placeholder="记录本次版本的新增内容或修复点"
                      />
                    </label>
                  </div>
                </section>

                {/* SECTION 5: PRICE & DISCOUNTS */}
                <section
                  ref={(el) => {
                    sectionRefs.current.price = el;
                  }}
                  className="release-section-card"
                >
                  <header className="release-section-head">
                    <h3>
                      <Coins size={16} aria-hidden="true" />
                      {isLobby ? "5" : "4"}. 定价与限时折扣
                    </h3>
                    <small>支持 7 档钻石定价及多段限时折扣配置（自动识别现有折扣与官方活动折扣）</small>
                  </header>

                  {isPrerequisite ? (
                    <div className="release-info-banner">
                      <AlertTriangle size={15} />
                      <span>前置模组强制免费，无需设置定价与折扣。</span>
                    </div>
                  ) : (
                    <>
                      {priceType === "point" ? (
                        <div className="release-warn-banner">
                          <AlertTriangle size={15} />
                          <span>
                            {EMERALD_PRICE_REJECTED_MESSAGE}（当前为 {emeraldPrice} 绿宝石）
                          </span>
                        </div>
                      ) : null}

                      <div className="release-field">
                        <span>
                          定价类型 *{" "}
                          {detailMeta.isOnline ? "（已上架作品不可修改定价类型）" : ""}
                        </span>
                        <div className="release-seg-inline">
                          <button
                            type="button"
                            disabled={detailMeta.isOnline}
                            className={priceType === "free" ? "is-active" : ""}
                            onClick={() => {
                              setPriceType("free");
                              setPriceRank(-4);
                            }}
                          >
                            免费
                          </button>
                          <button
                            type="button"
                            disabled={detailMeta.isOnline}
                            className={priceType === "diamond" ? "is-active" : ""}
                            onClick={() => {
                              setPriceType("diamond");
                              if (priceRank < 0) setPriceRank(0);
                            }}
                          >
                            钻石
                          </button>
                        </div>
                      </div>

                      {priceType === "diamond" ? (
                        <>
                          <div className="release-field">
                            <span>钻石定价档位 *</span>
                            <div className="release-tier-grid">
                              {DIAMOND_PRICE_TIERS.map((tier) => (
                                <button
                                  key={tier.rank}
                                  type="button"
                                  className={`release-tier-btn ${
                                    priceRank === tier.rank ? "is-active" : ""
                                  }`}
                                  onClick={() => setPriceRank(tier.rank)}
                                >
                                  {tier.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="release-subcard">
                            <div className="release-subcard-head">
                              <strong>限时折扣配置（共 {discounts.length} 条）</strong>
                              <button
                                type="button"
                                className="panel-tool"
                                onClick={() =>
                                  setDiscounts((prev) => [
                                    ...prev,
                                    {
                                      percent: 80,
                                      beginDate: todayYmd,
                                      endDate: todayYmd,
                                      isActivityDiscount: false,
                                    },
                                  ])
                                }
                              >
                                <Plus size={13} />
                                添加折扣
                              </button>
                            </div>
                            {discounts.length ? (
                              <div className="release-discount-list">
                                {discounts.map((disc, idx) => {
                                  const discountedDiamonds = Math.round(
                                    (selectedDiamondPrice * disc.percent) / 100,
                                  );
                                  return (
                                    <div className="release-discount-card" key={idx}>
                                      <div className="release-discount-top">
                                        <div className="release-discount-title">
                                          <strong>折扣 #{idx + 1}</strong>
                                          {disc.isActivityDiscount ? (
                                            <span className="release-status-badge is-info">
                                              官方活动折扣
                                            </span>
                                          ) : null}
                                          <span className="release-discount-preview">
                                            {(disc.percent / 10).toFixed(1).replace(/\.0$/, "")} 折 ·
                                            折后约 {discountedDiamonds} 钻石
                                          </span>
                                        </div>
                                        <div className="release-discount-presets">
                                          {[90, 80, 70, 60].map((pct) => (
                                            <button
                                              key={pct}
                                              type="button"
                                              className={disc.percent === pct ? "is-active" : ""}
                                              onClick={() =>
                                                setDiscounts((prev) =>
                                                  prev.map((d, i) =>
                                                    i === idx ? { ...d, percent: pct } : d,
                                                  ),
                                                )
                                              }
                                            >
                                              {pct / 10}折
                                            </button>
                                          ))}
                                          <button
                                            type="button"
                                            className="panel-tool"
                                            aria-label="删除折扣"
                                            onClick={() =>
                                              setDiscounts((prev) =>
                                                prev.filter((_, i) => i !== idx),
                                              )
                                            }
                                          >
                                            <Trash2 size={13} />
                                          </button>
                                        </div>
                                      </div>

                                      <div className="release-discount-row">
                                        <label>
                                          <span>折扣比例（60–99%）</span>
                                          <input
                                            type="number"
                                            min={60}
                                            max={99}
                                            value={disc.percent}
                                            onChange={(e) =>
                                              setDiscounts((prev) =>
                                                prev.map((d, i) =>
                                                  i === idx
                                                    ? {
                                                        ...d,
                                                        percent: Math.min(
                                                          99,
                                                          Math.max(10, Number(e.target.value) || 80),
                                                        ),
                                                      }
                                                    : d,
                                                ),
                                              )
                                            }
                                          />
                                        </label>
                                        <label>
                                          <span>起始日期（北京时间）</span>
                                          <input
                                            type="date"
                                            value={disc.beginDate}
                                            onChange={(e) =>
                                              setDiscounts((prev) =>
                                                prev.map((d, i) =>
                                                  i === idx
                                                    ? { ...d, beginDate: e.target.value }
                                                    : d,
                                                ),
                                              )
                                            }
                                          />
                                        </label>
                                        <label>
                                          <span>结束日期（含当日）</span>
                                          <input
                                            type="date"
                                            value={disc.endDate}
                                            onChange={(e) =>
                                              setDiscounts((prev) =>
                                                prev.map((d, i) =>
                                                  i === idx ? { ...d, endDate: e.target.value } : d,
                                                ),
                                              )
                                            }
                                          />
                                        </label>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="release-hint-note">
                                暂未配置限时折扣，点击右上角「添加折扣」即可配置。
                              </p>
                            )}
                          </div>
                        </>
                      ) : null}
                    </>
                  )}
                </section>

                {/* SECTION 6: PE IMAGE CHANNELS */}
                <section
                  ref={(el) => {
                    sectionRefs.current.images = el;
                  }}
                  className="release-section-card"
                >
                  <header className="release-section-head">
                    <h3>
                      <ImageIcon size={16} aria-hidden="true" />
                      {isLobby ? "6" : "5"}. PE 展示图片位（已传 {filledChannelIds.length} /{" "}
                      {channelSlots.length}）
                    </h3>
                    <small>支持拖拽图片直接上传到对应坑位 · 仅 PNG / JPG，单张 ≤ 10MB</small>
                  </header>

                  {channelSlots.length === 0 ? (
                    <div className="mailbox-empty">
                      <span>{constsLoading ? "正在加载官方图片位规格…" : "暂无图片位配置"}</span>
                    </div>
                  ) : (
                    <div className="release-channel-grid">
                      {channelSlots.map((slot) => (
                        <div
                          className={`release-channel-card ${
                            dragTarget === `ch-${slot.channelId}` ? "is-dragover" : ""
                          }`}
                          key={slot.channelId}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragTarget(`ch-${slot.channelId}`);
                          }}
                          onDragLeave={() => setDragTarget("")}
                          onDrop={(e) => {
                            e.preventDefault();
                            setDragTarget("");
                            const f = e.dataTransfer.files?.[0];
                            if (f) void handleChannelImageSelect(slot.channelId, f);
                          }}
                        >
                          <div
                            className="release-channel-preview"
                            onClick={() => channelInputsRef.current[slot.channelId]?.click()}
                          >
                            {slot.channelUrl ? (
                              <img src={slot.channelUrl} alt={slot.title} />
                            ) : (
                              <div className="release-channel-empty">
                                <ImageIcon size={22} aria-hidden="true" />
                                <span>点击或拖入图片</span>
                              </div>
                            )}
                            {slot.uploading ? (
                              <div className="release-channel-loading">
                                <Loader2 size={20} className="is-spinning" />
                              </div>
                            ) : null}
                          </div>
                          <div className="release-channel-meta">
                            <strong>{slot.title}</strong>
                            <small>
                              {slot.width && slot.height
                                ? `${slot.width}×${slot.height} · PNG/JPG`
                                : `坑位 #${slot.channelId}`}
                            </small>
                          </div>
                          <div className="release-channel-actions">
                            <button
                              type="button"
                              className="panel-tool"
                              disabled={slot.uploading}
                              onClick={() => channelInputsRef.current[slot.channelId]?.click()}
                            >
                              <Upload size={12} />
                              {slot.channelUrl ? "替换" : "上传"}
                            </button>
                            {slot.channelUrl ? (
                              <button
                                type="button"
                                className="panel-tool"
                                onClick={() => {
                                  setChannelsTouched(true);
                                  setChannelSlots((prev) =>
                                    prev.map((s) =>
                                      s.channelId === slot.channelId
                                        ? { ...s, channelUrl: "", fileInfo: undefined }
                                        : s,
                                    ),
                                  );
                                }}
                              >
                                <Trash2 size={12} />
                                删除
                              </button>
                            ) : null}
                            <input
                              ref={(el) => {
                                channelInputsRef.current[slot.channelId] = el;
                              }}
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              hidden
                              onChange={(e) => {
                                void handleChannelImageSelect(slot.channelId, e.target.files?.[0]);
                                e.target.value = "";
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* SECTION 7: PROMO VIDEO */}
                <section
                  ref={(el) => {
                    sectionRefs.current.video = el;
                  }}
                  className={`release-section-card ${dragTarget === "video" ? "is-dragover" : ""}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragTarget("video");
                  }}
                  onDragLeave={() => setDragTarget("")}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragTarget("");
                    const f = e.dataTransfer.files?.[0];
                    if (f) void handleVideoSelect(f);
                  }}
                >
                  <header className="release-section-head">
                    <h3>
                      <Film size={16} aria-hidden="true" />
                      {isLobby ? "7" : "6"}. 宣传视频{videoRequired ? " *（付费资源必填）" : "（选填）"}
                    </h3>
                    <button
                      type="button"
                      className="panel-tool"
                      disabled={uploadingVideo}
                      onClick={() => videoInputRef.current?.click()}
                    >
                      {uploadingVideo ? <Loader2 size={13} className="is-spinning" /> : <Upload size={13} />}
                      {uploadingVideo ? "视频上传中…" : "选择 MP4 视频"}
                    </button>
                    <input
                      ref={videoInputRef}
                      type="file"
                      accept="video/mp4,.mp4"
                      hidden
                      onChange={(e) => {
                        void handleVideoSelect(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </header>

                  <p className="release-hint-note">
                    要求：16:9 比例，时长 1:30 以内，50MB 以内，H264 编码 MP4。钻石付费作品必须上传宣传视频。
                  </p>

                  {videos.length ? (
                    <div className="release-video-list">
                      {videos.map((v, idx) => (
                        <div className="release-video-card" key={idx}>
                          <div
                            className="release-video-cover"
                            onClick={() => videoCoverInputsRef.current[idx]?.click()}
                          >
                            {v.cover ? (
                              <img src={v.cover} alt={`视频封面 ${idx + 1}`} />
                            ) : (
                              <div className="release-channel-empty">
                                <ImageIcon size={20} />
                                <span>点击上传封面</span>
                              </div>
                            )}
                            {uploadingVideoCoverIdx === idx ? (
                              <div className="release-channel-loading">
                                <Loader2 size={18} className="is-spinning" />
                              </div>
                            ) : null}
                          </div>
                          <div className="release-video-info">
                            <strong>宣传视频 #{idx + 1}</strong>
                            <small>
                              {v.size ? formatByteSize(v.size) : "已关联视频"} ·{" "}
                              {v.url ? v.url.slice(0, 64) : "已上传"}
                            </small>
                            <div className="release-inline-btns">
                              <button
                                type="button"
                                className="panel-tool"
                                onClick={() => videoCoverInputsRef.current[idx]?.click()}
                              >
                                <ImageIcon size={12} />
                                {v.cover ? "替换封面" : "上传封面"}
                              </button>
                              <button
                                type="button"
                                className="panel-tool"
                                onClick={() =>
                                  setVideos((prev) => prev.filter((_, i) => i !== idx))
                                }
                              >
                                <Trash2 size={12} />
                                删除视频
                              </button>
                            </div>
                            <input
                              ref={(el) => {
                                videoCoverInputsRef.current[idx] = el;
                              }}
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              hidden
                              onChange={(e) => {
                                void handleVideoCoverSelect(idx, e.target.files?.[0]);
                                e.target.value = "";
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="release-drop-zone"
                      disabled={uploadingVideo}
                      onClick={() => videoInputRef.current?.click()}
                    >
                      <Film size={20} aria-hidden="true" />
                      <span>拖拽 MP4 到此处或点击选择宣传视频（16:9 · ≤1:30 · ≤50MB）</span>
                    </button>
                  )}
                </section>

                {/* SECTION PC_SYNC: PC SYNC CONTENT EDITOR */}
                {!isPrerequisite && syncPcFlag ? (
                  <section
                    ref={(el) => {
                      sectionRefs.current.pc_sync = el;
                    }}
                    className="release-section-card"
                  >
                    <header className="release-section-head">
                      <h3>
                        <Monitor size={16} aria-hidden="true" />
                        PC 同步配置
                      </h3>
                      <button
                        type="button"
                        className="panel-tool"
                        onClick={() => {
                          if (brief) setPcBrief(brief);
                          if (peGameIntroduction) setPcInfo(peGameIntroduction);
                        }}
                      >
                        <Sparkles size={13} aria-hidden="true" />
                        一键同步 PE 简介与详情
                      </button>
                    </header>

                    <div className="release-grid-2">
                      {pcPriTypeOptions.length > 0 ? (
                        <label className="release-field">
                          <span>PC 模组类别</span>
                          <select
                            value={pcPriType}
                            onChange={(e) => setPcPriType(Number(e.target.value))}
                          >
                            <option value={0}>选择 PC 模组类别</option>
                            {pcPriTypeOptions.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.title}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}

                      {pcSubTypeOptions.length > 0 ? (
                        <label className="release-field">
                          <span>PC 具体类别</span>
                          <select
                            value={pcSubType}
                            onChange={(e) => setPcSubType(Number(e.target.value))}
                          >
                            <option value={0}>选择 PC 具体类别</option>
                            {pcSubTypeOptions.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.title}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}

                      {pcAvailableScopes.length > 0 ? (
                        <label className="release-field">
                          <span>PC 适用范围</span>
                          <select
                            value={pcAvailableScope}
                            onChange={(e) => setPcAvailableScope(e.target.value)}
                          >
                            {pcAvailableScopes.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.title}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}

                      <label className="release-switch-card">
                        <div>
                          <strong>PC 包内含地图</strong>
                          <small>官方 `include_map` 标识</small>
                        </div>
                        <input
                          type="checkbox"
                          checked={pcIncludeMap}
                          onChange={(e) => setPcIncludeMap(e.target.checked)}
                        />
                      </label>
                    </div>

                    {pcTagOptions.length > 0 ? (
                      <div className="release-subcard">
                        <div className="release-subcard-head">
                          <strong>PC 模组标签</strong>
                          <small>已选 {pcTags.length} 个</small>
                        </div>
                        <div className="release-tag-pool">
                          {pcTagOptions.map((opt) => {
                            const on = pcTags.includes(opt.id);
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                className={`release-tag-option ${on ? "is-selected" : ""}`}
                                onClick={() => togglePcTag(opt.id)}
                              >
                                {opt.title}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    <label className="release-field">
                      <span>PC 一句话简介（Brief）</span>
                      <input
                        type="text"
                        value={pcBrief}
                        onChange={(e) => setPcBrief(e.target.value)}
                        placeholder="PC 端商店展示简短介绍"
                        maxLength={120}
                      />
                    </label>

                    <div className="release-field">
                      <span>PC 详细介绍（可视化富文本）</span>
                      <PeRichTextEditor
                        value={pcInfo}
                        onChange={setPcInfo}
                        placeholder="输入 PC 端作品玩法介绍与图文说明…"
                        onUploadImage={async (file) => {
                          const uploaded = await uploadMediaFile(file, "image");
                          return uploaded.url;
                        }}
                      />
                    </div>

                    <div className="release-subcard">
                      <div className="release-subcard-head">
                        <strong>PC 展示图片</strong>
                        <small>
                          已上传 {filledPcChannelCount}/{pcChannelSlots.length} 张 · 支持点击或拖拽上传
                        </small>
                      </div>
                      {!pcChannelSlots.length ? (
                        <p className="release-hint-note">
                          正在同步官方 PC 图片尺寸槽位…
                        </p>
                      ) : (
                        <div className="release-channel-grid">
                          {pcChannelSlots.map((slot) => (
                            <div
                              key={slot.channelId}
                              className={`release-channel-card ${dragTarget === `pc-ch-${slot.channelId}` ? "is-dragover" : ""}`}
                              onDragOver={(e) => {
                                e.preventDefault();
                                setDragTarget(`pc-ch-${slot.channelId}`);
                              }}
                              onDragLeave={() => setDragTarget("")}
                              onDrop={(e) => {
                                e.preventDefault();
                                setDragTarget("");
                                const f = e.dataTransfer.files?.[0];
                                if (f) void handlePcChannelImageSelect(slot.channelId, f);
                              }}
                            >
                              <div
                                className="release-channel-preview"
                                onClick={() => pcChannelInputsRef.current[slot.channelId]?.click()}
                              >
                                {slot.channelUrl ? (
                                  <img src={slot.channelUrl} alt={slot.title} />
                                ) : (
                                  <div className="release-channel-empty">
                                    <ImageIcon size={22} aria-hidden="true" />
                                    <span>点击或拖入 PC 图</span>
                                  </div>
                                )}
                                {slot.uploading ? (
                                  <div className="release-channel-loading">
                                    <Loader2 size={20} className="is-spinning" />
                                  </div>
                                ) : null}
                              </div>
                              <div className="release-channel-meta">
                                <strong>{slot.title}</strong>
                                <small>
                                  {slot.width && slot.height
                                    ? `${slot.width}×${slot.height} · PNG/JPG`
                                    : `PC 坑位 #${slot.channelId}`}
                                </small>
                              </div>
                              <div className="release-channel-actions">
                                <button
                                  type="button"
                                  className="panel-tool"
                                  disabled={slot.uploading}
                                  onClick={() => pcChannelInputsRef.current[slot.channelId]?.click()}
                                >
                                  <Upload size={12} />
                                  {slot.channelUrl ? "替换" : "上传"}
                                </button>
                                {slot.channelUrl ? (
                                  <button
                                    type="button"
                                    className="panel-tool"
                                    onClick={() =>
                                      setPcChannelSlots((prev) =>
                                        prev.map((s) =>
                                          s.channelId === slot.channelId
                                            ? { ...s, channelUrl: "", fileInfo: undefined }
                                            : s,
                                        ),
                                      )
                                    }
                                  >
                                    <Trash2 size={12} />
                                    删除
                                  </button>
                                ) : null}
                                <input
                                  ref={(el) => {
                                    pcChannelInputsRef.current[slot.channelId] = el;
                                  }}
                                  type="file"
                                  accept="image/png,image/jpeg,image/webp"
                                  hidden
                                  onChange={(e) => {
                                    void handlePcChannelImageSelect(slot.channelId, e.target.files?.[0]);
                                    e.target.value = "";
                                  }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {mode === "edit" ? (
                      <div className="release-subcard">
                        <div className="release-subcard-head">
                          <strong>PC 端上下架状态</strong>
                          <div className="release-seg-inline">
                            <button
                              type="button"
                              className={!pcWeakOffline ? "is-active" : ""}
                              onClick={() => setPcWeakOffline(false)}
                            >
                              正常上架
                            </button>
                            <button
                              type="button"
                              className={pcWeakOffline ? "is-active" : ""}
                              onClick={() => setPcWeakOffline(true)}
                            >
                              PC 弱下架
                            </button>
                          </div>
                        </div>
                        {pcWeakOffline ? (
                          <label className="release-field">
                            <span>PC 弱下架理由</span>
                            <input
                              type="text"
                              value={pcWeakOfflineReason}
                              onChange={(e) => setPcWeakOfflineReason(e.target.value)}
                              placeholder="填写 PC 端弱下架原因"
                            />
                          </label>
                        ) : null}
                      </div>
                    ) : null}
                  </section>
                ) : null}

                {/* SECTION 8: SHELF SETTINGS (Edit mode only) */}
                {mode === "edit" ? (
                  <section
                    ref={(el) => {
                      sectionRefs.current.shelf = el;
                    }}
                    className="release-section-card"
                  >
                    <header className="release-section-head">
                      <h3>
                        <SlidersHorizontal size={16} aria-hidden="true" />
                        {isLobby ? "8" : "7"}. 上下架设置
                      </h3>
                      <div className="release-seg-inline">
                        <button
                          type="button"
                          className={!weakOffline ? "is-active" : ""}
                          onClick={() => setWeakOffline(false)}
                        >
                          正常上架
                        </button>
                        <button
                          type="button"
                          className={weakOffline ? "is-active" : ""}
                          onClick={() => setWeakOffline(true)}
                        >
                          弱下架
                        </button>
                      </div>
                    </header>
                    <p className="release-hint-note">
                      弱下架后资源不在商店列表展示，已获取的玩家仍可正常使用。
                    </p>
                    {weakOffline ? (
                      <label className="release-field">
                        <span>下架理由</span>
                        <textarea
                          rows={3}
                          value={weakOfflineReason}
                          onChange={(e) => setWeakOfflineReason(e.target.value)}
                          placeholder="填写弱下架说明原因"
                        />
                      </label>
                    ) : null}
                  </section>
                ) : null}
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer */}
        <footer className="release-editor-foot">
          <div className="release-editor-status">
            {submitError ? (
              <span className="is-error">
                <AlertTriangle size={14} /> {submitError}
              </span>
            ) : submitStage ? (
              <span>
                <Loader2 size={14} className="is-spinning" /> {submitStage}
              </span>
            ) : validationMessage ? (
              <button
                type="button"
                className="release-validation-jump"
                onClick={() => scrollToSection(sectionForValidationMessage(validationMessage))}
              >
                <AlertTriangle size={14} />
                提审校验提示：{validationMessage}（点击定位）
              </button>
            ) : (
              <span className="is-ok">
                <Check size={14} /> 所有 PE 必填字段已通过官方校验
              </span>
            )}
          </div>
          <div className="release-editor-actions">
            <button
              type="button"
              className="panel-tool"
              disabled={submitting || loadingDetail}
              onClick={() => void handleSubmit("")}
            >
              {mode === "create" ? "仅保存草稿" : "保存修改"}
            </button>
            <button
              type="button"
              className="panel-tool"
              disabled={submitting || loadingDetail}
              onClick={() => void handleSubmit("apply_self_test")}
            >
              保存并自测
            </button>
            <button
              type="button"
              className="panel-tool primary-tool"
              disabled={submitting || loadingDetail}
              onClick={openReviewConfirm}
            >
              {submitting ? <Loader2 size={14} className="is-spinning" /> : <Send size={14} />}
              保存并提审
            </button>
          </div>
        </footer>
      </div>
    </div>

    {reviewConfirmOpen ? (
      <div
        className="mailbox-backdrop is-nested"
        role="dialog"
        aria-modal="true"
        aria-label="确认保存并提审"
        onClick={(e) => {
          if (e.target === e.currentTarget && !submitting) setReviewConfirmOpen(false);
        }}
      >
        <div className="release-dialog">
          <header className="release-dialog-head">
            <h3>确认保存并提审 · {itemName.trim() || "当前作品"}</h3>
            <button
              type="button"
              className="icon-button"
              aria-label="关闭提审确认弹窗"
              disabled={submitting}
              onClick={() => setReviewConfirmOpen(false)}
            >
              <X size={16} />
            </button>
          </header>
          <div className="release-dialog-body">
            <p className="release-hint-note">
              将先保存本次编辑内容，再携带下方提审说明提交官方审核（仅审核员可见，不会改动更新纪要）。
            </p>
            <div className="release-field">
              <div className="release-review-note-head">
                <label htmlFor="editor-apply-review-note">提审说明（给审核员查看，选填）</label>
                <div className="release-review-note-actions">
                  {reviewNoteDraft.length > 0 ? (
                    <button
                      type="button"
                      className="release-review-note-action"
                      disabled={submitting}
                      onClick={() => {
                        reviewNoteTouchedRef.current = true;
                        setReviewNoteDraft("");
                      }}
                    >
                      清空
                    </button>
                  ) : null}
                </div>
              </div>
              <textarea
                id="editor-apply-review-note"
                rows={5}
                autoFocus
                disabled={submitting}
                value={reviewNoteDraft}
                onChange={(e) => {
                  reviewNoteTouchedRef.current = true;
                  setReviewNoteDraft(e.target.value);
                }}
                placeholder="写给审核员的说明，例如测试指令（@debug ...）、核心玩法验收路径或注意事项；留空也可直接提审…"
              />
            </div>
            {submitStage ? (
              <p className="release-dialog-stage">
                <Loader2 size={14} className="is-spinning" />
                <span>{submitStage}</span>
              </p>
            ) : null}
            {submitError ? <p className="release-form-error">{submitError}</p> : null}
            <div className="release-dialog-foot">
              <button
                type="button"
                className="panel-tool"
                disabled={submitting}
                onClick={() => setReviewConfirmOpen(false)}
              >
                返回编辑
              </button>
              <button
                type="button"
                className="panel-tool primary-tool"
                disabled={submitting}
                onClick={() => void handleSubmit("apply_review", reviewNoteDraft)}
              >
                {submitting ? <Loader2 size={14} className="is-spinning" /> : <Send size={14} />}
                确认保存并提审
              </button>
            </div>
          </div>
        </div>
      </div>
    ) : null}
    {cropTask ? (
      <ImageCropperModal
        file={cropTask.file}
        title={cropTask.title}
        targetWidth={cropTask.width}
        targetHeight={cropTask.height}
        onCancel={() => setCropTask(null)}
        onConfirm={(croppedFile) => {
          const task = cropTask;
          setCropTask(null);
          if (task.kind === "pe_channel") {
            void handleChannelImageSelect(task.id, croppedFile, true);
          } else if (task.kind === "pc_channel") {
            void handlePcChannelImageSelect(task.id, croppedFile, true);
          } else {
            void handleVideoCoverSelect(task.id, croppedFile, true);
          }
        }}
      />
    ) : null}
    </>
  );
}
