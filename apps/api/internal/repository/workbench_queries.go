package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	"gorm.io/gorm"

	workbench_req "github.com/devin/oh-my-workbench/api/internal/domain/req/workbench"
	workbench_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/workbench"
	workbench_domain "github.com/devin/oh-my-workbench/api/internal/domain/workbench"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

// Records 对已授权的动态合并排序并稳定分页。
func (r *WorkbenchQueries) Records(ctx context.Context, sources workbench_domain.Sources, in workbench_req.RecordPageRequest) (workbench_resp.RecordPageResponse, error) {
	out := workbench_resp.RecordPageResponse{Records: []workbench_resp.RecordResponse{}}
	err := r.db.WithContext(ctx).Transaction(func(db *gorm.DB) error {
		query := "SELECT %s FROM (" + workbenchRecordUnion + ") records WHERE (?='all' OR kind=?) AND strpos(lower(title||' '||source),lower(?))>0"
		args := []any{string(sources.Activity), string(sources.Records), in.Kind, in.Kind, in.Search}
		if e := db.Raw(fmt.Sprintf(query, "count(*)"), args...).Scan(&out.Total).Error; e != nil {
			return e
		}
		order := map[string]string{"timestamp:desc": "timestamp DESC,id DESC", "timestamp:asc": "timestamp ASC,id ASC", "title:asc": "title ASC,id DESC", "title:desc": "title DESC,id DESC"}[in.Sort]
		if order == "" {
			return workbench_domain.ErrInvalid
		}
		return db.Raw(fmt.Sprintf(query, "*")+" ORDER BY "+order+" LIMIT ? OFFSET ?", append(args, in.PageSize, (in.PageNum-1)*in.PageSize)...).Scan(&out.Records).Error
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	return out, err
}

// Notifications filters both mail and storage contributions to shared connection alerts.
func (r *WorkbenchQueries) Notifications(ctx context.Context, userID int64, sources workbench_domain.Sources, in workbench_req.RecordPageRequest) (workbench_resp.NotificationPageResponse, error) {
	out := workbench_resp.NotificationPageResponse{Records: []workbench_resp.NotificationResponse{}}
	readIDs, _ := json.Marshal(in.ReadIDs)
	err := r.db.WithContext(ctx).Transaction(func(db *gorm.DB) error {
		query := "SELECT %s FROM (" + workbenchNoticeUnion + ") notices WHERE kind IN ? AND id NOT IN(SELECT jsonb_array_elements_text(?::jsonb)) AND timestamp>COALESCE((SELECT NULLIF(convert_from(value,'UTF8')::jsonb->>notices.kind,'')::timestamptz FROM omw_system_setting WHERE user_id=? AND key='notifications.readAll'),'-infinity'::timestamptz)"
		args := []any{string(sources.Activity), string(sources.Notices), in.Kinds, string(readIDs), userID}
		if e := db.Raw(fmt.Sprintf(query, "count(*)"), args...).Scan(&out.Total).Error; e != nil {
			return e
		}
		if e := db.Raw(fmt.Sprintf(query, "id,kind,title,body,href,TRUE AS unread")+" ORDER BY timestamp DESC,id DESC LIMIT ? OFFSET ?", append(args, in.PageSize, (in.PageNum-1)*in.PageSize)...).Scan(&out.Records).Error; e != nil {
			return e
		}
		return nil
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	return out, err
}

// ReadAll 在用户锁内记录工作台各类通知的已读界限。
func (r *WorkbenchQueries) ReadAll(ctx context.Context, userID int64, kinds []string) error {
	return r.db.WithContext(ctx).Transaction(func(db *gorm.DB) error {
		var owner int64
		if e := db.Raw("SELECT id FROM omw_user WHERE id=? FOR UPDATE", userID).Scan(&owner).Error; e != nil {
			return e
		}
		if owner == 0 {
			return workbench_domain.ErrInvalid
		}
		now := time.Now().UTC()
		record := SystemSetting{}
		e := db.Where("user_id=? AND key=?", userID, "notifications.readAll").First(&record).Error
		values := map[string]string{}
		if e == nil {
			if json.Unmarshal(record.Value, &values) != nil {
				return workbench_domain.ErrInvalid
			}
		} else if e == gorm.ErrRecordNotFound {
			record = SystemSetting{ID: idgen.Next(), UserID: userID, Key: "notifications.readAll", CreatedAt: now}
		} else {
			return e
		}
		for _, kind := range kinds {
			values[kind] = now.Format(time.RFC3339Nano)

		}
		raw, e := json.Marshal(values)
		if e != nil {
			return e
		}
		record.Value = raw
		record.Version++
		record.UpdatedAt = now
		return db.Save(&record).Error
	})
}

type WorkbenchQueries struct{ *Store }

// External projections contain only display data and an installation-bound link.
const workbenchRecordUnion = `SELECT 'todo-'||t.id AS id,t.title,'todo' AS kind,t.source,CASE WHEN t.done THEN '已完成' ELSE '待完成' END AS status,t.created AS timestamp,t.href,t.id AS todo_id,t.version FROM jsonb_to_recordset(?::jsonb) AS t(id text,title text,source text,done boolean,created timestamptz,href text,version int)
 UNION ALL SELECT id,title,kind,source,status,timestamp,href,NULL,version FROM jsonb_to_recordset(?::jsonb) AS r(id text,title text,kind text,source text,status text,timestamp timestamptz,href text,version int)`

const workbenchNoticeUnion = `SELECT 'todo:'||t.id||':'||t.due||CASE WHEN overdue THEN ':overdue' ELSE ':today' END AS id,'todos' AS kind,CASE WHEN overdue THEN '待办已逾期' ELSE '待办今日到期' END AS title,t.title AS body,t.href,t.notify AS timestamp FROM jsonb_to_recordset(?::jsonb) AS t(id text,title text,due text,overdue boolean,notify timestamptz,href text) WHERE notify IS NOT NULL
 UNION ALL SELECT id,kind,title,body,href,timestamp FROM jsonb_to_recordset(?::jsonb) AS r(id text,kind text,title text,body text,href text,timestamp timestamptz)`
