package notes

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/net/html"

	note_domain "github.com/devin/oh-my-workbench/api/internal/domain/notes"
)

const (
	linkPreviewTimeout   = 5 * time.Second
	linkPreviewMaxBytes  = 512 << 10
	linkPreviewMaxRedirs = 3
)

// LinkPreviewInput 描述链接预览解析请求。
type LinkPreviewInput struct {
	URL string `json:"url" binding:"required,max=2048"`
}

// LinkPreviewView 描述网页链接的标题、摘要与站点图标元数据。
type LinkPreviewView struct {
	URL         string `json:"url"`
	Title       string `json:"title"`
	Description string `json:"description"`
	SiteName    string `json:"siteName"`
	Icon        string `json:"icon"`
	Image       string `json:"image"`
}

// LinkPreview 抓取公开网页的基础元数据；抓取失败或非 HTML 时安全回退为域名信息。
func (s *Service) LinkPreview(ctx context.Context, rawURL string) (LinkPreviewView, error) {
	parsed, err := parsePublicHTTPURL(rawURL)
	if err != nil {
		return LinkPreviewView{}, note_domain.ErrInvalid
	}

	fallback := fallbackLinkPreview(parsed)
	if isBlockedHost(parsed.Hostname()) {
		return fallback, nil
	}

	fetchCtx, cancel := context.WithTimeout(ctx, linkPreviewTimeout)
	defer cancel()

	client := &http.Client{
		Timeout: linkPreviewTimeout,
		Transport: &http.Transport{
			DialContext: safePublicDialContext,
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= linkPreviewMaxRedirs {
				return errors.New("too many redirects")
			}
			if _, err := parsePublicHTTPURL(req.URL.String()); err != nil || isBlockedHost(req.URL.Hostname()) {
				return errors.New("blocked redirect")
			}
			return nil
		},
	}

	req, err := http.NewRequestWithContext(fetchCtx, http.MethodGet, parsed.String(), nil)
	if err != nil {
		return fallback, nil
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; OhMyWorkbenchLinkPreview/1.0)")
	req.Header.Set("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")

	resp, err := client.Do(req)
	if err != nil {
		return fallback, nil
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 400 {
		return fallback, nil
	}
	contentType := strings.ToLower(resp.Header.Get("Content-Type"))
	if contentType != "" && !strings.Contains(contentType, "text/html") && !strings.Contains(contentType, "application/xhtml") {
		return fallback, nil
	}

	finalURL := resp.Request.URL
	if finalURL == nil {
		finalURL = parsed
	}
	meta := parseHTMLHeadMetadata(io.LimitReader(resp.Body, linkPreviewMaxBytes), finalURL)
	if meta.Title == "" {
		meta.Title = fallback.Title
	}
	if meta.SiteName == "" {
		meta.SiteName = finalURL.Hostname()
	}
	if meta.Icon == "" {
		meta.Icon = defaultFaviconURL(finalURL)
	}
	meta.URL = parsed.String()
	return meta, nil
}

func parsePublicHTTPURL(raw string) (*url.URL, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > 2048 {
		return nil, errors.New("invalid url")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Host == "" {
		return nil, errors.New("invalid url")
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return nil, errors.New("unsupported scheme")
	}
	return parsed, nil
}

func fallbackLinkPreview(parsed *url.URL) LinkPreviewView {
	host := parsed.Hostname()
	return LinkPreviewView{
		URL:      parsed.String(),
		Title:    host,
		SiteName: host,
		Icon:     defaultFaviconURL(parsed),
	}
}

func defaultFaviconURL(parsed *url.URL) string {
	if parsed == nil || parsed.Host == "" {
		return ""
	}
	return parsed.Scheme + "://" + parsed.Host + "/favicon.ico"
}

func isBlockedHost(host string) bool {
	lower := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(host), "."))
	if lower == "" || lower == "localhost" || strings.HasSuffix(lower, ".localhost") || lower == "metadata.google.internal" {
		return true
	}
	if addr, err := netip.ParseAddr(lower); err == nil {
		return !isPublicAddr(addr)
	}
	return false
}

