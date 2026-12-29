package validation

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

func ValidText(value string, max int) bool {
	return strings.TrimSpace(value) != "" && utf8.RuneCountInString(value) <= max &&
		!strings.ContainsFunc(value, unicode.IsControl)
}
