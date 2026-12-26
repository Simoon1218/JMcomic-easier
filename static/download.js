// Modular browser-side ZIP & PDF downloader with concurrency throttling,
// large-comic OOM safety confirmation, and one-click retry for failed pages.

import { createZipBlob } from "./zip.js";
import { createPdfBlob } from "./pdf.js";

const LARGE_PAGE_WARNING_THRESHOLD = 150;
const DEFAULT_CONCURRENCY = 2;

export function guessExtensionFromBlob(blob) {
  const type = (blob.type || "").toLowerCase();
  if (type.includes("png")) return "png";
  if (type.includes("webp")) return "webp";
  if (type.includes("gif")) return "gif";
  return "jpg";
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function createDownloader({
  apiFetch,
  sanitizeFilename,
  onAuthExpired,
  showToast,
  showAlert,
  updateDock,
}) {
  let active = false;
  let controller = null;
  let lastFailedJob = null; // { kind, tasks, results, filename, label }

  async function fetchBlobWithRetry(url, signal, retries = 2) {
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const resp = await fetch(url, { credentials: "same-origin", signal });
        if (resp.status === 401) {
          onAuthExpired();
          throw new Error("登录已失效，请重新验证口令");
        }
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        return await resp.blob();
      } catch (err) {
        if (signal.aborted) throw err;
        lastErr = err;
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
        }
      }
    }
    throw lastErr;
  }

  async function runDownload({ kind, chaptersToFetch, filename, label, resumeJob = null }) {
    if (active) {
      showToast("已有正在进行的下载任务，请稍候");
      return;
    }

    active = true;
    controller = new AbortController();
    const { signal } = controller;

    updateDock({
      visible: true,
      title: label,
      status: resumeJob ? "正在重试失败页面..." : "正在获取章节清单...",
      percent: 2,
      showRetry: false,
    });

    try {
      let tasks;
      let results;

      if (resumeJob) {
        tasks = resumeJob.tasks;
        results = resumeJob.results;
      } else {
        tasks = [];
        const multiChapter = chaptersToFetch.length > 1;
        for (let cIdx = 0; cIdx < chaptersToFetch.length; cIdx++) {
          if (signal.aborted) throw new DOMException("Aborted", "AbortError");
          const ch = chaptersToFetch[cIdx];
          updateDock({
            status: `获取章节清单 (${cIdx + 1}/${chaptersToFetch.length})...`,
          });
          const photo = await apiFetch(`/api/photo/${encodeURIComponent(ch.photo_id)}`);
          const folderName = multiChapter
            ? `${String(cIdx + 1).padStart(2, "0")}_${sanitizeFilename(ch.title || photo.title, `ch${cIdx + 1}`)}`
            : "";
          for (const page of photo.pages) {
            tasks.push({
              url: page.url,
              folderName,
              pageNumber: page.number,
            });
          }
        }

        if (!tasks.length) {
          throw new Error("未找到可下载的图片");
        }

        if (tasks.length >= LARGE_PAGE_WARNING_THRESHOLD) {
          const ok = window.confirm(
            `本次共需下载并本地打包 ${tasks.length} 页图片，在手机浏览器中可能占用较大内存导致闪退。\n建议多话漫画使用「多选打包」分批下载。\n\n是否仍继续打包？`
          );
          if (!ok) {
            throw new DOMException("Aborted", "AbortError");
          }
        }

        results = new Array(tasks.length).fill(null);
      }

      const pendingIndices = [];
      for (let i = 0; i < tasks.length; i++) {
        if (!results[i]) pendingIndices.push(i);
      }

      const totalToFetch = pendingIndices.length;
      let completed = 0;
      let failed = 0;
      let cursor = 0;

      const worker = async () => {
        while (cursor < totalToFetch) {
          if (signal.aborted) return;
          const idx = pendingIndices[cursor++];
          const current = tasks[idx];
          try {
            const url = resumeJob
              ? `${current.url}${current.url.includes("?") ? "&" : "?"}retry=${Date.now()}`
              : current.url;
            const blob = await fetchBlobWithRetry(url, signal, 2);
            if (kind === "zip") {
              const ext = guessExtensionFromBlob(blob);
              const fileName = `${String(current.pageNumber).padStart(3, "0")}.${ext}`;
              const targetPath = current.folderName ? `${current.folderName}/${fileName}` : fileName;
              const bytes = new Uint8Array(await blob.arrayBuffer());
              results[idx] = { name: targetPath, data: bytes };
            } else {
              results[idx] = blob;
            }
          } catch (err) {
            if (signal.aborted) return;
            failed++;
            console.error("Failed page:", current.url, err);
          } finally {
            completed++;
            const maxPct = kind === "zip" ? 85 : 75;
            updateDock({
              status: `下载图片 ${completed}/${totalToFetch}${failed ? `（失败 ${failed}）` : ""}`,
              percent: 5 + (completed / Math.max(1, totalToFetch)) * maxPct,
            });
          }
        }
      };

      const concurrency = Math.min(DEFAULT_CONCURRENCY, Math.max(1, totalToFetch));
      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      if (signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const validItems = results.filter(Boolean);
      if (!validItems.length) {
        lastFailedJob = { kind, tasks, results, filename, label };
        updateDock({
          status: "所有图片均下载失败，可点击重试",
          percent: 0,
          showRetry: true,
        });
        return;
      }

      let outBlob;
      if (kind === "zip") {
        updateDock({ status: "正在浏览器中打包 ZIP...", percent: 94 });
        outBlob = createZipBlob(validItems);
      } else {
        updateDock({ status: "正在浏览器中合成 PDF...", percent: 82 });
        outBlob = await createPdfBlob(validItems, (done, sum) => {
          updateDock({
            status: `正在合成 PDF (${done}/${sum})...`,
            percent: 82 + (done / sum) * 16,
          });
        });
      }

      if (signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      triggerBlobDownload(outBlob, filename);

      if (failed > 0) {
        lastFailedJob = { kind, tasks, results, filename, label };
        updateDock({
          status: `已保存（${failed} 页失败，可点此重试补全）`,
          percent: 100,
          showRetry: true,
        });
      } else {
        lastFailedJob = null;
        updateDock({
          status: kind === "zip" ? "打包完成，已开始保存！" : "PDF 合成完成，已开始保存！",
          percent: 100,
          showRetry: false,
        });
        setTimeout(() => {
          if (!active && !lastFailedJob) {
            updateDock({ visible: false, showRetry: false });
          }
        }, 3500);
      }
    } catch (err) {
      if (err?.name === "AbortError") {
        updateDock({ status: "已取消下载", percent: 0, showRetry: false });
        setTimeout(() => {
          if (!active) updateDock({ visible: false, showRetry: false });
        }, 1500);
      } else {
        showAlert(`${kind.toUpperCase()} 下载失败：${err.message || err}`);
        updateDock({ visible: false, showRetry: false });
      }
    } finally {
      active = false;
      controller = null;
    }
  }

  return {
    isDownloading: () => active,
    downloadZip(chaptersToFetch, filename, label) {
      return runDownload({ kind: "zip", chaptersToFetch, filename, label });
    },
    downloadPdf(chaptersToFetch, filename, label) {
      return runDownload({ kind: "pdf", chaptersToFetch, filename, label });
    },
    retryFailed() {
      if (!lastFailedJob) return;
      const job = lastFailedJob;
      lastFailedJob = null;
      return runDownload({ ...job, resumeJob: job });
    },
    cancel() {
      lastFailedJob = null;
      if (controller) {
        controller.abort();
      } else {
        updateDock({ visible: false, showRetry: false });
      }
    },
  };
}
