package notes

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	note_domain "github.com/devin/oh-my-workbench-notes/api/internal/domain/notes"
	note_req "github.com/devin/oh-my-workbench-notes/api/internal/domain/req/notes"
	note_resp "github.com/devin/oh-my-workbench-notes/api/internal/domain/resp/notes"
	"github.com/devin/oh-my-workbench-notes/api/internal/repository"
	"github.com/devin/oh-my-workbench-notes/api/internal/shared/idgen"
)

type Service struct {
	repo   *repository.Store
	keys   *keyring
	grants accessState
}

// WithStore binds a private operation to its replay transaction without sharing browser credentials.
func (s *Service) WithStore(repo *repository.Store) *Service {
	return &Service{repo: repo, keys: s.keys}
}

// Notebooks lists the current workspace notebooks.
func (s *Service) Notebooks(ctx context.Context, user int64) ([]note_resp.NotebookResponse, error) {
	records, err := s.repo.NoteNotebook.Notebooks(ctx, user)
	out := []note_resp.NotebookResponse{}
	for _, book := range records {
		out = append(out, notebookInfo(book))
	}
	return out, err
}

// SaveNotebook validates and writes a notebook name.
func (s *Service) SaveNotebook(ctx context.Context, user int64, target note_req.TargetRequest, name string) (note_resp.NotebookResponse, error) {
	name = strings.TrimSpace(name)
	if !utf8.ValidString(name) || utf8.RuneCountInString(name) < 1 || utf8.RuneCountInString(name) > 80 {
		return note_resp.NotebookResponse{}, note_domain.ErrInvalid
	}
	var id int64
	var err error
	if target.ID != "" {
		id, err = note_domain.ParseID(target.ID)
		if err != nil || target.Version < 1 {
			return note_resp.NotebookResponse{}, note_domain.ErrInvalid
		}
	}
	book, err := s.repo.NoteNotebook.SaveNotebook(ctx, user, id, target.Version, name)
	return notebookInfo(book), err
}

// notebookInfo maps a stored notebook to its response, including its own lock.
func notebookInfo(book repository.NoteNotebook) note_resp.NotebookResponse {
	return note_resp.NotebookResponse{ID: strconv.FormatInt(book.ID, 10), Name: book.Name, RequiresUnlock: book.RequiresUnlock, Version: book.Version}
}

// LockNotebook 切换笔记本锁：加锁立即生效；解除会让其中笔记失去继承的保护，须当前访问上下文已通过验证。
func (s *Service) LockNotebook(ctx context.Context, user int64, session string, input note_req.LockNotebookRequest) (note_resp.NotebookResponse, error) {
	id, err := note_domain.ParseID(input.ID)
	if err != nil || input.Version < 1 {
		return note_resp.NotebookResponse{}, note_domain.ErrInvalid
	}
	if !input.RequiresUnlock && !s.grants.active(session) {
		return note_resp.NotebookResponse{}, note_domain.ErrLocked
	}
	book, err := s.repo.NoteNotebook.LockNotebook(ctx, user, id, input.Version, input.RequiresUnlock)
	return notebookInfo(book), err
}

func targetsValid(targets []note_req.TargetRequest) bool {
	if len(targets) == 0 || len(targets) > 100 {
		return false
	}
	seen := map[string]bool{}
	for _, target := range targets {
		if _, err := note_domain.ParseID(target.ID); err != nil || target.Version < 1 || seen[target.ID] {
			return false
		}
		seen[target.ID] = true
	}
	return true
}

// DeleteNotebooks deletes notebooks with their expected versions.
func (s *Service) DeleteNotebooks(ctx context.Context, user int64, targets []note_req.TargetRequest) error {
	if !targetsValid(targets) {
		return note_domain.ErrInvalid
	}
	return s.repo.NoteNotebook.DeleteNotebooks(ctx, user, targets)
}

