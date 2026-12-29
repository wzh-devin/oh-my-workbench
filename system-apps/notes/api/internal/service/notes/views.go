package notes

import (
	"context"
	"strconv"
	"strings"
	"unicode/utf8"

	note_domain "github.com/devin/oh-my-workbench-notes/api/internal/domain/notes"
	note_req "github.com/devin/oh-my-workbench-notes/api/internal/domain/req/notes"
	note_resp "github.com/devin/oh-my-workbench-notes/api/internal/domain/resp/notes"
	"github.com/devin/oh-my-workbench-notes/api/internal/repository"
)

func viewInfo(v repository.NoteView) note_resp.SavedViewResponse {
	return note_resp.SavedViewResponse{BuiltinKey: v.BuiltinKey, ID: strconv.FormatInt(v.ID, 10), Name: v.Name, Icon: v.Icon, Scope: v.Scope, FilterQuery: v.FilterQuery, Sort: v.Sort, Version: v.Version}
}

func (s *Service) Views(ctx context.Context, user int64) ([]note_resp.SavedViewResponse, error) {
	records, err := s.repo.NoteView.Views(ctx, user)
	out := []note_resp.SavedViewResponse{}
	for _, v := range records {
		out = append(out, viewInfo(v))
	}
	return out, err
}

func (s *Service) SaveView(ctx context.Context, user int64, input note_req.SaveViewRequest) (note_resp.SavedViewResponse, error) {
	input.Name = strings.TrimSpace(input.Name)
	if !utf8.ValidString(input.Name) || utf8.RuneCountInString(input.Name) < 1 || utf8.RuneCountInString(input.Name) > 100 {
		return note_resp.SavedViewResponse{}, note_domain.ErrInvalid
	}
	if input.ID != "" {
		if _, err := note_domain.ParseID(input.ID); err != nil || input.Version < 1 {
			return note_resp.SavedViewResponse{}, note_domain.ErrInvalid
		}
	}
	if !map[string]bool{"file-text": true, "star": true, "lock": true, "trash": true, "book": true, "code": true, "tag": true}[input.Icon] || input.Scope != "all" || !map[string]bool{"updated": true, "created": true, "title": true}[input.Sort] {
		return note_resp.SavedViewResponse{}, note_domain.ErrInvalid
	}
	if len(input.FilterQuery) == 0 {
		return note_resp.SavedViewResponse{}, note_domain.ErrInvalid
	}
	if _, _, err := repository.NotesRuleSQL(input.FilterQuery); err != nil {
		return note_resp.SavedViewResponse{}, err
	}
	out, err := s.repo.NoteView.SaveView(ctx, user, input)
	return viewInfo(out), err
}

func (s *Service) DeleteView(ctx context.Context, user int64, target note_req.TargetRequest) error {
	if !targetsValid([]note_req.TargetRequest{target}) {
		return note_domain.ErrInvalid
	}
	return s.repo.NoteView.DeleteView(ctx, user, target)
}
