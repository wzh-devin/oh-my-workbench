package mail

import (
	"context"
	"crypto/ecdh"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
	"golang.org/x/net/proxy"

	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
	mail_req "github.com/devin/oh-my-workbench-mail/api/internal/domain/req/mail"
	"github.com/devin/oh-my-workbench-mail/api/internal/platform/outbound"
	"github.com/devin/oh-my-workbench-mail/api/internal/repository"
)

func pushHostAllowed(host string) bool {
	return host == "fcm.googleapis.com" || host == "updates.push.services.mozilla.com" ||
		strings.HasSuffix(host, ".push.services.mozilla.com") || host == "web.push.apple.com" ||
		strings.HasSuffix(host, ".notify.windows.com")
}

// SubscribePush accepts subscriptions only for a configured push service.
func (s *Service) SubscribePush(ctx context.Context, userID int64, input mail_req.SubscribePushRequest) error {
	if s.options.VAPIDPublicKey == "" {
		return mail_domain.ErrPushDisabled
	}
	endpoint, err := url.Parse(input.Endpoint)
	if err != nil || endpoint.Scheme != "https" || endpoint.User != nil || endpoint.Fragment != "" || endpoint.Port() != "" && endpoint.Port() != "443" || len(input.Endpoint) > 4096 || !pushHostAllowed(endpoint.Hostname()) {
		return mail_domain.ErrInvalid
	}
	key, e1 := base64.RawURLEncoding.DecodeString(input.Keys.P256DH)
	auth, e2 := base64.RawURLEncoding.DecodeString(input.Keys.Auth)
	if e1 != nil || e2 != nil || len(auth) != 16 {
		return mail_domain.ErrInvalid
	}
	if _, err := ecdh.P256().NewPublicKey(key); err != nil {
		return mail_domain.ErrInvalid
	}
	return s.repository.PushSubscription.SaveSubscription(ctx, repository.PushSubscription{MailRecord: repository.MailRecord{UserID: userID}, Endpoint: input.Endpoint, PublicKey: input.Keys.P256DH, Auth: input.Keys.Auth})
}

type pushDialer struct{ proxy.ContextDialer }

// DialContext applies the same host and network restrictions to push delivery and connection tests.
func (d pushDialer) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil || !pushHostAllowed(host) || port != "443" {
		return nil, mail_domain.ErrInvalid
	}
	// Keep the approved provider name intact when several TLS destinations share port 443.
	if outbound.Routed(d.ContextDialer, address) {
		return d.ContextDialer.DialContext(ctx, network, address)
	}
	addresses, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil {
		return nil, err
	}
	var last error
	for _, address := range addresses {
		ip := address.IP
		if !ip.IsGlobalUnicast() || ip.IsPrivate() && ip.String() != os.Getenv("OMW_EGRESS_GATEWAY") {
			return nil, mail_domain.ErrInvalid
		}
		connectCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		conn, err := d.ContextDialer.DialContext(connectCtx, network, net.JoinHostPort(ip.String(), port))
		cancel()
		if err == nil {
			return conn, nil
		}
		last = err
	}
	if last == nil {
		last = mail_domain.ErrUnavailable
	}
	return nil, last
}

// newPushHTTPClient uses the approved push transport without following redirects.
func newPushHTTPClient(dialer proxy.ContextDialer) *http.Client {
	return &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{MaxIdleConns: 16, MaxIdleConnsPerHost: 4, IdleConnTimeout: 90 * time.Second, TLSHandshakeTimeout: 10 * time.Second,
			DialContext: pushDialer{dialer}.DialContext,
		}}
}

// deliverPush drains the durable outbox; retries reuse notification IDs to collapse duplicates.
func (s *Service) deliverPush(ctx context.Context) {
	subject := s.options.VAPIDSubject
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for ctx.Err() == nil {
		token := randomToken()
		d, err := s.repository.MailPushDelivery.ClaimDelivery(ctx, token)
		if err != nil || d == nil {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
			continue
		}
		if d.Status == "canceled" {
			continue
		}
		// Payloads contain no subject/body: an expired browser binding cannot expose mail content.
		payload, _ := json.Marshal(map[string]string{"id": fmt.Sprint(d.NotificationID), "title": "收到新邮件", "body": "打开工作台查看", "url": fmt.Sprintf("/?message=%d", d.MessageID)})
		client, sendErr := s.routes.Client(ctx, d.UserID, outbound.Push, newPushHTTPClient)
		var response *http.Response
		if sendErr == nil {
			response, sendErr = webpush.SendNotificationWithContext(ctx, payload, &webpush.Subscription{Endpoint: d.Endpoint, Keys: webpush.Keys{P256dh: d.PublicKey, Auth: d.Auth}}, &webpush.Options{
				HTTPClient: client, Subscriber: subject, VAPIDPublicKey: s.options.VAPIDPublicKey, VAPIDPrivateKey: s.options.VAPIDPrivateKey, TTL: 3600, Urgency: webpush.UrgencyHigh,
			})
		}
		status := 0
		if response != nil {
			status = response.StatusCode
			_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
			_ = response.Body.Close()
		}
		if err := s.repository.MailPushDelivery.FinishDelivery(ctx, *d, token, status, sendErr); err != nil && ctx.Err() == nil {
			time.Sleep(100 * time.Millisecond)
		}
	}
}