// Page resolves the requested view without decrypting bodies.
func (s *Service) Page(ctx context.Context, user int64, q note_req.NotePageRequest) (note_resp.NotePageResponse, error) {
	if q.PageNum < 1 || q.PageNum > 100000 || q.PageSize < 1 || q.PageSize > 100 || !utf8.ValidString(q.Search) || utf8.RuneCountInString(q.Search) > 200 {
		return note_resp.NotePageResponse{}, note_domain.ErrInvalid
	}
	if q.Scope != "all" && q.Scope != "favorite" && q.Scope != "locked" && q.Scope != "trash" {
		return note_resp.NotePageResponse{}, note_domain.ErrInvalid
	}
	if q.NotebookID != "" && q.NotebookID != "unfiled" {
		if _, err := note_domain.ParseID(q.NotebookID); err != nil {
			return note_resp.NotePageResponse{}, err
		}
	}
	if q.ViewID != "" {
		if _, err := note_domain.ParseID(q.ViewID); err != nil {
			return note_resp.NotePageResponse{}, err
		}
		view, err := s.repo.NoteView.FindView(ctx, user, q.ViewID)
		if err != nil {
			return note_resp.NotePageResponse{}, err
		}
		q.Scope = view.Scope
		q.SavedRule = view.FilterQuery
		q.Sort = view.Sort
	}
	if q.Sort != "" && q.Sort != "updated" && q.Sort != "created" && q.Sort != "title" {
		return note_resp.NotePageResponse{}, note_domain.ErrInvalid
	}
	return s.repo.Note.Page(ctx, user, q)
}

// access checks both direct and inherited locks.
func (s *Service) access(ctx context.Context, user, id int64, session string) (repository.Note, error) {
	note, err := s.repo.Note.Note(ctx, user, id)
	if err != nil {
		return note, err
	}
	if note.Locked() && !s.grants.active(session) {
		return note, note_domain.ErrLocked
	}
	return note, nil
}

// Metadata determines the unlock flow without decrypting or exposing a note body.
func (s *Service) Metadata(ctx context.Context, user, id int64) (note_resp.NoteResponse, error) {
	note, err := s.repo.Note.Metadata(ctx, user, id)
	return repository.NoteInfo(note), err
}

// Detail validates the editor lease before releasing protected text and its media.
func (s *Service) Detail(ctx context.Context, user, id int64, session string) (note_resp.NoteResponse, error) {
	note, err := s.access(ctx, user, id, session)
	if err != nil {
		return note_resp.NoteResponse{}, err
	}
	markdown, err := s.keys.decrypt(user, id, note.KeyID, note.BodyCiphertext)
	out := repository.NoteInfo(note)
	if note.Locked() {
		until, e := s.grants.allowMedia(session, id)
		if e != nil {
			return note_resp.NoteResponse{}, e
		}
		out.UnlockedUntil = &until
	}
	if err == nil {
		out.Markdown = &markdown
	}
	return out, err
}

func validate(input *note_req.SaveNoteRequest) error {
	input.Title = strings.TrimSpace(input.Title)
	if input.Title == "" {
		input.Title = "未命名笔记"
	}
	if !utf8.ValidString(input.Title) || utf8.RuneCountInString(input.Title) > 200 || !utf8.ValidString(input.Markdown) || len(input.Markdown) > note_domain.MaxBody || len(input.Tags) > 10 {
		return note_domain.ErrInvalid
	}
	tags := []string{}
	seen := map[string]bool{}
	for _, tag := range input.Tags {
		tag = strings.TrimSpace(tag)
		if tag == "" || !utf8.ValidString(tag) || utf8.RuneCountInString(tag) > 24 {
			return note_domain.ErrInvalid
		}
		if !seen[tag] {
			seen[tag] = true
			tags = append(tags, tag)
		}
	}
	input.Tags = tags
	return nil
}

