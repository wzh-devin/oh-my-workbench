package repository

import "context"

type Attachment struct {
	ID         int64
	NoteID     int64
	Name       string
	KeyID      string
	Ciphertext []byte
}

// SaveAttachment stores a sealed file under a durable parent. Purging the note also removes its files.
func (r *NoteRepository) SaveAttachment(ctx context.Context, a Attachment) error {
	return r.db.WithContext(ctx).Table("note_attachment").Create(&a).Error
}

// Attachment returns only a file belonging to the requested note.
func (r *NoteRepository) Attachment(ctx context.Context, note, id int64) (Attachment, error) {
	var a Attachment
	err := r.db.WithContext(ctx).Table("note_attachment").Where("id=? AND note_id=?", id, note).Take(&a).Error
	return a, notesMissing(err)
}
