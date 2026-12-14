// Browser directory selections contain only files. Build all paths up front
// before making any remote changes, including on Windows.
export function validSegment(s: string) {
  return !!s.trim() && s !== "." && s !== ".." && !/[/\\\x00-\x1f\x7f]/.test(s);
}

export function folderPaths(files: File[], name?: string) {
  const root = files[0]?.webkitRelativePath?.split("/")[0];
  if (!root || !validSegment(name ?? root))
    throw new Error("请输入有效的目录名称。");
  const paths = new Set<string>();
  return files.map((f) => {
    const parts = f.webkitRelativePath.split("/");
    if (
      parts.length < 2 ||
      parts.length > 33 ||
      parts[0] !== root ||
      parts.at(-1) !== f.name ||
      !parts.every(validSegment)
    )
      throw new Error("无法识别文件夹结构，目录最多支持 32 层。");
    parts[0] = name ?? root;
    const relative = parts.join("/");
    if (paths.has(relative)) throw new Error(`包含重名文件 ${relative}`);
    paths.add(relative);
    return relative;
  });
}

export interface FolderBatch {
  base: string;
  created: Set<string>;
  failed: Set<string>;
}

export async function prepareFolders(
  batch: FolderBatch,
  relative: string,
  mkdir: (path: string) => Promise<unknown>,
  signal: AbortSignal,
) {
  let dir = batch.base;
  for (const part of relative.split("/").slice(0, -1)) {
    signal.throwIfAborted();
    dir += "/" + part;
    if (batch.created.has(dir)) continue;
    if (batch.failed.has(dir))
      throw new Error(`无法创建 ${dir}，请检查同名目录和权限。`);
    try {
      await mkdir(dir);
      batch.created.add(dir);
    } catch (e) {
      batch.failed.add(dir);
      throw new Error(
        `无法创建 ${dir}，不合并已有目录。${e instanceof Error ? e.message : ""}`,
      );
    }
  }
  signal.throwIfAborted();
}
