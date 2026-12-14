package todos

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	todo_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/todos"
	todo_req "github.com/devin/oh-my-workbench/api/internal/domain/req/todos"
	todo_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/todos"
	todo_domain "github.com/devin/oh-my-workbench/api/internal/domain/todos"
)

type taskQuery struct {
	ViewID string `json:"viewId,omitempty"`
	Sort   string `json:"sort,omitempty"`
	Filter string `json:"filterJson,omitempty" help:"Optional serialized view rule instead of due and done."`
	Search string `json:"search,omitempty"`
	Done   *bool  `json:"done,omitempty" help:"False for unfinished tasks; omit for both."`
	Due    string `json:"due,omitempty" options:"today,tomorrow,overdue" help:"Due date, not planned date. Overdue means unfinished before today."`
	ListID string `json:"listId,omitempty"`
	Page   int    `json:"page,omitempty"`
}
type taskFields struct {
	Note       *string                 `json:"note,omitempty" preview:"length"`
	Priority   *int                    `json:"priority,omitempty" preview:"true" help:"1 through 4."`
	ListID     *string                 `json:"listId,omitempty" preview:"true" help:"Empty string removes the list."`
	Done       *bool                   `json:"done,omitempty" preview:"true"`
	DueDate    *string                 `json:"dueDate,omitempty" preview:"true" help:"YYYY-MM-DD, today, tomorrow (UTC+8) or empty to clear."`
	PlannedFor *string                 `json:"plannedFor,omitempty" preview:"true" help:"YYYY-MM-DD, today, tomorrow or empty to clear."`
	Tags       *[]string               `json:"tags,omitempty" preview:"true"`
	Steps      *[]todo_req.StepRequest `json:"steps,omitempty" preview:"count" help:"Replace all steps, preserving the IDs of existing steps."`
}
type createTask struct {
	taskFields
	Title        string `json:"title" preview:"true"`
	SourceMailID string `json:"sourceMailId,omitempty" help:"Existing workbench message ID for one linked follow-up task." preview:"true"`
}
type setTask struct {
	ID      string `json:"id" preview:"true"`
	Version int    `json:"version" preview:"true"`
	Done    bool   `json:"done" preview:"true"`
}

// AgentApp 声明任务查询、清单、创建及版本化完成状态操作。
func (s *Service) AgentApp() appaction.App {
	return appaction.App{
		Instructions: "Manage tasks, lists, steps and views. Look up existing targets before changes. For new tasks load the todo.create schema if needed, then create without a lookup.",
		ID:           "todos", Name: "待办", Href: "/todos", Summary: "查询、创建、修改和删除待办，管理日期、步骤、标签、清单、优先级、筛选视图和导入。", Keywords: "todo tasks 任务 清单 到期 逾期 完成 提醒", Actions: []appaction.Action{
			appaction.Define("todo.query", "查询待办", "List workbench tasks by text, due date, completion or list. Returns IDs and versions.", appaction.Read, s.queryTasks),
			appaction.List("todo.lists", "查看待办清单", "List task lists and IDs.", s.Lists),
			appaction.Define("todo.create", "创建待办", "Create one task, optionally linked to a mail message. Reuses an existing task for the same mail.", appaction.Write, s.createTask),
			appaction.Define("todo.set_done", "更新待办状态", "Set done=true to complete or false to reopen one task. Query its current version first.", appaction.Write, s.setDone),
			appaction.Define("todo.delete", "删除待办", "Delete one or more tasks using items with IDs and current versions.", appaction.Destructive, s.removeBatch("tasks")),
			appaction.Define("todo.update", "修改待办", "Edit task fields by ID and current version. Omitted fields are unchanged.", appaction.Write, s.updateTask),
			appaction.Define("todo.read", "查看待办详情", "Read a task including note, steps and tags.", appaction.Sensitive, s.taskDetails),
			appaction.ReadValue("todo.counts", "统计待办", "Count tasks by view or list.", s.Counts),
			appaction.List("todo.views", "查看待办视图", "List views, filters, sorts and versions.", s.Views),
			appaction.List("todo.priorities", "查看待办优先级", "List priority values, colors and versions.", s.Priorities),
			appaction.Define("todo.save_list", "保存待办清单", "Create or rename a task list.", appaction.Write, s.saveAgentList),
			appaction.Define("todo.delete_lists", "删除待办清单", "Delete lists and detach their tasks without deleting the tasks.", appaction.Destructive, s.deleteLists),
			appaction.Define("todo.save_view", "保存待办视图", "Create or update a task view using an existing rule structure.", appaction.Write, s.saveAgentView),
			appaction.Define("todo.delete_views", "删除待办视图", "Delete task views using items with current versions.", appaction.Destructive, s.removeBatch("views")),
			appaction.Define("todo.save_priorities", "调整待办优先级", "Update all four priorities using current versions, values, names and colors.", appaction.Write, s.saveAgentPriorities),
			appaction.Define("todo.import", "导入待办", "Import a workbench todos JSON file attached to this message.", appaction.Write, s.importTasks),
		}, Preload: []string{"todo.query"}}
}

