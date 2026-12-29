package notes

import (
	"context"

	domain "github.com/devin/oh-my-workbench-notes/api/internal/domain/notes"
	"github.com/devin/oh-my-workbench-notes/api/internal/repository"
	"github.com/devin/oh-my-workbench-notes/api/internal/shared/idgen"
)

// UploadAttachment authorizes the parent before storing bytes. Negative IDs separate media AAD from note AAD.
func (s *Service) UploadAttachment(ctx context.Context, user, id int64, session, name string, data []byte) (int64, error) {
	note, err := s.access(ctx, user, id, session)
	if err != nil {
		return 0, err
	}
	if note.DeletedAt != nil {
		return 0, domain.ErrConflict
	}
	if note.Locked() {
		if _, err = s.grants.allowMedia(session, id); err != nil {
			return 0, err
		}
	}
	file := repository.Attachment{ID: idgen.Next(), NoteID: id, Name: name}
	file.Ciphertext, file.KeyID, err = s.keys.encrypt(user, -file.ID, string(data))
	if err != nil {
		return 0, err
	}
	if err = s.repo.Note.SaveAttachment(ctx, file); err != nil {
		return 0, err
	}

	return file.ID, nil
}

// OpenAttachment rechecks inherited locks for every image or download, including previously copied references.
func (s *Service) OpenAttachment(ctx context.Context, user, noteID, id int64, sid string) (string, []byte, error) {
	note, err := s.repo.Note.Metadata(ctx, user, noteID)
	if err != nil {
		return "", nil, err
	}
	if note.Locked() && !s.grants.mediaAllowed(sid, noteID) {
		return "", nil, domain.ErrLocked
	}
	file, err := s.repo.Note.Attachment(ctx, noteID, id)
	if err != nil {
		return "", nil, err
	}
	data, err := s.keys.decrypt(user, -id, file.KeyID, file.Ciphertext)
	return file.Name, []byte(data), err
}
