package workbench

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/url"
	"strconv"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	req "github.com/devin/oh-my-workbench/api/internal/domain/req/workbench"
	resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/workbench"
)

type activityItem struct {
	ID, Name, Source, Title, Status, Message string
	Version                                  int
	Timestamp                                time.Time
}
type snapshot struct {
	Mail                     resp.MailStatsResponse
	Assets                   resp.AssetStatsResponse
	Healthy, StorageCount    int64
	Entries, Issues, Notices []activityItem
}
type notice struct {
	resp.NotificationResponse
	Timestamp time.Time `json:"timestamp"`
}
type contributions struct {
	stats   resp.StatisticsResponse
	issues  []resp.ConnectionIssueResponse
	records []resp.RecordResponse
	notices []notice
}

// contributions merges bounded projections. Applications cannot choose a workbench URL or another installation.
func (s *Service) contributions(ctx context.Context, user int64, mail, assets bool) contributions {
	out := contributions{issues: []resp.ConnectionIssueResponse{}, records: []resp.RecordResponse{}, notices: []notice{}}
	out.stats.Todos = resp.TodoStatsResponse{Lists: []resp.TaskList{}, Tasks: []resp.PendingTaskResponse{}, Daily: map[string]int64{}}
	out.stats.Mail.Daily = map[string]int64{}
	out.stats.Assets = resp.AssetStatsResponse{Daily: map[string]int64{}, Storage: []resp.ConnectionStats{}}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	for _, mode := range []string{mailActivity, assetActivity} {
		if mode == mailActivity && !mail || mode == assetActivity && !assets {
			continue
		}
		raw, target, err := s.invoke(ctx, user, req.TaskCommandRequest{RequestID: rand.Text(), Mode: mode, Input: json.RawMessage("{}")}, appaction.Read)
		if err != nil {
			continue
		}
		var data snapshot
		if json.Unmarshal(raw, &data) != nil || len(data.Entries) > 200 || len(data.Issues) > 200 || len(data.Notices) > 200 || data.Healthy < 0 {
			slog.Warn("invalid application activity", "mode", mode)
			continue
		}
		// Each provider owns only its own fields. Scope read receipts to an installation across reinstalls.
		installation := target.Get("installation")
		kind, channel, view, key, label := "mail", "mail", "accounts", "message", "邮箱连接异常"
		if mode == assetActivity {
			if data.Assets.Daily == nil || data.Assets.Storage == nil || data.StorageCount < 0 {
				continue
			}
			out.stats.Assets = data.Assets
			out.stats.StorageCount = data.StorageCount
			kind, channel, view, key, label = "asset", "storage", "connections", "file", "存储连接异常"
		} else {
			if data.Mail.Daily == nil || data.Mail.AccountCount < 0 {
				continue
			}
			out.stats.Mail = data.Mail
		}
		out.stats.Healthy += data.Healthy
		// link limits the application to the selected record or management view.
		link := func(field, value string) string {
			target.Set("return", "/?"+url.Values{field: {value}}.Encode())
			return "/apps/open?" + target.Encode()
		}
		for _, item := range data.Entries {
			if !item.valid() || item.Version < 1 {
				continue
			}
			out.records = append(out.records, resp.RecordResponse{ID: kind + "-" + item.ID, Kind: kind, Title: item.Title, Source: item.Source, Status: item.Status, Timestamp: item.Timestamp, Version: item.Version, Href: link(key, item.ID)})
		}
		for _, item := range data.Issues {
			if !item.valid() || item.Version < 1 {
				continue
			}
			href := link("view", view)
			out.issues = append(out.issues, resp.ConnectionIssueResponse{ID: item.ID, Name: item.Name, Source: item.Source, Kind: channel, Href: href})
			out.notices = append(out.notices, notice{resp.NotificationResponse{ID: fmt.Sprintf("connection:%s:%s:%s:%d", channel, installation, item.ID, item.Version), Kind: "connections", Title: label, Body: item.Name, Href: href}, item.Timestamp})
		}
		if mode == mailActivity {
			for _, item := range data.Notices {
				message, err := strconv.ParseInt(item.Message, 10, 64)
				if !item.valid() || err != nil || message < 1 {
					continue
				}
				out.notices = append(out.notices, notice{resp.NotificationResponse{ID: "mail-notice:" + installation + ":" + item.ID, Kind: "mail", Title: "收到邮件", Body: item.Title, Href: link(key, item.Message)}, item.Timestamp})
			}
		}
	}
	out.stats.ConnectionTotal = out.stats.Mail.AccountCount + out.stats.StorageCount
	return out
}

// valid rejects malformed identifiers and missing ordering timestamps at the application boundary.
func (item activityItem) valid() bool {
	id, err := strconv.ParseInt(item.ID, 10, 64)
	return err == nil && id > 0 && !item.Timestamp.IsZero()
}