// queryTasks 将日期与完成条件交给待办已有的规则引擎。
func (s *Service) queryTasks(ctx context.Context, a appaction.Actor, q taskQuery) (appaction.Result, error) {
	input := todo_req.TaskPageRequest{PageNum: max(1, q.Page), PageSize: appaction.PageSize, Search: q.Search, ListID: q.ListID, ViewID: q.ViewID, Sort: q.Sort, FilterQuery: json.RawMessage(q.Filter)}
	var filters []json.RawMessage
	if q.Due != "" {
		op := "eq"
		if q.Due == "overdue" {
			op = "lt"
			q.Due = "today"
			done := false
			q.Done = &done
		}
		filters = append(filters, json.RawMessage(fmt.Sprintf(`{"kind":"condition","op":%q,"args":[{"kind":"fact","path":"dueDate"},{"kind":"context","path":%q}]}`, op, q.Due)))
	}
	if q.Done != nil {
		filters = append(filters, json.RawMessage(fmt.Sprintf(`{"kind":"condition","op":"eq","args":[{"kind":"fact","path":"done"},{"kind":"constant","value":%t}]}`, *q.Done)))
	}
	if len(filters) > 0 {
		if q.Filter != "" {
			return appaction.Result{}, appaction.ErrArguments
		}
		query, err := json.Marshal(map[string]any{"schemaVersion": 1, "root": map[string]any{"kind": "all", "children": filters}})
		if err != nil {
			return appaction.Result{}, err
		}
		input.FilterQuery = query
	}
	page, err := s.Query(ctx, a.UserID, input)
	if err != nil {
		return appaction.Result{}, err
	}
	rows := make([]map[string]any, 0, len(page.Records))
	for _, task := range page.Records {
		rows = append(rows, map[string]any{"id": strconv.FormatInt(task.ID, 10), "title": task.Title, "version": task.Version, "done": task.Done, "dueDate": task.DueDate, "plannedFor": task.PlannedFor, "priority": task.Priority, "source": task.Source})
	}
	return appaction.Page(rows, page.Total, input.PageNum, appaction.PageSize), nil
}

// taskInput preserves omitted fields and resolves relative dates using the workspace timezone.
func (q taskFields) taskInput() todo_req.TaskRequest {
	input := todo_req.TaskRequest{Note: q.Note, Priority: q.Priority, Done: q.Done, Tags: q.Tags, Steps: q.Steps}
	now := time.Now().In(time.FixedZone("CST", 8*3600))
	for _, pair := range []struct {
		value *string
		field *json.RawMessage
	}{{q.DueDate, &input.DueDate}, {q.PlannedFor, &input.PlannedFor}, {q.ListID, &input.ListID}} {
		if pair.value == nil {
			continue
		}
		v := *pair.value
		if v == "" {
			*pair.field = json.RawMessage("null")
			continue
		}
		if pair.field != &input.ListID {
			switch v {
			case "today":
				v = now.Format(time.DateOnly)
			case "tomorrow":
				v = now.AddDate(0, 0, 1).Format(time.DateOnly)
			}
		}
		*pair.field = json.RawMessage(strconv.Quote(v))
	}
	return input
}

// createTask 校验邮件来源后由 SaveTask 在同一用户事务中完成来源去重。
func (s *Service) createTask(ctx context.Context, a appaction.Actor, q createTask) (appaction.Result, error) {
	input := q.taskInput()
	input.Title = &q.Title
	if q.SourceMailID != "" {
		id, err := todo_domain.ParseID(q.SourceMailID)
		if err != nil {
			return appaction.Result{}, appaction.ErrArguments
		}
		message, err := s.repo.MailMessage.Message(ctx, a.UserID, id)
		if err != nil {
			return appaction.Result{}, appaction.ErrNotFound
		}
		label := []rune(message.Subject)
		input.Source, err = json.Marshal(todo_dto.Source{Kind: "mail", ID: strconv.FormatInt(id, 10), Label: string(label[:min(len(label), 200)])})
		if err != nil {
			return appaction.Result{}, err
		}
	}
	saved, err := s.SaveTask(ctx, a.UserID, 0, input)
	return taskResult(saved, err)
}

// setDone 按用户看到的版本完成或重新打开任务。
func (s *Service) setDone(ctx context.Context, a appaction.Actor, q setTask) (appaction.Result, error) {
	id, err := todo_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	saved, err := s.SaveTask(ctx, a.UserID, id, todo_req.TaskRequest{Version: q.Version, Done: &q.Done})
	return taskResult(saved, err)
}

// taskResult 只投影写入结果，避免回传关联任务中的私人备注。
func taskResult(t todo_resp.TaskResponse, err error) (appaction.Result, error) {
	if errors.Is(err, todo_domain.ErrConflict) {
		return appaction.Result{}, appaction.ErrConflict
	}
	if errors.Is(err, todo_domain.ErrInvalid) {
		return appaction.Result{}, appaction.ErrArguments
	}
	if err != nil {
		return appaction.Result{}, err
	}
	id := strconv.FormatInt(t.ID, 10)
	return appaction.Result{Data: map[string]any{"id": id, "title": t.Title, "version": t.Version, "done": t.Done, "dueDate": t.DueDate, "href": "/todos?task=" + id}, Receipt: map[string]string{"id": id}}, nil
}

