package server

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path"
	"strings"

	"sshx/internal/session"
)

// SFTP goes over REST rather than the WebSocket (docs/DESIGN.md §3.2):
// browsers give us streaming, progress and range requests for free on
// plain HTTP, and large transfers never compete with terminal latency.

// resolveFiles looks up the session and its file client for a request.
func (s *Server) resolveFiles(r *http.Request) (session.FileClient, error) {
	id := session.ID(r.URL.Query().Get("session"))
	if id == "" {
		return nil, errors.New("session parameter is required")
	}
	sess, ok := s.sessions.Get(id)
	if !ok {
		return nil, fmt.Errorf("session %s not found", id)
	}
	return sess.Files()
}

// writeFileError maps SFTP failures onto sensible HTTP statuses.
func writeFileError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, session.ErrTextConflict), errors.Is(err, session.ErrUploadConflict):
		writeError(w, 409, err)
	case errors.Is(err, session.ErrNotText):
		writeError(w, 422, err)
	case errors.Is(err, session.ErrNoFileSupport):
		writeError(w, http.StatusNotImplemented, err)
	case strings.Contains(err.Error(), "not found"),
		strings.Contains(err.Error(), "does not exist"),
		strings.Contains(err.Error(), "no such file"):
		writeError(w, http.StatusNotFound, err)
	case strings.Contains(err.Error(), "permission denied"):
		writeError(w, http.StatusForbidden, err)
	default:
		writeError(w, http.StatusBadGateway, err)
	}
}

func (s *Server) handleFileList(w http.ResponseWriter, r *http.Request) {
	files, err := s.resolveFiles(r)
	if err != nil {
		writeFileError(w, err)
		return
	}
	dir := r.URL.Query().Get("path")
	if dir == "" {
		dir = "."
	}
	// Report the resolved absolute path so the UI can show and navigate it.
	resolved, err := files.RealPath(dir)
	if err != nil {
		writeFileError(w, err)
		return
	}
	entries, err := files.List(resolved)
	if err != nil {
		writeFileError(w, err)
		return
	}
	if entries == nil {
		entries = []session.FileEntry{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"path":    resolved,
		"entries": entries,
	})
}

func (s *Server) handleFileDownload(w http.ResponseWriter, r *http.Request) {
	files, err := s.resolveFiles(r)
	if err != nil {
		writeFileError(w, err)
		return
	}
	p := r.URL.Query().Get("path")
	if p == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "path is required"})
		return
	}
	info, err := files.Stat(p)
	if err != nil {
		writeFileError(w, err)
		return
	}
	if info.IsDir {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "cannot download a directory"})
		return
	}
	f, err := files.Open(p)
	if err != nil {
		writeFileError(w, err)
		return
	}
	defer f.Close()

	name := path.Base(p)
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", fmt.Sprint(info.Size))
	w.Header().Set("Content-Disposition",
		mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	io.Copy(w, f)
}

func (s *Server) handleUploadRevision(w http.ResponseWriter, r *http.Request) {
	files, err := s.resolveFiles(r)
	if err != nil {
		writeFileError(w, err)
		return
	}
	writer, ok := files.(session.RevisionFileClient)
	if !ok {
		writeError(w, 501, errors.New("当前主机不支持上传校验"))
		return
	}
	rev, err := writer.UploadRevision(r.Context(), r.URL.Query().Get("path"))
	if err != nil {
		writeFileError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 200, map[string]string{"revision": rev})
}

