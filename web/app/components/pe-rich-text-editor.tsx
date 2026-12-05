"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bold,
  Code2,
  Heading2,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  RemoveFormatting,
  Underline,
} from "lucide-react";
import { sanitizeMailHtml } from "../../lib/mcdev-mailbox-types";

interface PeRichTextEditorProps {
  value: string;
  onChange: (html: string) => void;
  onUploadImage: (file: File) => Promise<string>;
  placeholder?: string;
}

const COLOR_SWATCHES = [
  { color: "#1d1d1f", label: "默认深色" },
  { color: "#dc2626", label: "重点红" },
  { color: "#ea580c", label: "活力橙" },
  { color: "#16a34a", label: "生态绿" },
  { color: "#2563eb", label: "主题蓝" },
  { color: "#9333ea", label: "强调紫" },
];

function toEditableHtml(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const looksLikeHtml = /<\/?(p|div|br|span|a|ul|ol|li|b|strong|i|em|u|img|h[1-6]|font|blockquote)\b/i.test(
    trimmed,
  );
  if (looksLikeHtml) {
    return sanitizeMailHtml(trimmed);
  }
  return trimmed
    .split(/\r?\n/)
    .map((line) => {
      const esc = line
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
      return `<p>${esc || "<br />"}</p>`;
    })
    .join("");
}

function normalizeOutputHtml(html: string): string {
  const cleaned = html.trim();
  if (!cleaned || cleaned === "<br>" || cleaned === "<p><br></p>" || cleaned === "<div><br></div>") {
    return "";
  }
  return cleaned;
}