func isPublicAddr(addr netip.Addr) bool {
	addr = addr.Unmap()
	return addr.IsValid() &&
		!addr.IsLoopback() &&
		!addr.IsPrivate() &&
		!addr.IsLinkLocalUnicast() &&
		!addr.IsLinkLocalMulticast() &&
		!addr.IsMulticast() &&
		!addr.IsUnspecified()
}

// safePublicDialContext 在建立网络连接前解析 IP 并拒绝内网与回环地址，防止 SSRF。
func safePublicDialContext(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	if isBlockedHost(host) {
		return nil, errors.New("blocked host")
	}
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil || len(ips) == 0 {
		return nil, errors.New("dns lookup failed")
	}
	dialer := &net.Dialer{Timeout: linkPreviewTimeout}
	for _, ip := range ips {
		if !isPublicAddr(ip) {
			return nil, errors.New("blocked ip")
		}
	}
	return dialer.DialContext(ctx, network, net.JoinHostPort(ips[0].String(), port))
}

func parseHTMLHeadMetadata(r io.Reader, base *url.URL) LinkPreviewView {
	var out LinkPreviewView
	var titleText, ogTitle, description, ogDesc string
	inTitle := false

	tokenizer := html.NewTokenizer(r)
	for {
		tt := tokenizer.Next()
		switch tt {
		case html.ErrorToken:
			goto done
		case html.StartTagToken, html.SelfClosingTagToken:
			nameBytes, hasAttr := tokenizer.TagName()
			tag := strings.ToLower(string(nameBytes))
			if tag == "body" {
				goto done
			}
			if tag == "title" {
				inTitle = true
				continue
			}
			if !hasAttr {
				continue
			}
			attrs := readTagAttrs(tokenizer)
			switch tag {
			case "meta":
				prop := strings.ToLower(attrs["property"])
				name := strings.ToLower(attrs["name"])
				content := normalizeMetaText(attrs["content"], 240)
				if content == "" {
					continue
				}
				switch {
				case prop == "og:title" && ogTitle == "":
					ogTitle = normalizeMetaText(content, 160)
				case prop == "og:description" && ogDesc == "":
					ogDesc = content
				case name == "description" && description == "":
					description = content
				case prop == "og:site_name" && out.SiteName == "":
					out.SiteName = normalizeMetaText(content, 80)
				case prop == "og:image" && out.Image == "":
					out.Image = resolveHTTPAssetURL(base, attrs["content"])
				}
			case "link":
				rel := strings.ToLower(attrs["rel"])
				if out.Icon == "" && (rel == "icon" || rel == "shortcut icon" || strings.Contains(rel, "apple-touch-icon")) {
					out.Icon = resolveHTTPAssetURL(base, attrs["href"])
				}
			}
		case html.TextToken:
			if inTitle && titleText == "" {
				titleText = normalizeMetaText(string(tokenizer.Text()), 160)
			}
		case html.EndTagToken:
			nameBytes, _ := tokenizer.TagName()
			tag := strings.ToLower(string(nameBytes))
			if tag == "title" {
				inTitle = false
			}
			if tag == "head" {
				goto done
			}
		}
	}

done:
	if ogTitle != "" {
		out.Title = ogTitle
	} else {
		out.Title = titleText
	}
	if ogDesc != "" {
		out.Description = ogDesc
	} else {
		out.Description = description
	}
	return out
}

func readTagAttrs(t *html.Tokenizer) map[string]string {
	attrs := make(map[string]string, 4)
	for {
		key, val, more := t.TagAttr()
		if len(key) > 0 {
			attrs[strings.ToLower(string(key))] = string(val)
		}
		if !more {
			break
		}
	}
	return attrs
}

func resolveHTTPAssetURL(base *url.URL, raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || base == nil {
		return ""
	}
	ref, err := url.Parse(trimmed)
	if err != nil {
		return ""
	}
	resolved := base.ResolveReference(ref)
	scheme := strings.ToLower(resolved.Scheme)
	if scheme != "http" && scheme != "https" || resolved.Host == "" {
		return ""
	}
	return resolved.String()
}

func normalizeMetaText(value string, maxRunes int) string {
	cleaned := strings.Join(strings.Fields(strings.TrimSpace(value)), " ")
	if utf8.RuneCountInString(cleaned) <= maxRunes {
		return cleaned
	}
	runes := []rune(cleaned)
	return string(runes[:maxRunes])
}
