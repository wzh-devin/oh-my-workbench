package logging

import (
	"bytes"
	"encoding/json"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"unicode"
)

const maxBodyBytes = 8 << 10
const redacted = "[REDACTED]"

var userinfo = regexp.MustCompile(`([a-zA-Z][a-zA-Z0-9+.-]*://)[^\s/@"'<>]+@`)
var secretText = regexp.MustCompile(`(?i)(password|passwd|token|secret|credential|api[_-]?key|access[_-]?key|authorization|cookie|x-amz-signature)(["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s&,;]+)`)
var authHeader = regexp.MustCompile(`(?i)\b(authorization|cookie|set-cookie)\s*:\s*[^\r\n]+`)
var bearer = regexp.MustCompile(`(?i)\bBearer\s+[a-z0-9._~+/=-]+`)

// SensitiveKey identifies credential fields that must never be treated as public values.
func SensitiveKey(name string) bool {
	name = strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, name)
	for _, part := range []string{"password", "passwd", "secret", "token", "authorization", "cookie", "credential", "privatekey", "encryptionkey", "accesskey", "apikey", "signature"} {
		if strings.Contains(name, part) {
			return true
		}
	}
	return name == "auth" || name == "p256dh" || name == "pwd"
}

// scrubText masks credential fragments and complete authentication headers.
func scrubText(value string) string {
	value = authHeader.ReplaceAllString(value, "${1}: "+redacted)
	value = userinfo.ReplaceAllString(value, "${1}"+redacted+"@")
	value = bearer.ReplaceAllString(value, "Bearer "+redacted)
	return secretText.ReplaceAllString(value, "${1}${2}"+redacted)
}

func decodeJSON(data []byte) (any, error) {
	var value any
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	err := decoder.Decode(&value)
	return value, err
}

// redact masks structured credential fields and embedded sensitive text before logging.
func redact(value any, depth int) any {
	if depth > 16 {
		return "[OMITTED: nesting limit]"
	}
	switch value := value.(type) {
	case map[string]any:
		for key, item := range value {
			if SensitiveKey(key) {
				value[key] = redacted
			} else {
				value[key] = redact(item, depth+1)
			}
		}
	case []any:
		for i := range value {
			value[i] = redact(value[i], depth+1)
		}
	case string:
		// Structured strings may contain a credential URL or a JSON-encoded value.
		if parsed, err := url.Parse(value); err == nil && parsed.Scheme != "" && parsed.Host != "" {
			if parsed.User != nil {
				parsed.User = url.User(redacted)
			}
			if parsed.RawQuery != "" {
				query := parsed.Query()
				for key := range query {
					if SensitiveKey(key) {
						query.Set(key, redacted)
					}
				}
				parsed.RawQuery = query.Encode()
			}
			return scrubText(parsed.String())
		}
		if json.Valid([]byte(value)) && (strings.HasPrefix(value, "{") || strings.HasPrefix(value, "[")) {
			if nested, err := decodeJSON([]byte(value)); err == nil {
				return redact(nested, depth+1)
			}
		}
		return scrubText(value)
	}
	return value
}

func queryValues(values url.Values) any {
	out := make(map[string]any, len(values))
	for key, values := range values {
		items := make([]any, len(values))
		for i, value := range values {
			items[i] = value
		}
		out[key] = items
	}
	return redact(out, 0)
}

// Application launch tokens use an installation ID and a base32 rand.Text suffix.
// Tools occasionally print the value without an environment key or Bearer prefix.
var launchToken = regexp.MustCompile(`[0-9]+\.[A-Z2-7]{26,}`)

// LogSanitizer masks configured values before general credential patterns can split a match.
func LogSanitizer(secrets map[string]string) func(string) string {
	values := make([]string, 0, len(secrets))
	for _, value := range secrets {
		if value != "" {
			values = append(values, value)
			// Drivers can print a decoded password separately or rewrite the connection host.
			if u, err := url.Parse(value); err == nil && u.User != nil {
				if password, ok := u.User.Password(); ok && password != "" {
					values = append(values, password, url.UserPassword("", password).String()[1:])
				}
			}
		}
	}
	// A short secret may be a prefix of a longer one.
	sort.Slice(values, func(i, j int) bool { return len(values[i]) > len(values[j]) })
	pairs := make([]string, 0, 2*len(values))
	for _, value := range values {
		pairs = append(pairs, value, redacted)
	}
	mask := strings.NewReplacer(pairs...)
	return func(message string) string {
		return scrubText(launchToken.ReplaceAllString(mask.Replace(message), redacted))
	}
}