export function PeRichTextEditor({
  value,
  onChange,
  onUploadImage,
  placeholder = "像写图文介绍一样直接编辑 PE 作品玩法特色、更新亮点与注意事项，支持插入图片…",
}: PeRichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastEmittedRef = useRef<string>("");
  const [sourceMode, setSourceMode] = useState(false);
  const [uploadingImg, setUploadingImg] = useState(false);
  const [uploadErr, setUploadErr] = useState("");

  // Sync external value changes (e.g. initial detail load) into contentEditable without resetting cursor on user typing
  useEffect(() => {
    if (sourceMode) return;
    const el = editorRef.current;
    if (!el) return;
    if (value === lastEmittedRef.current) return;
    const nextHtml = toEditableHtml(value);
    if (el.innerHTML !== nextHtml) {
      el.innerHTML = nextHtml;
    }
    lastEmittedRef.current = value;
  }, [value, sourceMode]);

  function emitFromDom() {
    const el = editorRef.current;
    if (!el) return;
    const html = normalizeOutputHtml(el.innerHTML);
    lastEmittedRef.current = html;
    onChange(html);
  }

  function exec(command: string, arg?: string) {
    if (sourceMode) return;
    editorRef.current?.focus();
    try {
      document.execCommand(command, false, arg);
    } catch {
      // ignore unsupported command
    }
    emitFromDom();
  }

  function insertLink() {
    if (sourceMode) return;
    const url = window.prompt("请输入链接地址（以 https:// 开头）：", "https://");
    if (!url || !/^https?:\/\//i.test(url.trim())) return;
    exec("createLink", url.trim());
  }

  async function handleImageUpload(file: File | undefined) {
    if (!file) return;
    setUploadingImg(true);
    setUploadErr("");
    try {
      const url = await onUploadImage(file);
      if (sourceMode) {
        const next = `${value}${value ? "\n" : ""}<p><img src="${url}" alt="" /></p>`;
        lastEmittedRef.current = next;
        onChange(next);
      } else {
        editorRef.current?.focus();
        document.execCommand("insertHTML", false, `<p><img src="${url}" alt="" /></p>`);
        emitFromDom();
      }
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : "上传详情配图失败");
    } finally {
      setUploadingImg(false);
    }
  }

  const plainCharCount = useMemoPlainLength(value);

  return (
    <div className="pe-rte">
      <div className="pe-rte-toolbar" role="toolbar" aria-label="富文本格式工具栏">
        <div className="pe-rte-group">
          <button
            type="button"
            className="pe-rte-btn"
            title="加粗"
            disabled={sourceMode}
            onMouseDown={(e) => {
              e.preventDefault();
              exec("bold");
            }}
          >
            <Bold size={14} />
          </button>
          <button
            type="button"
            className="pe-rte-btn"
            title="斜体"
            disabled={sourceMode}
            onMouseDown={(e) => {
              e.preventDefault();
              exec("italic");
            }}
          >
            <Italic size={14} />
          </button>
          <button
            type="button"
            className="pe-rte-btn"
            title="下划线"
            disabled={sourceMode}
            onMouseDown={(e) => {
              e.preventDefault();
              exec("underline");
            }}
          >
            <Underline size={14} />
          </button>
          <button
            type="button"
            className="pe-rte-btn"
            title="小标题"
            disabled={sourceMode}
            onMouseDown={(e) => {
              e.preventDefault();
              exec("formatBlock", "h3");
            }}
          >
            <Heading2 size={14} />
          </button>
        </div>

        <span className="pe-rte-sep" aria-hidden="true" />

        <div className="pe-rte-group">
          <button
            type="button"
            className="pe-rte-btn"
            title="无序列表"
            disabled={sourceMode}
            onMouseDown={(e) => {
              e.preventDefault();
              exec("insertUnorderedList");
            }}
          >
            <List size={14} />
          </button>
          <button
            type="button"
            className="pe-rte-btn"
            title="有序列表"
            disabled={sourceMode}
            onMouseDown={(e) => {
              e.preventDefault();
              exec("insertOrderedList");
            }}
          >
            <ListOrdered size={14} />
          </button>
          <button
            type="button"
            className="pe-rte-btn"
            title="插入链接"
            disabled={sourceMode}
            onMouseDown={(e) => {
              e.preventDefault();
              insertLink();
            }}
          >
            <Link2 size={14} />
          </button>
          <button
            type="button"
            className="pe-rte-btn"
            title="上传并插入详情配图"
            disabled={uploadingImg}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploadingImg ? <Loader2 size={14} className="is-spinning" /> : <ImagePlus size={14} />}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(e) => {
              void handleImageUpload(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>

        <span className="pe-rte-sep" aria-hidden="true" />

        <div className="pe-rte-group pe-rte-colors" aria-label="文字颜色">
          {COLOR_SWATCHES.map((s) => (
            <button
              key={s.color}
              type="button"
              className="pe-rte-swatch"
              title={`文字颜色：${s.label}`}
              disabled={sourceMode}
              style={{ background: s.color }}
              onMouseDown={(e) => {
                e.preventDefault();
                exec("foreColor", s.color);
              }}
            />
          ))}
          <button
            type="button"
            className="pe-rte-btn"
            title="清除格式"
            disabled={sourceMode}
            onMouseDown={(e) => {
              e.preventDefault();
              exec("removeFormat");
            }}
          >
            <RemoveFormatting size={14} />
          </button>
        </div>

        <div className="pe-rte-right">
          <small className="pe-rte-count">{plainCharCount} 字</small>
          <button
            type="button"
            className={`pe-rte-source-btn ${sourceMode ? "is-active" : ""}`}
            onClick={() => {
              if (sourceMode) {
                setSourceMode(false);
                // force re-sync into DOM on next tick
                lastEmittedRef.current = "__resync__";
              } else {
                setSourceMode(true);
              }
            }}
          >
            <Code2 size={13} />
            {sourceMode ? "返回可视化编辑" : "HTML 源码"}
          </button>
        </div>
      </div>

      {uploadErr ? <div className="pe-rte-err">{uploadErr}</div> : null}

      {sourceMode ? (
        <textarea
          className="pe-rte-source"
          rows={9}
          value={value}
          onChange={(e) => {
            lastEmittedRef.current = e.target.value;
            onChange(e.target.value);
          }}
          placeholder="<p>输入或粘贴官方 HTML 内容…</p>"
        />
      ) : (
        <div
          ref={editorRef}
          className="pe-rte-canvas"
          contentEditable
          suppressContentEditableWarning
          data-placeholder={placeholder}
          onInput={emitFromDom}
          onBlur={emitFromDom}
        />
      )}
    </div>
  );
}

function useMemoPlainLength(html: string): number {
  return String(html || "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .trim().length;
}
