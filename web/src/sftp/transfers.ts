import { useSyncExternalStore } from "react";
import { folderPaths, prepareFolders, type FolderBatch } from "./folders";
import { api, type SessionInfo } from "../api/client";
export type TransferStatus =
  | "queued"
  | "uploading"
  | "saving"
  | "completed"
  | "failed"
  | "cancelled";
export interface Transfer {
  id: string;
  sessionId: string;
  target: string;
  path: string;
  name: string;
  size: number;
  loaded: number;
  status: TransferStatus;
  error: string;
  file: File | null;
  folder?: FolderBatch;
  recoveryId?: string;
  revision?: string;
}
type Upload = (
  session: string,
  path: string,
  file: File,
  progress: (loaded: number, total: number) => void,
  signal: AbortSignal,
  createOnly?: boolean,
  revision?: string,
) => Promise<void>;
export class UploadQueue {
  private jobs: Transfer[] = [];
  private completedIds: string[] = [];
  private listeners = new Set<() => void>();
  private controller: AbortController | null = null;
  private running = false;
  private paused = false;
  get isPaused() {
    return this.paused;
  }
  togglePause() {
    this.paused = !this.paused;
    this.jobs = [...this.jobs];
    this.emit();
    if (!this.paused) void this.pump();
  }
  private activeId: string | null = null;
  constructor(private upload: Upload) {}
  getSnapshot = () => this.jobs;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private update(id: string, patch: Partial<Transfer>) {
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j));
    this.emit();
  }
  private emit() {
    for (const fn of this.listeners) fn();
  }
  enqueue(
    sessionId: string,
    target: string,
    directory: string,
    files: File[],
    options: {
      folderName?: string;
      recoveryId?: string;
      revisions?: Map<string, string>;
    } = {},
  ) {
    if (this.jobs.filter((j) => j.file).length + files.length > 100)
      throw new Error("上传队列最多保留 100 个文件，请先清理已结束的任务。");
    const base = directory.replace(/\/+$/, "");
    const paths =
      options.folderName !== undefined
        ? folderPaths(files, options.folderName)
        : null;
    const folder: FolderBatch | undefined = paths
      ? { base, created: new Set(), failed: new Set() }
      : undefined;
    this.jobs = [
      ...this.jobs,
      ...files.map((file, i) => ({
        recoveryId: options.recoveryId,
        revision: folder ? undefined : options.revisions?.get(file.name),
        folder,
        id: crypto.randomUUID(),
        sessionId,
        target,
        path: `${base}/${paths?.[i] ?? file.name}`,
        name: paths?.[i] ?? file.name,
        size: file.size,
        loaded: 0,
        status: "queued" as const,
        error: "",
        file,
      })),
    ];
    this.emit();
    void this.pump();
  }
  cancel(id: string) {
    const job = this.jobs.find((j) => j.id === id);
    if (!job || !["queued", "uploading", "saving"].includes(job.status)) return;
    this.update(id, {
      status: "cancelled",
      error: "已取消请求。若文件已进入保存阶段，请刷新目标目录确认结果。",
    });
    if (id === this.activeId) this.controller?.abort();
  }
  retry(id: string, replacement?: SessionInfo) {
    const job = this.jobs.find((j) => j.id === id);
    if (!job?.file || !["failed", "cancelled"].includes(job.status)) return;
    if (
      replacement &&
      (!job.recoveryId ||
        job.recoveryId !== replacement.recoveryId ||
        job.target !== replacement.target ||
        replacement.state !== "active" ||
        !replacement.hasFiles)
    )
      return;
    // The serial pump waits for an aborted request to settle. Requeue now
    // so a click during that interval is honored without starting a second upload.
    job.folder?.failed.clear();
    this.update(id, {
      sessionId: replacement?.id ?? job.sessionId,
      status: "queued",
      loaded: 0,
      error: "",
    });
    void this.pump();
  }
  clearFinished() {
    this.jobs = this.jobs.filter(isPending);
    this.completedIds = [];
    if (!this.jobs.length) this.paused = false;
    this.emit();
  }
  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      while (!this.paused) {
        const job = this.jobs.find((j) => j.status === "queued" && j.file);
        if (!job) break;
        this.activeId = job.id;
        const controller = new AbortController();
        this.controller = controller;
        this.update(job.id, { status: "uploading" });
        try {
          if (job.folder)
            await prepareFolders(
              job.folder,
              job.name,
              (path) => api.mkdir(job.sessionId, path),
              controller.signal,
            );
          await this.upload(
            job.sessionId,
            job.path,
            job.file!,
            (loaded) => {
              if (!controller.signal.aborted)
                this.update(job.id, {
                  loaded: Math.min(job.size, loaded),
                  status: loaded >= job.size ? "saving" : "uploading",
                });
            },
            controller.signal,
            !job.revision,
            job.revision,
          );
          if (!controller.signal.aborted) {
            // Limit successful history in completion order, including retries.
            // Failed or cancelled files are retained for an explicit retry.
            this.completedIds.push(job.id);
            if (this.completedIds.length > 100) {
              const oldest = this.completedIds.shift();
              this.jobs = this.jobs.filter((j) => j.id !== oldest);
            }
            this.update(job.id, {
              status: "completed",
              loaded: job.size,
              file: null,
              folder: undefined,
            });
          }
        } catch (error) {
          if (!controller.signal.aborted)
            this.update(job.id, {
              status: "failed",
              error: error instanceof Error ? error.message : String(error),
            });
        } finally {
          this.controller = null;
          this.activeId = null;
          this.emit();
        }
      }
    } finally {
      this.running = false;
    }
  }
}
export const uploadQueue = new UploadQueue(
  (session, path, file, progress, signal, createOnly, revision) =>
    api.uploadFile(session, path, file, progress, signal, createOnly, revision),
);
export function useTransfers() {
  return useSyncExternalStore(uploadQueue.subscribe, uploadQueue.getSnapshot);
}
export const isPending = (job: Transfer) =>
  ["queued", "uploading", "saving"].includes(job.status);