type taskChange struct {
	appaction.Versioned
	taskFields
	Title *string `json:"title,omitempty" preview:"true"`
}

// updateTask reuses the same partial-update contract as the task editor.
func (s *Service) updateTask(ctx context.Context, a appaction.Actor, q taskChange) (appaction.Result, error) {
	id, err := todo_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	input := q.taskInput()
	input.Title, input.Version = q.Title, q.Version
	task, err := s.SaveTask(ctx, a.UserID, id, input)
	return taskResult(task, err)
}

// taskDetails provides step IDs for later edits without storing private notes.
func (s *Service) taskDetails(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	id, err := todo_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	item, err := s.Task(ctx, a.UserID, id)
	return appaction.Result{Data: item, Receipt: map[string]string{"id": q.ID}}, err
}

type listChange struct {
	ID   string `json:"id,omitempty" preview:"true"`
	Name string `json:"name" preview:"true"`
}

// saveAgentList uses a missing ID only for new lists.
func (s *Service) saveAgentList(ctx context.Context, a appaction.Actor, q listChange) (appaction.Result, error) {
	var id int64
	if q.ID != "" {
		parsed, err := todo_domain.ParseID(q.ID)
		if err != nil {
			return appaction.Result{}, appaction.ErrArguments
		}
		id = parsed
	}
	item, err := s.SaveList(ctx, a.UserID, id, todo_req.ListRequest{Name: q.Name})
	return appaction.Changed(strconv.FormatInt(item.ID, 10), err)
}

type listTargets struct {
	IDs []string `json:"ids" preview:"true"`
}

// deleteLists preserves all tasks when detaching the deleted lists.
func (s *Service) deleteLists(ctx context.Context, a appaction.Actor, q listTargets) (appaction.Result, error) {
	items := make([]todo_req.BatchItemRequest, 0, len(q.IDs))
	for _, id := range q.IDs {
		items = append(items, todo_req.BatchItemRequest{ID: id})
	}
	return appaction.Affected(len(items), s.DeleteBatch(ctx, a.UserID, "lists", items))
}

type taskTargets struct {
	Items []todo_req.BatchItemRequest `json:"items" preview:"true"`
}

// removeBatch fixes the target resource at registration and keeps mutations atomic.
func (s *Service) removeBatch(resource string) func(context.Context, appaction.Actor, taskTargets) (appaction.Result, error) {
	return func(ctx context.Context, a appaction.Actor, q taskTargets) (appaction.Result, error) {
		return appaction.Affected(len(q.Items), s.DeleteBatch(ctx, a.UserID, resource, q.Items))
	}
}

type taskView struct {
	appaction.View
	Search string `json:"search,omitempty" preview:"true"`
}

// saveAgentView delegates view validation and version checks to the todo service.
func (s *Service) saveAgentView(ctx context.Context, a appaction.Actor, q taskView) (appaction.Result, error) {
	var id int64
	if q.ID != "" {
		parsed, err := todo_domain.ParseID(q.ID)
		if err != nil {
			return appaction.Result{}, appaction.ErrArguments
		}
		id = parsed
	}
	item, err := s.SaveView(ctx, a.UserID, id, todo_req.ViewRequest{Name: q.Name, Icon: q.Icon, Sort: q.Sort, SearchText: q.Search, FilterQuery: json.RawMessage(q.Filter), Version: q.Version})
	return appaction.Changed(strconv.FormatInt(item.ID, 10), err)
}

type priorityChanges struct {
	Priorities []todo_req.PriorityRequest `json:"priorities" preview:"true"`
}

// saveAgentPriorities updates all levels together and returns their current versions.
func (s *Service) saveAgentPriorities(ctx context.Context, a appaction.Actor, q priorityChanges) (appaction.Result, error) {
	rows, err := s.SavePriorities(ctx, a.UserID, todo_req.PrioritiesRequest{Priorities: q.Priorities})
	return appaction.Result{Data: rows, Receipt: map[string]int{"count": len(rows)}}, err
}

type taskFile struct {
	Attachment int `json:"attachment" preview:"true"`
}

// importTasks imports the attached snapshot without sending its records back to the model.
func (s *Service) importTasks(ctx context.Context, a appaction.Actor, q taskFile) (appaction.Result, error) {
	var input todo_req.ImportRequest
	if err := appaction.DecodeAttachment(ctx, a, q.Attachment, &input); err != nil {
		return appaction.Result{}, err
	}
	snapshot, err := s.Import(ctx, a.UserID, input)
	data := map[string]int{"totalTasks": len(snapshot.Tasks), "totalLists": len(snapshot.Lists)}
	return appaction.Result{Data: data, Receipt: data}, err
}