// handleFileUpload streams the raw request body to the remote path, so
// memory use stays flat regardless of file size.
func (s *Server) handleFileUpload(w http.ResponseWriter, r *http.Request) {
	files, err := s.resolveFiles(r)
	if err != nil {
		writeFileError(w, err)
		return
	}
	p := r.URL.Query().Get("path")
	if p == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "path is required"})
		return
	}
	atomic, ok := files.(session.AtomicFileClient)
	if !ok {
		writeError(w, http.StatusNotImplemented, errors.New("backend does not support atomic uploads"))
		return
	}
	write := atomic.WriteAtomic
	createOnly := r.URL.Query().Get("createOnly") == "1"
	if values, present := r.Header["If-Match"]; present || r.URL.Query().Get("checked") == "1" {
		writer, ok := files.(session.RevisionFileClient)
		if !ok {
			writeError(w, 501, errors.New("当前主机不支持上传校验"))
			return
		}
		tag := r.Header.Get("If-Match")
		if len(values) != 1 || len(tag) != 66 || tag[0] != '"' || tag[65] != '"' || createOnly {
			writeError(w, 400, errors.New("无效的上传版本"))
			return
		}
		expected := tag[1:65]
		if _, err := hex.DecodeString(expected); err != nil {
			writeError(w, 400, err)
			return
		}
		write = func(ctx context.Context, p string, src io.Reader) (int64, error) {
			return writer.WriteRevision(ctx, p, src, expected)
		}
	} else if createOnly {
		creator, ok := files.(session.NewFileClient)
		if !ok {
			writeError(w, http.StatusNotImplemented, errors.New("backend does not support create-only uploads"))
			return
		}
		write = creator.WriteNew
	}
	written, err := write(r.Context(), p, r.Body)
	if errors.Is(err, os.ErrExist) || errors.Is(err, session.ErrUploadConflict) || errors.Is(err, session.ErrTextConflict) {
		writeError(w, http.StatusConflict, session.ErrUploadConflict)
		return
	}
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"path": p, "size": written})
}

type fileOpRequest struct {
	Path      string `json:"path"`
	NewPath   string `json:"newPath,omitempty"`
	Recursive bool   `json:"recursive,omitempty"`
}

func (s *Server) handleFileMkdir(w http.ResponseWriter, r *http.Request) {
	files, req, ok := s.decodeFileOp(w, r)
	if !ok {
		return
	}
	if err := files.Mkdir(req.Path); err != nil {
		writeFileError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleFileDelete(w http.ResponseWriter, r *http.Request) {
	files, req, ok := s.decodeFileOp(w, r)
	if !ok {
		return
	}
	var err error
	if req.Recursive {
		err = files.RemoveAll(req.Path)
	} else {
		err = files.Remove(req.Path)
	}
	if err != nil {
		writeFileError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleFileRename(w http.ResponseWriter, r *http.Request) {
	files, req, ok := s.decodeFileOp(w, r)
	if !ok {
		return
	}
	if req.NewPath == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "newPath is required"})
		return
	}
	if err := files.Rename(req.Path, req.NewPath); err != nil {
		writeFileError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) decodeFileOp(w http.ResponseWriter, r *http.Request) (session.FileClient, fileOpRequest, bool) {
	files, err := s.resolveFiles(r)
	if err != nil {
		writeFileError(w, err)
		return nil, fileOpRequest{}, false
	}
	var req fileOpRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return nil, fileOpRequest{}, false
	}
	if req.Path == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "path is required"})
		return nil, fileOpRequest{}, false
	}
	return files, req, true
}

func (s *Server) handleText(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	files, err := s.resolveFiles(r)
	if err != nil {
		writeFileError(w, err)
		return
	}
	editor, ok := files.(session.TextFileClient)
	if !ok {
		writeFileError(w, session.ErrNoFileSupport)
		return
	}
	p := r.URL.Query().Get("path")
	if p == "" {
		writeError(w, 400, errors.New("path is required"))
		return
	}
	if r.Method == http.MethodGet {
		file, err := editor.ReadText(p)
		if err != nil {
			writeFileError(w, err)
			return
		}
		writeJSON(w, 200, file)
		return
	}
	expected := r.Header.Get("If-Match")
	if len(expected) != 66 || expected[0] != '"' || expected[65] != '"' {
		writeError(w, 428, errors.New("需要原始文件版本，请重新加载"))
		return
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, session.MaxTextBytes+1))
	if err != nil {
		writeError(w, 400, err)
		return
	}
	if len(data) > session.MaxTextBytes {
		writeError(w, 413, session.ErrNotText)
		return
	}
	result, err := editor.SaveText(r.Context(), p, expected[1:65], string(data), r.URL.Query().Get("backup") == "1")
	if err != nil {
		writeFileError(w, err)
		return
	}
	writeJSON(w, 200, result)
}
