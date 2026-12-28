package workbench

type TaskList struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Total   int64  `json:"total"`
	Pending int64  `json:"pending"`
}
type TodoStatsResponse struct {
	Tasks     []PendingTaskResponse `json:"tasks"`
	Lists     []TaskList            `json:"lists"`
	Available bool                  `json:"available"`
	Total     int64                 `json:"total"`
	Pending   int64                 `json:"pending"`
	ListCount int64                 `json:"listCount"`
	Daily     map[string]int64      `json:"daily"`
}

type MailStatsResponse struct {
	Total        int64            `json:"total"`
	Unread       int64            `json:"unread"`
	AccountCount int64            `json:"accountCount"`
	Daily        map[string]int64 `json:"daily"`
}

type StatisticsResponse struct {
	Todos           TodoStatsResponse  `json:"todos"`
	Mail            MailStatsResponse  `json:"mail"`
	Assets          AssetStatsResponse `json:"assets"`
	StorageCount    int64              `json:"storageCount"`
	Healthy         int64              `json:"healthy"`
	ConnectionTotal int64              `json:"connectionTotal"`
}

type ConnectionStats struct {
	ID    int64 `json:"id,string"`
	Total int64 `json:"total"`
	Size  int64 `json:"size"`
}

type AssetStatsResponse struct {
	Total     int64             `json:"total"`
	Size      int64             `json:"size"`
	Images    int64             `json:"images"`
	Documents int64             `json:"documents"`
	Daily     map[string]int64  `json:"daily"`
	Storage   []ConnectionStats `json:"storage"`
}
