package connect

import (
	"context"
	"fmt"
	"time"

	"sshx/internal/sshclient"
	"sshx/internal/store"
)

type Hop struct {
	Name      string `json:"name"`
	ElapsedMs int64  `json:"elapsedMs"`
}

// DialDraft walks from the outermost jump to the target. Overrides apply
// only to the target. Never include credential configuration in timings.
func (s *Service) DialDraft(ctx context.Context, node *store.Node, password, passphrase *string, accepts map[string]string) (*sshclient.Client, []Hop, error) {
	route, err := store.Route(node, s.store.GetNode)
	if err != nil {
		return nil, nil, err
	}
	var via *sshclient.Client
	var hops []Hop
	for i := len(route) - 1; i >= 0; i-- {
		n := route[i]
		start := time.Now()
		var cfg sshclient.Config
		if i == 0 {
			cfg, err = s.draftConfig(n, password, passphrase, accepts)
		} else {
			cfg, err = s.resolveConfig(n, accepts)
		}
		var client *sshclient.Client
		if err == nil {
			if via == nil {
				client, err = sshclient.Dial(ctx, cfg)
			} else {
				client, err = sshclient.DialThrough(ctx, via, cfg)
			}
		}
		name := n.Name
		if name == "" {
			name = n.Config.Host
		}
		elapsed := time.Since(start).Milliseconds()
		if err != nil {
			if via != nil {
				via.Close()
			}
			role := "跳板机"
			if i == 0 {
				role = "目标"
			}
			return nil, hops, fmt.Errorf("第 %d/%d 跳 · %s %q · %d ms：%w", len(hops)+1, len(route), role, name, elapsed, err)
		}
		if via != nil {
			client.ChainCloser(via)
		}
		via = client
		hops = append(hops, Hop{name, elapsed})
	}
	return via, hops, nil
}

func (s *Service) draftConfig(node *store.Node, password, passphrase *string, accepts map[string]string) (sshclient.Config, error) {
	copyNode := *node
	if password != nil {
		copyNode.Config.HasPassword = false
	}
	if passphrase != nil {
		copyNode.Config.HasPassphrase = false
	}
	cfg, err := s.resolveConfig(&copyNode, accepts)
	if err != nil {
		return cfg, err
	}
	if password != nil && (node.Config.AuthType == "password" || node.Config.AuthType == "") {
		cfg.Password = *password
	}
	if passphrase != nil && node.Config.AuthType == "key" {
		cfg.KeyPassphrase = *passphrase
	}
	return cfg, nil
}
