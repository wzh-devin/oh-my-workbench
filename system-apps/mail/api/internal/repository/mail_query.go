package repository

import (
	"encoding/json"
	"strconv"
	"strings"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/devin/oh-my-workbench-mail/api/contracts/rules"
	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
	mail_req "github.com/devin/oh-my-workbench-mail/api/internal/domain/req/mail"
	"github.com/devin/oh-my-workbench/packages/rules/go"
)

var mailFilters = rules.MustSQLFilter(ruleconfig.Mail, map[string]string{
	"read": "m.is_read", "starred": "m.is_starred", "hasAttachment": "(m.attachment_count > 0)",
	"sender": "m.sender", "address": "m.address", "subject": "m.subject",
	"accountId": "m.account_id", "receivedAt": "m.received_at",
})

type MailMessagePredicate = clause.Expression

// MailQueryPredicate returns one grouped expression for both paging and bulk operations.
func MailQueryPredicate(raw json.RawMessage) (clause.Expression, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	expr, err := mailFilters.Compile(raw, nil, mailCondition)
	if err != nil {
		return nil, mail_domain.ErrInvalid
	}
	return clause.Expr{SQL: expr.SQL, Vars: expr.Args}, nil
}

// mailCondition preserves case-sensitive LIKE matching and numeric account IDs.
func mailCondition(c rules.SQLCondition) (rules.SQLExpr, error) {
	if c.Value.Type() == rules.String {
		text := c.Value.Text()
		if utf8.RuneCountInString(text) > 200 {
			return rules.SQLExpr{}, mail_domain.ErrInvalid
		}
		if c.Field == "accountId" {
			id, err := strconv.ParseInt(text, 10, 64)
			if err != nil || id <= 0 {
				return rules.SQLExpr{}, mail_domain.ErrInvalid
			}
			return c.Compare(id)
		}
		if c.Op == rules.Contains {
			return rules.SQLExpr{SQL: c.Column + " LIKE ?", Args: []any{"%" + mailEscapeLike(text) + "%"}}, nil
		}
	}
	return c.Scalar()
}

func mailEscapeLike(value string) string {
	return strings.NewReplacer("\\", "\\\\", "%", "\\%", "_", "\\_").Replace(value)
}

// mailFilteredMessages 供分页和集合操作共用；正文永远不参与列表查询。
func mailFilteredMessages(db *gorm.DB, userID, accountID int64, input mail_req.MessagePageRequest, predicate clause.Expression) *gorm.DB {
	q := mailCurrentMessages(db, userID).Where("m.is_archived = ?", input.Archived)
	if accountID != 0 {
		q = q.Where("m.account_id = ?", accountID)
	}
	if input.SearchText != "" {
		pattern := "%" + mailEscapeLike(input.SearchText) + "%"
		q = q.Where("(m.subject ILIKE ? OR m.sender ILIKE ? OR m.address ILIKE ?)", pattern, pattern, pattern)
	}
	if predicate != nil {
		q = q.Where(predicate)
	}
	return q
}
