package server

import (
	"archive/zip"
	"bytes"
	"io"
	"path"
	"sshx/internal/session"
	"strings"
	"testing"
)

type sampleArchive struct {
	session.FileClient
	entries []session.FileEntry
}

func (s sampleArchive) List(string) ([]session.FileEntry, error) { return s.entries, nil }
func (s sampleArchive) RealPath(p string) (string, error)        { return p, nil }
func (s sampleArchive) Open(p string) (io.ReadCloser, error) {
	return io.NopCloser(strings.NewReader(path.Base(p))), nil
}
func TestSafeArchive(t *testing.T) {
	files := sampleArchive{entries: []session.FileEntry{{Name: "测试.txt", Size: 10, Mode: "-rw-------"}, {Name: "small", Size: 5, Mode: "-rw-------"}, {Name: "link", IsLink: true, Mode: "-rw-------"}, {Name: "large", Size: maxArchiveBytes, Mode: "-rw-------"}, {Name: "changed", Size: 2, Mode: "-rw-------"}}}
	data, err := buildArchive(t.Context(), files, "/test", []string{"测试.txt", "small"})
	if err != nil {
		t.Fatal(err)
	}
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil || len(archive.File) != 2 {
		t.Fatal(err)
	}
	for _, f := range archive.File {
		in, e := f.Open()
		if e != nil {
			t.Fatal(e)
		}
		b, e := io.ReadAll(in)
		in.Close()
		if e != nil || string(b) != f.Name {
			t.Fatal("archive contents")
		}
	}
	for _, names := range [][]string{{"link"}, {"small", "small"}, {"small", "large"}, {"missing"}, {"changed"}} {
		if _, e := buildArchive(t.Context(), files, "/test", names); e == nil {
			t.Fatalf("accepted %v", names)
		}
	}
	for _, name := range []string{".", "..", "a/b", `x\y`, "c:drive", "empty.", "aux.txt", "NUL", "data\n.txt", "a*"} {
		if archiveNameOK(name) {
			t.Fatalf("unsafe archive entry %q", name)
		}
	}
}
