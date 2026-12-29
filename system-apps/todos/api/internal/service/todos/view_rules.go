package todos

var viewIcons = map[string]bool{
	"list-todo": true, "sun": true, "calendar": true, "calendar-clock": true, "check-check": true,
	"flag": true, "star": true, "heart": true, "briefcase": true, "house": true, "book-open": true,
	"coffee": true, "code": true, "target": true, "inbox": true, "folder": true, "tag": true, "zap": true,
}

var defaultViews = []struct{ key, name, icon, rule string }{
	{"all", "全部待办", "list-todo", `{"schemaVersion":1,"root":{"kind":"constant","value":true}}`},
	{"myday", "我的一天", "sun", `{"schemaVersion":1,"root":{"kind":"all","children":[{"kind":"condition","op":"eq","args":[{"kind":"fact","path":"done"},{"kind":"constant","value":false}]},{"kind":"condition","op":"eq","args":[{"kind":"fact","path":"plannedFor"},{"kind":"context","path":"today"}]}]}}`},
	{"overdue", "已逾期", "calendar-clock", `{"schemaVersion":1,"root":{"kind":"all","children":[{"kind":"condition","op":"eq","args":[{"kind":"fact","path":"done"},{"kind":"constant","value":false}]},{"kind":"condition","op":"lt","args":[{"kind":"fact","path":"dueDate"},{"kind":"context","path":"today"}]}]}}`},
	{"completed", "已完成", "check-check", `{"schemaVersion":1,"root":{"kind":"condition","op":"eq","args":[{"kind":"fact","path":"done"},{"kind":"constant","value":true}]}}`},
}
