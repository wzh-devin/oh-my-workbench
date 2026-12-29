package repository

import (
	"context"
	"gorm.io/gorm"
	"time"
)

type Store struct {
	db           *gorm.DB
	Todo         TodoRepository
	TodoList     TodoListRepository
	TodoPriority TodoPriorityRepository
	TodoView     TodoViewRepository
	TodoStep     TodoStepRepository
}

// New binds the repositories to the current database or transaction.
func New(db *gorm.DB) *Store {
	r := &Store{db: db}
	r.Todo = TodoRepository{r}
	r.TodoList = TodoListRepository{r}
	r.TodoPriority = TodoPriorityRepository{r}
	r.TodoView = TodoViewRepository{r}
	r.TodoStep = TodoStepRepository{r}
	return r
}

type ListSummary struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Pending int64  `json:"pending"`
	Total   int64  `json:"total"`
}

type Summary struct {
	Lists     []ListSummary    `json:"lists"`
	Total     int64            `json:"total"`
	Pending   int64            `json:"pending"`
	ListCount int64            `json:"listCount"`
	Daily     map[string]int64 `json:"daily"`
	Tasks     []SummaryItem    `json:"tasks"`
}
type SummaryItem struct {
	ID       int64   `json:"id,string"`
	Version  int     `json:"version"`
	Title    string  `json:"title"`
	ListID   *int64  `json:"listId,string"`
	ListName string  `json:"listName"`
	DueDate  *string `json:"dueDate"`
}

// Summary exposes counts and the three next tasks, excluding notes and private step content.
func (r *TodoRepository) Summary(ctx context.Context, userID int64) (Summary, error) {
	out := Summary{Daily: map[string]int64{}, Tasks: []SummaryItem{}}
	db := r.db.WithContext(ctx)
	var days []struct {
		Day            string
		Total, Pending int64
	}
	if err := db.Raw(`SELECT to_char(created_at AT TIME ZONE ?, 'YYYY-MM-DD') AS day,count(*) total,count(*) FILTER(WHERE NOT done) pending FROM omw_todo WHERE user_id=? GROUP BY 1`, time.Local.String(), userID).Scan(&days).Error; err != nil {
		return out, err
	}
	for _, d := range days {
		out.Daily[d.Day] = d.Total
		out.Total += d.Total
		out.Pending += d.Pending
	}
	// Include the virtual inbox even when it has no tasks.
	if err := db.Raw(`SELECT coalesce(l.id::text,'list-inbox') id,l.name,count(t.id) total,count(t.id) FILTER(WHERE NOT t.done) pending
 FROM (SELECT id,name FROM omw_todo_list WHERE user_id=? UNION ALL SELECT NULL,'收集箱') l
 LEFT JOIN omw_todo t ON t.list_id IS NOT DISTINCT FROM l.id AND t.user_id=? GROUP BY l.id,l.name ORDER BY l.id NULLS FIRST`, userID, userID).Scan(&out.Lists).Error; err != nil {
		return out, err
	}
	out.ListCount = int64(len(out.Lists))
	err := db.Raw(`SELECT t.id,t.version,t.title,t.list_id,COALESCE(l.name,'收集箱') list_name,to_char(t.due_date,'YYYY-MM-DD') due_date FROM omw_todo t LEFT JOIN omw_todo_list l ON l.id=t.list_id AND l.user_id=t.user_id WHERE t.user_id=? AND NOT t.done ORDER BY t.due_date NULLS LAST,t.priority,t.id DESC LIMIT 3`, userID).Scan(&out.Tasks).Error
	return out, err
}

type Activity struct {
	ID      int64      `json:"id,string"`
	Version int        `json:"version"`
	Title   string     `json:"title"`
	Source  string     `json:"source"`
	Done    bool       `json:"done"`
	Created time.Time  `json:"created"`
	Due     string     `json:"due"`
	Overdue bool       `json:"overdue"`
	Notify  *time.Time `json:"notify"`
}

// Activity bounds the cross-application feed and computes due events in the configured time zone.
func (r *TodoRepository) Activity(ctx context.Context, userID int64) ([]Activity, error) {
	rows := []Activity{}
	err := r.db.WithContext(ctx).Raw(`WITH clock AS (SELECT (now() AT TIME ZONE ?)::date AS today),
 recent AS (SELECT id FROM omw_todo WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT 100),
 due AS (SELECT id FROM omw_todo,clock WHERE user_id=? AND NOT done AND due_date<=today ORDER BY due_date DESC,id DESC LIMIT 100)
 SELECT t.id,t.version,t.title,coalesce(l.name,'收集箱') AS source,t.done,t.created_at AS created,coalesce(to_char(t.due_date,'YYYY-MM-DD'),'') AS due,
 coalesce(t.due_date<today,false) AS overdue,CASE WHEN t.id IN (SELECT id FROM due)
 THEN greatest(t.updated_at,(t.due_date+CASE WHEN t.due_date<today THEN 1 ELSE 0 END)::timestamp AT TIME ZONE ?) END AS notify
 FROM omw_todo t CROSS JOIN clock LEFT JOIN omw_todo_list l ON l.id=t.list_id AND l.user_id=t.user_id
 WHERE t.id IN (SELECT id FROM recent UNION SELECT id FROM due)`, time.Local.String(), userID, userID, time.Local.String()).Scan(&rows).Error
	return rows, err
}
