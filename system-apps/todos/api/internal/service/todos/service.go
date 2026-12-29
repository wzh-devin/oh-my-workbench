package todos

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	todo_dto "github.com/devin/oh-my-workbench-todos/api/internal/domain/dto/todos"
	todo_req "github.com/devin/oh-my-workbench-todos/api/internal/domain/req/todos"
	todo_resp "github.com/devin/oh-my-workbench-todos/api/internal/domain/resp/todos"
	todo_domain "github.com/devin/oh-my-workbench-todos/api/internal/domain/todos"
	"github.com/devin/oh-my-workbench-todos/api/internal/repository"
	"github.com/devin/oh-my-workbench-todos/api/internal/shared/idgen"
)

type Service struct {
	repo *repository.Store
}

// NewService binds task persistence for one workspace.
func NewService(repo *repository.Store) *Service { return &Service{repo: repo} }

func (s *Service) Snapshot(ctx context.Context, userID int64) (todo_resp.SnapshotResponse, error) {
	snapshot, err := s.repo.Todo.Snapshot(ctx, userID)
	if err != nil {
		return snapshot, err
	}
	if len(snapshot.Views) > 0 && len(snapshot.Priorities) == 4 {
		return snapshot, nil
	}
	if err := s.repo.Todo.Write(ctx, userID, func(r *repository.Store) error { return s.ensureConfiguration(r, userID) }); err != nil {
		return todo_resp.SnapshotResponse{}, err
	}
	return s.repo.Todo.Snapshot(ctx, userID)
}

func (s *Service) SaveList(ctx context.Context, userID, id int64, input todo_req.ListRequest) (todo_resp.ListResponse, error) {
	var result todo_resp.ListResponse
	name, err := todo_domain.NormalizeName(input.Name)
	if err == nil && name == "收集箱" {
		err = todo_domain.ErrListName
	}
	if err != nil {
		return result, err
	}
	err = s.repo.Todo.Write(ctx, userID, func(r *repository.Store) error {
		now := time.Now().UTC()
		list := repository.TodoList{TodoRecord: repository.TodoRecord{ID: id, UserID: userID, CreatedAt: now, UpdatedAt: now}}
		if id != 0 {
			var err error
			list, err = r.TodoList.List(userID, id)
			if err != nil {
				return err
			}
		} else {
			list.ID = idgen.Next()
		}
		if err := r.TodoList.NameAvailable(userID, name, id); err != nil {
			return err
		}
		list.Name = name
		list.UpdatedAt = now
		if err := r.TodoList.SaveList(&list); err != nil {
			return err
		}
		result = repository.TodoListInfo(list)
		return nil
	})
	return result, err
}

func (s *Service) DeleteList(ctx context.Context, userID, id int64) (todo_resp.DeleteListResponse, error) {
	result := todo_resp.DeleteListResponse{ID: id, Tasks: []todo_resp.TaskResponse{}}
	err := s.repo.Todo.Write(ctx, userID, func(r *repository.Store) error {
		if _, err := r.TodoList.List(userID, id); err != nil {
			return err
		}
		moved, err := r.Todo.MoveTasksToInbox(userID, id, time.Now().UTC())
		if err != nil {
			return err
		}
		if err := r.TodoList.DeleteList(userID, id); err != nil {
			return err
		}
		result.Tasks = moved
		return nil
	})
	return result, err
}

