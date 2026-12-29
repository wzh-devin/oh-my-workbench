package repository

import "gorm.io/gorm"

// Store scopes durable repositories to the current transaction.
type Store struct {
	db           *gorm.DB
	Note         NoteRepository
	NoteNotebook NoteNotebookRepository
	NoteView     NoteViewRepository
	NoteRevision NoteRevisionRepository
}

// New constructs the repositories for one application database.
func New(db *gorm.DB) *Store {
	s := &Store{db: db}
	s.Note = NoteRepository{s}
	s.NoteNotebook = NoteNotebookRepository{s}
	s.NoteView = NoteViewRepository{s}
	s.NoteRevision = NoteRevisionRepository{s}
	return s
}
