package server

import (
	"errors"
	"fmt"
	"time"

	"sshx/internal/store"
)

// Shared by create, edit and draft tests, including settings hidden in a
// collapsed form. Do not discard dormant alert rules when monitoring is off.
func (req nodeRequest) validateSettings(old *store.ConnConfig) error {
	c := req.Config
	if err := c.ValidateProxy(); err != nil {
		return err
	}
	switch c.AuthType {
	case "", "password", "key", "agent":
	default:
		return errors.New("请选择密码、私钥文件或 SSH Agent 认证")
	}
	switch c.AIPolicy {
	case "", "readonly", "confirm", "trusted":
	default:
		return errors.New("请选择有效的 AI 工具权限")
	}
	if err := validateMonitor(c.Monitor, c.Alerts); err != nil {
		return err
	}
	if old != nil {
		return req.validateSecrets(*old)
	}
	return nil
}

func (req nodeRequest) validateSecrets(old store.ConnConfig) error {
	c := req.Config
	port := func(n int) int {
		if n == 0 {
			return 22
		}
		return n
	}
	changed := old.Host != c.Host || port(old.Port) != port(c.Port) || old.User != c.User
	if old.HasPassword && req.Password == nil && changed {
		return errors.New("主机、端口或登录用户已更改，请重新填写密码或明确清除已保存的密码")
	}
	if old.HasPassphrase && req.Passphrase == nil && old.KeyPath != c.KeyPath {
		return errors.New("私钥路径已更改，请重新填写口令或明确清除已保存的私钥口令")
	}
	return nil
}

func validateMonitor(cfg *store.MonitorConfig, rules []store.AlertRule) error {
	if cfg == nil || !cfg.Enabled {
		return nil
	}
	if cfg.Interval != 0 && (cfg.Interval < 2 || cfg.Interval > 3600) {
		return errors.New("监控采集间隔应为 2 到 3600 秒")
	}
	for i, r := range rules {
		invalid := func(msg string) error { return fmt.Errorf("第 %d 条告警规则的%s", i+1, msg) }
		switch r.Metric {
		case "cpuUsage", "cpu", "memUsage", "mem", "disk":
			if r.Threshold > 100 {
				return invalid("百分比阈值不能超过 100")
			}
		case "load1", "load", "host":
		default:
			return invalid("指标无效")
		}
		if r.Threshold < 0 {
			return invalid("阈值不能为负数")
		}
		switch r.Op {
		case ">", ">=", "<", "<=":
		default:
			return invalid("比较条件无效")
		}
		if r.Duration != "" {
			if d, err := time.ParseDuration(r.Duration); err != nil || d < 0 {
				return invalid("持续时间无效")
			}
		}
	}
	return nil
}