// saveTask 合并当前版本并校验关联来源，在同一事务中保存任务和步骤。
func (s *Service) saveTask(r *repository.Store, userID, id int64, input todo_req.TaskRequest) (todo_resp.TaskResponse, error) {
	now := time.Now().UTC()
	task := repository.Todo{TodoRecord: repository.TodoRecord{ID: idgen.Next(), UserID: userID, CreatedAt: now, UpdatedAt: now}, Priority: 4, Tags: []string{}}
	steps := []repository.TodoStep{}
	if id != 0 {
		var err error
		task, steps, err = r.Todo.Task(userID, id)
		if err != nil {
			return todo_resp.TaskResponse{}, err
		}
		if input.Version != task.Version {
			return todo_resp.TaskResponse{}, todo_domain.ErrConflict
		}
	}
	if input.Title != nil {
		task.Title = strings.TrimSpace(*input.Title)
	}
	if input.Note != nil {
		task.Note = *input.Note
	}
	if input.Priority != nil {
		task.Priority = *input.Priority
	}
	if input.Done != nil {
		task.Done = *input.Done
	}
	if !todo_domain.ValidText(task.Title, 1, 200) || !todo_domain.ValidText(task.Note, 0, 2000) || task.Priority < 1 || task.Priority > 4 {
		return todo_resp.TaskResponse{}, todo_domain.ErrInvalid
	}
	if len(input.ListID) > 0 {
		task.ListID = nil
		if string(input.ListID) != "null" {
			var text string
			if json.Unmarshal(input.ListID, &text) != nil {
				return todo_resp.TaskResponse{}, todo_domain.ErrInvalid
			}
			listID, err := todo_domain.ParseID(text)
			if err != nil {
				return todo_resp.TaskResponse{}, err
			}
			task.ListID = &listID
		}
	}
	if task.ListID != nil {
		if _, err := r.TodoList.List(userID, *task.ListID); err != nil {
			return todo_resp.TaskResponse{}, err
		}
	}
	var err error
	task.DueDate, err = todo_domain.ParseDate(input.DueDate, task.DueDate)
	if err != nil {
		return todo_resp.TaskResponse{}, err
	}
	task.PlannedFor, err = todo_domain.ParseDate(input.PlannedFor, task.PlannedFor)
	if err != nil {
		return todo_resp.TaskResponse{}, err
	}
	if input.Tags != nil {
		if len(*input.Tags) > 10 {
			return todo_resp.TaskResponse{}, todo_domain.ErrInvalid
		}
		task.Tags = []string{}
		seen := map[string]bool{}
		for _, tag := range *input.Tags {
			tag = strings.TrimSpace(tag)
			if !todo_domain.ValidText(tag, 1, 24) {
				return todo_resp.TaskResponse{}, todo_domain.ErrInvalid
			}
			if !seen[tag] {
				task.Tags = append(task.Tags, tag)
				seen[tag] = true
			}
		}
	}
	if len(input.Source) > 0 {
		// 来源只在创建时确定；引用本身不作为读取邮件或其他用户数据的授权凭据。
		var source *todo_dto.Source
		if json.Unmarshal(input.Source, &source) != nil {
			return todo_resp.TaskResponse{}, todo_domain.ErrInvalid
		}
		if id != 0 {
			return todo_resp.TaskResponse{}, todo_domain.ErrInvalid
		}
		if source != nil {
			if source.Kind != "mail" || !todo_domain.ValidText(source.ID, 1, 512) || !todo_domain.ValidText(source.Label, 0, 200) {
				return todo_resp.TaskResponse{}, todo_domain.ErrInvalid
			}
			task.SourceKind = &source.Kind
			task.SourceRef = &source.ID
			task.SourceLabel = &source.Label
			existing, found, err := r.Todo.TaskBySource(userID, source.Kind, source.ID)
			if err != nil {
				return todo_resp.TaskResponse{}, err
			}
			if found {
				old, oldSteps, err := r.Todo.Task(userID, existing.ID)
				return repository.TodoInfo(old, oldSteps), err
			}
		}
	}
	if input.Steps != nil {
		if len(*input.Steps) > 50 {
			return todo_resp.TaskResponse{}, todo_domain.ErrInvalid
		}
		old := map[int64]repository.TodoStep{}
		for _, step := range steps {
			old[step.ID] = step
		}
		steps = []repository.TodoStep{}
		used := map[int64]bool{}
		for position, value := range *input.Steps {
			value.Title = strings.TrimSpace(value.Title)
			if !todo_domain.ValidText(value.Title, 1, 200) {
				return todo_resp.TaskResponse{}, todo_domain.ErrInvalid
			}
			step := repository.TodoStep{TodoRecord: repository.TodoRecord{ID: idgen.Next(), UserID: userID, CreatedAt: now, UpdatedAt: now}, TodoID: task.ID}
			if value.ID != "" {
				stepID, err := todo_domain.ParseID(value.ID)
				if err != nil {
					return todo_resp.TaskResponse{}, err
				}
				saved, ok := old[stepID]
				if !ok || used[stepID] {
					return todo_resp.TaskResponse{}, todo_domain.ErrInvalid
				}
				step = saved
				used[stepID] = true
			}
			step.Title = value.Title
			step.Done = value.Done
			step.Position = position
			step.UpdatedAt = now
			steps = append(steps, step)
		}
	}
	if task.Done {
		if task.CompletedAt == nil {
			task.CompletedAt = &now
		}
		for i := range steps {
			steps[i].Done = true
			steps[i].UpdatedAt = now
		}
	} else {
		task.CompletedAt = nil
	}
	task.UpdatedAt = now
	task.Version++
	if err := r.Todo.PersistTask(&task, steps); err != nil {
		return todo_resp.TaskResponse{}, err
	}
	return repository.TodoInfo(task, steps), nil
}

func (s *Service) SaveTask(ctx context.Context, userID, id int64, input todo_req.TaskRequest) (todo_resp.TaskResponse, error) {
	var result todo_resp.TaskResponse
	err := s.repo.Todo.Write(ctx, userID, func(r *repository.Store) error {
		var err error
		result, err = s.saveTask(r, userID, id, input)
		return err
	})
	return result, err
}

func (s *Service) DeleteTask(ctx context.Context, userID, id int64, version int) error {
	return s.repo.Todo.Write(ctx, userID, func(r *repository.Store) error {
		task, _, err := r.Todo.Task(userID, id)
		if err != nil {
			return err
		}
		if task.Version != version {
			return todo_domain.ErrConflict
		}
		return r.Todo.DeleteTask(userID, id)
	})
}
