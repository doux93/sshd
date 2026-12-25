package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// ConnConfig is the connection-node payload. Secrets are NOT here — only
// presence flags so the UI knows whether a password/passphrase is on file.
type ConnConfig struct {
	PersistentTerminal bool   `json:"persistentTerminal,omitempty"`
	Host               string `json:"host,omitempty"`
	Port               int    `json:"port,omitempty"`
	User               string `json:"user,omitempty"`
	AuthType           string `json:"authType,omitempty"` // "password" | "key" | "agent"
	KeyPath            string `json:"keyPath,omitempty"`
	JumpNodeID         string `json:"jumpNodeId,omitempty"` // another connection node used as bastion
	HasPassword        bool   `json:"hasPassword,omitempty"`
	HasPassphrase      bool   `json:"hasPassphrase,omitempty"`
	// AIPolicy controls what AI tools may do on this host:
	//   "readonly" - only read-only whitelisted commands (default)
	//   "confirm"  - write operations pause for human confirmation
	//   "trusted"  - execute directly (test machines only)
	AIPolicy string `json:"aiPolicy,omitempty"`
	// Proxy is an optional SOCKS5 proxy address ("host:port") for tunneling
	// the SSH connection through a local proxy (Shadowsocks/V2Ray).
	Proxy string `json:"proxy,omitempty"`
	// Keep a disabled address separate so older clients also dial directly.
	SavedProxy string `json:"savedProxy,omitempty"`
	// Monitor enables agentless metric collection on this host.
	Monitor *MonitorConfig `json:"monitor,omitempty"`
	// Alerts are the alert rules evaluated against collected metrics.
	Alerts []AlertRule `json:"alerts,omitempty"`
}

// ValidateProxy checks saved drafts as well as the live route. Never echo a
// rejected value: a pasted URL may contain credentials.
func (c ConnConfig) ValidateProxy() error {
	if c.Proxy != "" && c.JumpNodeID != "" {
		return errors.New("同一主机不能同时使用跳板机和 SOCKS5 代理。请在最先连接的跳板机上配置代理。")
	}
	if c.Proxy != "" && c.SavedProxy != "" {
		return errors.New("请只保留一个 SOCKS5 代理地址。")
	}
	addr := c.Proxy
	if addr == "" {
		addr = c.SavedProxy
	}
	if addr == "" {
		return nil
	}
	invalid := errors.New("SOCKS5 代理地址应为 主机:端口，例如 127.0.0.1:1080。请勿填写协议、账号或密码。")
	host, port, err := net.SplitHostPort(addr)
	if err != nil || host == "" || strings.ContainsAny(host, `/\@?#`) ||
		strings.IndexFunc(host, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) >= 0 {
		return invalid
	}
	if strings.HasPrefix(addr, "[") {
		if ip, err := netip.ParseAddr(host); err != nil || !ip.Is6() {
			return invalid
		}
	}
	if n, err := strconv.ParseUint(port, 10, 16); err != nil || n == 0 {
		return invalid
	}
	return nil
}

// MonitorConfig controls the agentless collector for a connection node.
type MonitorConfig struct {
	Enabled  bool `json:"enabled"`
	Interval int  `json:"interval,omitempty"` // seconds, 0 = default (5), min 2
}

// AlertRule is one alert condition. Metric matches Sample field names.
type AlertRule struct {
	Metric    string  `json:"metric"`             // "cpuUsage" | "memUsage" | "load1" | "disk"
	Op        string  `json:"op"`                 // ">" | ">=" | "<" | "<="
	Threshold float64 `json:"threshold"`          // e.g. 90 for disk>90%
	Duration  string  `json:"duration,omitempty"` // e.g. "5m"
}

type Node struct {
	ID        string     `json:"id"`
	ParentID  string     `json:"parentId"`
	Kind      string     `json:"kind"` // "folder" | "connection"
	Name      string     `json:"name"`
	SortOrder int        `json:"sortOrder"`
	Config    ConnConfig `json:"config"`
	CreatedAt time.Time  `json:"createdAt"`
	UpdatedAt time.Time  `json:"updatedAt"`
}

var ErrJumpInUse = errors.New("跳板机仍被其他连接使用，请先修改这些连接的跳板设置")

// Route returns the target first, followed by its jump hosts. A draft target
// can override a stored node with the same ID.
func Route(node *Node, lookup func(string) (*Node, error)) ([]*Node, error) {
	const maxNodes = 5
	var route []*Node
	seen := map[string]bool{}
	for {
		if node.Kind != "connection" {
			return nil, fmt.Errorf("%q 不是连接节点", node.Name)
		}
		if seen[node.ID] {
			return nil, fmt.Errorf("跳板路径存在循环，重复节点 %q", node.Name)
		}
		if len(route) >= maxNodes {
			return nil, fmt.Errorf("跳板路径过长（含目标最多 %d 台）", maxNodes)
		}
		if err := node.Config.ValidateProxy(); err != nil {
			return nil, fmt.Errorf("%q 的代理设置无效：%w", node.Name, err)
		}
		route = append(route, node)
		seen[node.ID] = true
		if node.Config.JumpNodeID == "" {
			return route, nil
		}
		jump, err := lookup(node.Config.JumpNodeID)
		if err != nil {
			return nil, fmt.Errorf("%q 的跳板机不可用: %w", node.Name, err)
		}
		node = jump
	}
}

var ErrNodeNotFound = errors.New("node not found")

