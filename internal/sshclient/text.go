package sshclient

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"strings"
	"time"
	"unicode/utf8"

	"sshx/internal/session"
)

func validText(content string) bool {
	if len(content) > session.MaxTextBytes || !utf8.ValidString(content) || strings.ContainsRune(content, 0) {
		return false
	}
	// Browser textareas normalize line endings. Refuse lossy round trips.
	if strings.Contains(content, "\r") {
		rest := strings.ReplaceAll(content, "\r\n", "")
		return !strings.ContainsAny(rest, "\r\n")
	}
	return true
}

func revision(content string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(content)))
}

func (s *sftpClient) ReadText(p string) (session.TextFile, error) {
	var result session.TextFile
	dst, err := s.resolveMutationPath(p)
	if err != nil {
		return result, err
	}
	info, err := s.client.Lstat(dst)
	if err != nil {
		return result, err
	}
	if !info.Mode().IsRegular() || info.Size() > session.MaxTextBytes {
		return result, session.ErrNotText
	}
	f, err := s.client.Open(dst)
	if err != nil {
		return result, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, session.MaxTextBytes+1))
	if err != nil {
		return result, err
	}
	content := string(data)
	if !validText(content) {
		return result, session.ErrNotText
	}
	return session.TextFile{Content: content, Revision: revision(content)}, nil
}

func (s *sftpClient) SaveText(ctx context.Context, p, expected, content string, backup bool) (session.TextSave, error) {
	var result session.TextSave
	if !validText(content) {
		return result, session.ErrNotText
	}
	check := func(dst string) (session.TextFile, error) {
		old, err := s.ReadText(dst)
		if os.IsNotExist(err) || (err == nil && old.Revision != expected) {
			return session.TextFile{}, session.ErrTextConflict
		}
		return old, err
	}
	previous, err := check(p)
	if err != nil {
		return result, err
	}
	if backup {
		result.Backup, err = s.backupText(p, previous.Content)
		if err != nil {
			return result, fmt.Errorf("备份失败，未覆盖原文件: %w", err)
		}
	}
	_, err = s.writeAtomic(ctx, p, strings.NewReader(content), false, func(dst string) error {
		_, err := check(dst)
		return err
	})
	if err != nil {
		if result.Backup != "" {
			err = fmt.Errorf("%w（已备份到 %s）", err, result.Backup)
		}
		return result, err
	}
	result.Revision = revision(content)
	return result, nil
}

func (s *sftpClient) backupText(p, content string) (string, error) {
	dst, err := s.resolveMutationPath(p)
	if err != nil {
		return "", err
	}
	name := dst + ".sshx-" + time.Now().UTC().Format("20060102T150405Z") + "-" + rand.Text()[:8] + ".bak"
	f, err := s.client.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY)
	if err != nil {
		return "", err
	}
	if err = f.Chmod(0600); err == nil {
		_, err = io.WriteString(f, content)
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		s.client.Remove(name)
		return "", err
	}
	return name, nil
}