// Save encrypts the edit before committing it with its expected revision.
func (s *Service) Save(ctx context.Context, user int64, session string, input note_req.SaveNoteRequest, force bool) (note_resp.NoteResponse, error) {
	if err := validate(&input); err != nil {
		return note_resp.NoteResponse{}, err
	}
	var note repository.Note
	var err error
	if input.ID == "" {
		if len(input.RequestID) < 16 || len(input.RequestID) > 80 || strings.ContainsAny(input.RequestID, " \r\n\t") {
			return note_resp.NoteResponse{}, note_domain.ErrInvalid
		}
		existing, e := s.repo.Note.Request(ctx, user, input.RequestID)
		if e == nil {
			// Idempotent creation returns metadata only, even after a later edit or trash operation.
			return repository.NoteInfo(existing), nil
		}
		if !errors.Is(e, note_domain.ErrNotFound) {
			return note_resp.NoteResponse{}, e
		}
		note = repository.Note{NoteRecord: repository.NoteRecord{ID: idgen.Next(), UserID: user}, CreateRequestID: input.RequestID}
		input.Version = 0
	} else {
		id, e := note_domain.ParseID(input.ID)
		if e != nil || input.Version < 1 {
			return note_resp.NoteResponse{}, note_domain.ErrInvalid
		}
		note, err = s.access(ctx, user, id, session)
		if err != nil {
			return note_resp.NoteResponse{}, err
		}
		if note.DeletedAt != nil {
			return note_resp.NoteResponse{}, note_domain.ErrNotFound
		}
	}
	note.NotebookID = nil
	if input.NotebookID != nil {
		id, e := note_domain.ParseID(*input.NotebookID)
		if e != nil {
			return note_resp.NoteResponse{}, e
		}
		note.NotebookID = &id
	}
	note.DiaryDate = nil
	if input.DiaryDate != nil {
		date, e := time.Parse(time.DateOnly, *input.DiaryDate)
		if e != nil {
			return note_resp.NoteResponse{}, note_domain.ErrInvalid
		}
		note.DiaryDate = &date
	}
	note.Title = input.Title
	note.Tags = input.Tags
	note.RequiresUnlock = input.RequiresUnlock
	note.Favorite = input.Favorite
	note.BodyCiphertext, note.KeyID, err = s.keys.encrypt(user, note.ID, input.Markdown)
	if err != nil {
		return note_resp.NoteResponse{}, err
	}
	saved, err := s.repo.Note.Save(ctx, note, input.Version, force, s.grants.active(session))
	return repository.NoteInfo(saved), err
}

// Batch applies the current editor privileges to a single atomic mutation.
func (s *Service) Batch(ctx context.Context, user int64, session string, targets []note_req.TargetRequest, action string) error {
	if !targetsValid(targets) {
		return note_domain.ErrInvalid
	}
	return s.repo.Note.Batch(ctx, user, targets, action, s.grants.active(session))
}

// Revisions verifies the parent before listing history.
func (s *Service) Revisions(ctx context.Context, user, id int64, session string) ([]note_resp.RevisionResponse, error) {
	if _, err := s.access(ctx, user, id, session); err != nil {
		return nil, err
	}
	records, err := s.repo.NoteRevision.Revisions(ctx, user, id)
	out := []note_resp.RevisionResponse{}
	for _, record := range records {
		out = append(out, note_resp.RevisionResponse{ID: strconv.FormatInt(record.ID, 10), NoteVersion: record.NoteVersion, CreatedAt: record.CreatedAt})
	}
	return out, err
}

// Revision decrypts one authorized checkpoint.
func (s *Service) Revision(ctx context.Context, user, noteID, id int64, session string) (note_resp.RevisionResponse, error) {
	if _, err := s.access(ctx, user, noteID, session); err != nil {
		return note_resp.RevisionResponse{}, err
	}
	record, err := s.repo.NoteRevision.Revision(ctx, user, noteID, id)
	if err != nil {
		return note_resp.RevisionResponse{}, err
	}
	markdown, err := s.keys.decrypt(user, noteID, record.KeyID, record.BodyCiphertext)
	out := note_resp.RevisionResponse{ID: strconv.FormatInt(record.ID, 10), NoteVersion: record.NoteVersion, CreatedAt: record.CreatedAt}
	if err == nil {
		out.Markdown = &markdown
	}
	return out, err
}

func (s *Service) RestoreRevision(ctx context.Context, user, noteID, id int64, session string, version int) (note_resp.NoteResponse, error) {
	current, err := s.Detail(ctx, user, noteID, session)
	if err != nil {
		return note_resp.NoteResponse{}, err
	}
	revision, err := s.Revision(ctx, user, noteID, id, session)
	if err != nil {
		return note_resp.NoteResponse{}, err
	}
	return s.Save(ctx, user, session, note_req.SaveNoteRequest{ID: current.ID, Version: version, NotebookID: current.NotebookID, Title: current.Title, Tags: current.Tags, Markdown: *revision.Markdown, RequiresUnlock: current.RequiresUnlock, Favorite: current.Favorite, DiaryDate: current.DiaryDate}, true)
}

// Lock immediately revokes the editor and its media access.
func (s *Service) Lock(session string) {
	s.grants.mu.Lock()
	defer s.grants.mu.Unlock()
	delete(s.grants.entries, session)
	s.grants.challenges.Cancel(session)
}
