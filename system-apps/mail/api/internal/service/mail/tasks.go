package mail

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

// CreateTask delegates one explicit gesture to the granted installation. Never retry an ambiguous write.
func (s *Service) CreateTask(ctx context.Context, user, id int64) error {
	url, token := os.Getenv("OMW_ACTION_URL"), os.Getenv("OMW_APP_TOKEN")
	if url == "" || token == "" {
		return mail_domain.ErrDisabled
	}
	msg, err := s.repository.MailMessage.Message(ctx, user, id)
	if err != nil {
		return err
	}
	title := []rune(strings.TrimSpace(msg.Subject))
	if len(title) == 0 {
		title = []rune("邮件待办")
	}
	requestID := rand.Text()
	body, err := json.Marshal(map[string]any{"appId": "todos", "mode": "todo.create", "requestId": requestID, "input": map[string]string{"title": string(title[:min(200, len(title))]), "sourceMailId": strconv.FormatInt(id, 10)}})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	client := http.Client{Timeout: 20 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	var reply struct {
		RequestID string
		Result    struct{ ID string }
	}
	if resp.StatusCode != 200 || json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(&reply) != nil || reply.RequestID != requestID || reply.Result.ID == "" {
		return mail_domain.ErrUnavailable
	}
	return nil
}
