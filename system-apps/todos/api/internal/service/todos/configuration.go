package todos

import (
	"context"
	"strings"
	"time"

	todo_req "github.com/devin/oh-my-workbench-todos/api/internal/domain/req/todos"
	todo_resp "github.com/devin/oh-my-workbench-todos/api/internal/domain/resp/todos"
	todo_domain "github.com/devin/oh-my-workbench-todos/api/internal/domain/todos"
	"github.com/devin/oh-my-workbench-todos/api/internal/repository"
	"github.com/devin/oh-my-workbench-todos/api/internal/shared/idgen"
)

func (s *Service) ensureConfiguration(r *repository.Store, userID int64) error {
	history, err := r.TodoView.HasViewHistory(userID)
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	if !history {
		for _, seed := range defaultViews {
			key := seed.key
			view := repository.TodoView{TodoRecord: repository.TodoRecord{ID: idgen.Next(), UserID: userID, CreatedAt: now, UpdatedAt: now}, BuiltinKey: &key, Name: seed.name, Icon: seed.icon, FilterQuery: []byte(seed.rule), Sort: "due", Version: 1}
			if err := r.TodoView.SaveView(&view); err != nil {
				return err
			}
		}
	}
	priorities, err := r.TodoPriority.Priorities(userID)
	if err != nil {
		return err
	}
	existing := map[int]bool{}
	for _, p := range priorities {
		existing[p.Value] = true
	}
	for i, seed := range []struct{ name, color string }{{"P1 紧急", "red"}, {"P2 高", "amber"}, {"P3 普通", "blue"}, {"无优先级", "gray"}} {
		if existing[i+1] {
			continue
		}
		priority := repository.TodoPriority{TodoRecord: repository.TodoRecord{ID: idgen.Next(), UserID: userID, CreatedAt: now, UpdatedAt: now}, Value: i + 1, Name: seed.name, Color: seed.color, Position: i, Version: 1}
		if err := r.TodoPriority.SavePriority(&priority); err != nil {
			return err
		}
	}
	return nil
}

// SaveView validates the full filter and verifies list ownership before persistence.
func (s *Service) SaveView(ctx context.Context, userID, id int64, input todo_req.ViewRequest) (todo_resp.ViewResponse, error) {
	var result todo_resp.ViewResponse
	name, err := todo_domain.NormalizeName(input.Name)
	if err != nil {
		return result, err
	}
	if !viewIcons[input.Icon] || !todo_domain.ValidText(input.SearchText, 0, 200) || (input.Sort != "due" && input.Sort != "priority" && input.Sort != "newest") {
		return result, todo_domain.ErrInvalid
	}
	filter, err := repository.CompileTodoFilter(input.FilterQuery, time.Now())
	if err != nil {
		return result, err
	}
	err = s.repo.Todo.Write(ctx, userID, func(r *repository.Store) error {
		if err := s.ensureConfiguration(r, userID); err != nil {
			return err
		}
		now := time.Now().UTC()
		view := repository.TodoView{TodoRecord: repository.TodoRecord{ID: idgen.Next(), UserID: userID, CreatedAt: now, UpdatedAt: now}}
		if id != 0 {
			var err error
			view, err = r.TodoView.FindView(userID, id)
			if err != nil {
				return err
			}
			if input.Version != view.Version {
				return todo_domain.ErrConflict
			}
		} else {
			count, err := r.TodoView.ViewCount(userID)
			if err != nil {
				return err
			}
			if count >= 100 {
				return todo_domain.ErrViewLimit
			}
		}
		if err := r.TodoView.ViewNameAvailable(userID, id, name); err != nil {
			return err
		}
		owned, err := r.TodoList.OwnedLists(userID, filter.ListIDs)
		if err != nil {
			return err
		}
		if len(owned) != len(filter.ListIDs) {
			return todo_domain.ErrRule
		}
		view.Name = name
		view.Icon = input.Icon
		view.FilterQuery = input.FilterQuery
		view.SearchText = strings.TrimSpace(input.SearchText)
		view.Sort = input.Sort
		view.UpdatedAt = now
		view.Version++
		if err := r.TodoView.SaveView(&view); err != nil {
			return err
		}
		result = repository.TodoViewInfo(view)
		return nil
	})
	return result, err
}

func (s *Service) DeleteView(ctx context.Context, userID, id int64, version int) error {
	return s.repo.Todo.Write(ctx, userID, func(r *repository.Store) error {
		view, err := r.TodoView.FindView(userID, id)
		if err != nil {
			return err
		}
		if view.Version != version {
			return todo_domain.ErrConflict
		}
		count, err := r.TodoView.ViewCount(userID)
		if err != nil {
			return err
		}
		if count <= 1 {
			return todo_domain.ErrLastView
		}
		return r.TodoView.DeleteView(userID, id, time.Now().UTC())
	})
}

func (s *Service) SavePriorities(ctx context.Context, userID int64, input todo_req.PrioritiesRequest) ([]todo_resp.PriorityResponse, error) {
	result := []todo_resp.PriorityResponse{}
	if len(input.Priorities) != 4 {
		return result, todo_domain.ErrInvalid
	}
	seen := map[int]bool{}
	names := map[string]bool{}
	for i := range input.Priorities {
		p := &input.Priorities[i]
		p.Name = strings.TrimSpace(p.Name)
		color, validColor := todo_domain.NormalizePriorityColor(p.Color)
		if p.Value < 1 || p.Value > 4 || seen[p.Value] || names[p.Name] || !todo_domain.ValidText(p.Name, 1, 24) || !validColor || p.Version < 1 {
			return result, todo_domain.ErrInvalid
		}
		p.Color = color
		seen[p.Value] = true
		names[p.Name] = true
	}
	err := s.repo.Todo.Write(ctx, userID, func(r *repository.Store) error {
		if err := s.ensureConfiguration(r, userID); err != nil {
			return err
		}
		priorities, err := r.TodoPriority.Priorities(userID)
		if err != nil {
			return err
		}
		byValue := map[int]repository.TodoPriority{}
		for _, p := range priorities {
			byValue[p.Value] = p
		}
		for position, p := range input.Priorities {
			saved, ok := byValue[p.Value]
			if !ok || saved.Version != p.Version {
				return todo_domain.ErrConflict
			}
			saved.Name = p.Name
			saved.Color = p.Color
			saved.Position = position
			saved.Version++
			saved.UpdatedAt = time.Now().UTC()
			if err := r.TodoPriority.SavePriority(&saved); err != nil {
				return err
			}
			result = append(result, repository.TodoPriorityInfo(saved))
		}
		return nil
	})
	return result, err
}
