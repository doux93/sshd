package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"path"
	"strings"

	"sshx/internal/session"
)

// Only expose complete ZIPs. Limit aggregate buffering and never stage SSH data
// on the workbench filesystem.
const maxArchiveBytes = 64 << 20

var archiveSlot = make(chan struct{}, 1)

func (s *Server) handleArchive(w http.ResponseWriter, r *http.Request) {
	files, err := s.resolveFiles(r)
	if err != nil {
		writeFileError(w, err)
		return
	}
	var req struct {
		Directory string   `json:"directory"`
		Names     []string `json:"names"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 128<<10)).Decode(&req) != nil || !path.IsAbs(req.Directory) || len(req.Names) == 0 || len(req.Names) > 100 {
		writeError(w, 400, errors.New("请选择同一目录下 1 到 100 个普通文件"))
		return
	}
	select {
	case archiveSlot <- struct{}{}:
		defer func() { <-archiveSlot }()
	default:
		writeError(w, 429, errors.New("另一项打包下载正在进行，请稍后重试"))
		return
	}
	data, err := buildArchive(r.Context(), files, req.Directory, req.Names)
	if err != nil {
		writeError(w, 422, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="sshx-files.zip"`)
	w.Write(data)
}

func archiveNameOK(name string) bool {
	if name == "" || len(name) > 255 || strings.TrimRight(name, " .") != name || strings.ContainsAny(name, `/\:*?"<>|`) || strings.IndexFunc(name, func(c rune) bool { return c < 32 }) >= 0 {
		return false
	}
	base, _, _ := strings.Cut(strings.ToUpper(name), ".")
	switch strings.TrimSpace(base) {
	case "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$":
		return false
	}
	return !(len(base) == 4 && (strings.HasPrefix(base, "COM") || strings.HasPrefix(base, "LPT")) && base[3] >= '0' && base[3] <= '9')
}

func buildArchive(ctx context.Context, files session.FileClient, dir string, names []string) ([]byte, error) {
	entries, err := files.List(dir)
	if err != nil {
		return nil, err
	}
	sizes := map[string]int64{}
	for _, entry := range entries {
		if !entry.IsDir && !entry.IsLink && strings.HasPrefix(entry.Mode, "-") {
			sizes[entry.Name] = entry.Size
		}
	}
	var total int64
	seen := map[string]bool{}
	for _, name := range names {
		size, found := sizes[name]
		key := strings.ToUpper(name)
		if !archiveNameOK(name) || seen[key] || !found || size < 0 {
			return nil, errors.New("文件已变化、重名或名称不兼容 Windows，请刷新目录或单独下载")
		}
		seen[key] = true
		if size > maxArchiveBytes-total {
			return nil, errors.New("批量下载上限 64 MiB，请分批或单独下载")
		}
		total += size
	}
	var buf bytes.Buffer
	buf.Grow(int(total) + len(names)*640 + 64)
	zw := zip.NewWriter(&buf)
	for _, name := range names {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		p := path.Join(dir, name)
		resolved, err := files.RealPath(p)
		if err != nil || resolved != p {
			return nil, errors.New("目标路径已变化，请刷新目录")
		}
		out, err := zw.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Store})
		if err != nil {
			return nil, err
		}
		src, err := files.Open(p)
		if err != nil {
			return nil, err
		}
		stop := context.AfterFunc(ctx, func() { src.Close() })
		n, err := io.Copy(out, io.LimitReader(src, sizes[name]+1))
		stop()
		src.Close()
		if err != nil {
			return nil, err
		}
		if n != sizes[name] {
			return nil, errors.New("下载期间文件大小已变化，请重试")
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
