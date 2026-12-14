package server

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

type releaseEntry struct {
	Tag        string `json:"tag_name"`
	Draft      bool   `json:"draft"`
	Prerelease bool   `json:"prerelease"`
}

var releasePattern = regexp.MustCompile(`^v([0-9]{1,8})\.([0-9]{1,8})\.([0-9]{1,8})(?:-beta\.([1-9][0-9]{0,7}))?$`)

func releaseParts(tag string) []int {
	match := releasePattern.FindStringSubmatch(tag)
	if match == nil {
		return nil
	}
	out := make([]int, 4)
	for i, n := range match[1:] {
		out[i], _ = strconv.Atoi(n)
	}
	if match[4] == "" {
		out[3] = 100000000
	}
	return out
}
func newerRelease(version string, entries []releaseEntry) string {
	best := releaseParts("v" + version)
	if best == nil {
		return ""
	}
	tag := ""
	for _, entry := range entries {
		if entry.Draft || ((entry.Prerelease || strings.Contains(entry.Tag, "-beta.")) && !strings.Contains(version, "-beta.")) {
			continue
		}
		if v := releaseParts(entry.Tag); v != nil && slices.Compare(v, best) > 0 {
			best = v
			tag = entry.Tag
		}
	}
	return tag
}

// Local-only, opt-in release check. No credentials, device ID, current version,
// URL supplied by the caller, or installer execution.
func (s *Server) handleUpdateCheck(w http.ResponseWriter, r *http.Request) {
	if s.passAuth != nil || releaseParts("v"+s.version) == nil {
		writeError(w, 400, errors.New("仅支持本地发布版"))
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, "https://api.github.com/repos/doux93/sshd/releases?per_page=30", nil)
	if err != nil {
		writeError(w, 500, err)
		return
	}
	client := http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err == nil {
		defer resp.Body.Close()
	}
	var entries []releaseEntry
	if err != nil || resp.StatusCode != 200 || json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&entries) != nil || len(entries) == 0 {
		writeError(w, 502, errors.New("无法获取更新，请稍后重试或打开发布页"))
		return
	}
	writeJSON(w, 200, map[string]string{"newer": newerRelease(s.version, entries)})
}
