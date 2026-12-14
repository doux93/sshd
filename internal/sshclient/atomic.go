package sshclient

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path"
	"sync"

	"sshx/internal/session"
)

func (s *sftpClient) WriteAtomic(ctx context.Context, p string, src io.Reader) (n int64, err error) {
	return s.writeAtomic(ctx, p, src, false, nil)
}

func (s *sftpClient) WriteNew(ctx context.Context, p string, src io.Reader) (int64, error) {
	return s.writeAtomic(ctx, p, src, true, nil)
}

// Use a digest rather than size/mtime: SFTP often has only second resolution.
func (s *sftpClient) UploadRevision(ctx context.Context, p string) (string, error) {
	dst, err := s.resolveMutationPath(p)
	if err != nil {
		return "", err
	}
	if !path.IsAbs(p) || dst != path.Clean(p) {
		return "", session.ErrUploadConflict
	}
	fi, err := s.client.Lstat(dst)
	if os.IsNotExist(err) {
		return "", session.ErrUploadConflict
	}
	if err != nil {
		return "", err
	}
	if !fi.Mode().IsRegular() {
		return "", session.ErrUploadConflict
	}
	f, err := s.client.Open(dst)
	if err != nil {
		return "", err
	}
	defer f.Close()
	stop := context.AfterFunc(ctx, func() { f.Close() })
	defer stop()
	digest := sha256.New()
	n, err := io.Copy(digest, io.LimitReader(f, fi.Size()+1))
	if err != nil {
		return "", err
	}
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if n != fi.Size() {
		return "", session.ErrUploadConflict
	}
	return hex.EncodeToString(digest.Sum(nil)), nil
}

func (s *sftpClient) WriteRevision(ctx context.Context, p string, src io.Reader, expected string) (int64, error) {
	check := func(dst string) error {
		if dst != path.Clean(p) {
			return session.ErrUploadConflict
		}
		actual, err := s.UploadRevision(ctx, p)
		if err != nil {
			return err
		}
		if actual != expected {
			return session.ErrUploadConflict
		}
		return nil
	}
	// Reject stale retries before streaming. Check again under the commit lock.
	if err := check(path.Clean(p)); err != nil {
		return 0, err
	}
	return s.writeAtomic(ctx, p, src, false, check)
}

// Only one commit may be in progress for a given destination in this
// process. Independent remote writers are still subject to SFTP races.
var committing sync.Map

func (s *sftpClient) writeAtomic(ctx context.Context, p string, src io.Reader, createOnly bool, check func(string) error) (n int64, err error) {
	dst, err := s.resolveMutationPath(p)
	if err != nil {
		return 0, err
	}
	if createOnly && (!path.IsAbs(p) || dst != path.Clean(p)) {
		return 0, fmt.Errorf("目标目录路径已变化，请刷新后重试")
	}
	mode := os.FileMode(0600)
	if fi, statErr := s.client.Lstat(dst); statErr == nil {
		if createOnly {
			return 0, fmt.Errorf("文件已存在，未覆盖 %q: %w", p, os.ErrExist)
		}
		if !fi.Mode().IsRegular() {
			return 0, fmt.Errorf("refusing to replace non-regular file %q", p)
		}
		mode = fi.Mode().Perm()
	} else if !os.IsNotExist(statErr) {
		return 0, statErr
	}
	nonce := make([]byte, 16)
	if _, err = rand.Read(nonce); err != nil {
		return 0, err
	}
	tmp := path.Join(path.Dir(dst), ".sshx-upload-"+hex.EncodeToString(nonce))
	f, err := s.client.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL)
	if err != nil {
		return 0, err
	}
	defer s.client.Remove(tmp)
	defer f.Close()
	if err = f.Chmod(0600); err != nil {
		return 0, err
	}
	stop := context.AfterFunc(ctx, func() { f.Close() })
	defer stop()
	n, err = io.Copy(f, src)
	if err != nil {
		return n, err
	}
	if err = f.Close(); err != nil {
		return n, err
	}
	if err = ctx.Err(); err != nil {
		return n, err
	}
	if err = s.client.Chmod(tmp, mode); err != nil {
		return n, err
	}
	key := [2]string{s.target, dst}
	if _, loaded := committing.LoadOrStore(key, true); loaded {
		return n, session.ErrTextConflict
	}
	defer committing.Delete(key)
	if check != nil {
		if err = check(dst); err != nil {
			return n, err
		}
		if err = ctx.Err(); err != nil {
			return n, err
		}
	}
	if createOnly {
		// SFTP v3 RENAME must fail if the destination exists. The POSIX
		// extension, in contrast, would replace a concurrent writer's file.
		if _, e := s.client.Lstat(dst); e == nil {
			return n, os.ErrExist
		} else if !os.IsNotExist(e) {
			return n, e
		}
		if err = ctx.Err(); err != nil {
			return n, err
		}
		return n, s.client.Rename(tmp, dst)
	}
	if _, ok := s.client.HasExtension("posix-rename@openssh.com"); ok {
		err = s.client.PosixRename(tmp, dst)
	} else {
		err = s.client.Rename(tmp, dst)
	}
	return n, err
}