// NewNodeID mints a node id. Exposed so batch operations (imports) can
// assign ids and wire cross-references before inserting.
func NewNodeID() string {
	b := make([]byte, 8)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func (s *Store) CreateNode(n *Node) error {
	return createNode(s.db, n)
}

func (s *Store) CreateNodes(nodes []*Node) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, n := range nodes {
		if err := createNode(tx, n); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func createNode(db interface {
	Exec(string, ...any) (sql.Result, error)
}, n *Node) error {
	if n.Kind != "folder" && n.Kind != "connection" {
		return fmt.Errorf("invalid node kind %q", n.Kind)
	}
	if n.ID == "" {
		n.ID = NewNodeID()
	}
	now := time.Now()
	n.CreatedAt, n.UpdatedAt = now, now
	cfg, err := json.Marshal(n.Config)
	if err != nil {
		return err
	}
	_, err = db.Exec(
		`INSERT INTO nodes (id, parent_id, kind, name, sort_order, config, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		n.ID, n.ParentID, n.Kind, n.Name, n.SortOrder, string(cfg),
		now.UnixMilli(), now.UnixMilli(),
	)
	return err
}

func (s *Store) UpdateNode(n *Node) error {
	n.UpdatedAt = time.Now()
	cfg, err := json.Marshal(n.Config)
	if err != nil {
		return err
	}
	res, err := s.db.Exec(
		`UPDATE nodes SET parent_id=?, name=?, sort_order=?, config=?, updated_at=? WHERE id=?`,
		n.ParentID, n.Name, n.SortOrder, string(cfg), n.UpdatedAt.UnixMilli(), n.ID,
	)
	if err != nil {
		return err
	}
	if rows, _ := res.RowsAffected(); rows == 0 {
		return ErrNodeNotFound
	}
	return nil
}

func (s *Store) GetNode(id string) (*Node, error) {
	row := s.db.QueryRow(
		`SELECT id, parent_id, kind, name, sort_order, config, created_at, updated_at
		 FROM nodes WHERE id=?`, id)
	return scanNode(row)
}

// ListNodes returns the whole tree as a flat list ordered for display.
func (s *Store) ListNodes() ([]*Node, error) {
	rows, err := s.db.Query(
		`SELECT id, parent_id, kind, name, sort_order, config, created_at, updated_at
		 FROM nodes ORDER BY parent_id, kind DESC, sort_order, name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var nodes []*Node
	for rows.Next() {
		n, err := scanNode(rows)
		if err != nil {
			return nil, err
		}
		nodes = append(nodes, n)
	}
	return nodes, rows.Err()
}

// DeleteSubtree removes a node and all descendants, returning every deleted
// node id so the caller can purge vault entries.
func (s *Store) DeleteSubtree(id string) ([]string, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	const subtree = `WITH RECURSIVE subtree(id) AS (
  SELECT id FROM nodes WHERE id = ?
  UNION
  SELECT n.id FROM nodes n JOIN subtree st ON n.parent_id = st.id
 ) `
	var dependent sql.NullString
	err = tx.QueryRow(subtree+`SELECT group_concat(name, '、') FROM nodes
   WHERE kind='connection' AND id NOT IN subtree AND json_extract(config,'$.jumpNodeId') IN subtree`, id).Scan(&dependent)
	if err != nil {
		return nil, err
	}
	if dependent.Valid {
		return nil, fmt.Errorf("%w：%s", ErrJumpInUse, dependent.String)
	}
	rows, err := tx.Query(subtree+"SELECT id FROM subtree", id)
	if err != nil {
		return nil, err
	}
	var ids []string
	for rows.Next() {
		var nid string
		if err := rows.Scan(&nid); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, nid)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return nil, ErrNodeNotFound
	}

	for _, nid := range ids {
		var count int
		if err := tx.QueryRow(`SELECT count(*) FROM terminal_recovery WHERE node_id=?`, nid).Scan(&count); err != nil {
			return nil, err
		}
		if count > 0 {
			return nil, ErrRecoveryExists
		}
		if _, err := tx.Exec(`DELETE FROM nodes WHERE id=?`, nid); err != nil {
			return nil, err
		}
	}
	return ids, tx.Commit()
}

type rowScanner interface{ Scan(dest ...any) error }

func scanNode(r rowScanner) (*Node, error) {
	var n Node
	var cfg string
	var created, updated int64
	err := r.Scan(&n.ID, &n.ParentID, &n.Kind, &n.Name, &n.SortOrder, &cfg, &created, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNodeNotFound
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(cfg), &n.Config); err != nil {
		return nil, fmt.Errorf("node %s config: %w", n.ID, err)
	}
	n.CreatedAt = time.UnixMilli(created)
	n.UpdatedAt = time.UnixMilli(updated)
	return &n, nil
}

// MoveConnections only edits tree membership. Updating complete node drafts here
// could clobber concurrent edits to configuration or credential presence flags.
func (s *Store) MoveConnections(ids []string, parent string) error {
	if len(ids) == 0 || len(ids) > 500 {
		return errors.New("请选择 1 到 500 台主机")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if parent != "" {
		var kind string
		if err := tx.QueryRow("SELECT kind FROM nodes WHERE id=?", parent).Scan(&kind); err != nil || kind != "folder" {
			return errors.New("请选择有效的目标文件夹")
		}
	}
	now := time.Now().UnixMilli()
	for _, id := range ids {
		res, err := tx.Exec("UPDATE nodes SET parent_id=?,updated_at=? WHERE id=? AND kind='connection'", parent, now, id)
		if err != nil {
			return err
		}
		if n, e := res.RowsAffected(); e != nil || n != 1 {
			return errors.New("主机列表已变化，未移动，请刷新后重试")
		}
	}
	return tx.Commit()
}
