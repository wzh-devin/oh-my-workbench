package repository

import (
	"context"

	redis "github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

type Store struct {
	AgentModelProvider   AgentModelProviderRepository
	AgentModel           AgentModelRepository
	AgentSession         AgentSessionRepository
	AgentWorkspace       AgentWorkspaceRepository
	AgentMessage         AgentMessageRepository
	AgentRun             AgentRunRepository
	AgentRunEvent        AgentRunEventRepository
	AgentTrace           AgentTraceRepository
	AgentPluginSource    AgentPluginSourceRepository
	AgentPluginInstall   AgentPluginInstallRepository
	AgentMCPConnection   AgentMCPConnectionRepository
	db                   *gorm.DB
	rdb                  *redis.Client
	AssetAccess          AssetAccessRepository
	AssetBlob            AssetBlobRepository
	AssetConnection      AssetConnectionRepository
	AssetEntry           AssetEntryRepository
	AssetOperation       AssetOperationRepository
	AssetPreview         AssetPreviewRepository
	AssetUpload          AssetUploadRepository
	AssetUploadPart      AssetUploadPartRepository
	AssetView            AssetViewRepository
	AuthSession          AuthSessionRepository
	MailAccount          MailAccountRepository
	MailAttachment       MailAttachmentRepository
	MailBody             MailBodyRepository
	MailEvents           MailEventsRepository
	MailMailbox          MailMailboxRepository
	MailMessage          MailMessageRepository
	MailNotification     MailNotificationRepository
	MailPushDelivery     MailPushDeliveryRepository
	MailSyncJob          MailSyncJobRepository
	Note                 NoteRepository
	NoteAccess           NoteAccessRepository
	NoteCeremony         NoteCeremonyRepository
	NoteNotebook         NoteNotebookRepository
	NotePasskey          NotePasskeyRepository
	NoteRevision         NoteRevisionRepository
	NoteView             NoteViewRepository
	PushSubscription     PushSubscriptionRepository
	SubApp               SubAppRepository
	SystemInitialization SystemInitializationRepository
	SystemSetting        SystemSettingRepository
	Todo                 TodoRepository
	TodoList             TodoListRepository
	TodoPriority         TodoPriorityRepository
	TodoStep             TodoStepRepository
	TodoView             TodoViewRepository
	User                 UserRepository
	Workbench            WorkbenchQueries
}

// New wires repositories sharing a database and cache.
func New(db *gorm.DB, rdb *redis.Client) *Store {
	s := &Store{db: db, rdb: rdb}
	s.AgentModelProvider = AgentModelProviderRepository{s}
	s.AgentModel = AgentModelRepository{s}
	s.AgentSession = AgentSessionRepository{s}
	s.AgentPluginSource = AgentPluginSourceRepository{s}
	s.AgentPluginInstall = AgentPluginInstallRepository{s}
	s.AgentMCPConnection = AgentMCPConnectionRepository{s}
	s.AgentWorkspace = AgentWorkspaceRepository{s}
	s.AgentMessage = AgentMessageRepository{s}
	s.AgentRun = AgentRunRepository{s}
	s.AgentRunEvent = AgentRunEventRepository{s}
	s.AgentTrace = AgentTraceRepository{s}
	s.AssetAccess = AssetAccessRepository{s}
	s.AssetBlob = AssetBlobRepository{s}
	s.AssetConnection = AssetConnectionRepository{s}
	s.AssetEntry = AssetEntryRepository{s}
	s.AssetOperation = AssetOperationRepository{s}
	s.AssetPreview = AssetPreviewRepository{s}
	s.AssetUpload = AssetUploadRepository{s}
	s.AssetUploadPart = AssetUploadPartRepository{s}
	s.AssetView = AssetViewRepository{s}
	s.AuthSession = AuthSessionRepository{s}
	s.MailAccount = MailAccountRepository{s}
	s.MailAttachment = MailAttachmentRepository{s}
	s.MailBody = MailBodyRepository{s}
	s.MailEvents = MailEventsRepository{s}
	s.MailMailbox = MailMailboxRepository{s}
	s.MailMessage = MailMessageRepository{s}
	s.MailNotification = MailNotificationRepository{s}
	s.MailPushDelivery = MailPushDeliveryRepository{s}
	s.MailSyncJob = MailSyncJobRepository{s}
	s.Note = NoteRepository{s}
	s.NoteAccess = NoteAccessRepository{s}
	s.NoteCeremony = NoteCeremonyRepository{s}
	s.NoteNotebook = NoteNotebookRepository{s}
	s.NotePasskey = NotePasskeyRepository{s}
	s.NoteRevision = NoteRevisionRepository{s}
	s.NoteView = NoteViewRepository{s}
	s.PushSubscription = PushSubscriptionRepository{s}
	s.SubApp = SubAppRepository{s}
	s.SystemInitialization = SystemInitializationRepository{s}
	s.SystemSetting = SystemSettingRepository{Store: s}
	s.Todo = TodoRepository{s}
	s.TodoList = TodoListRepository{s}
	s.TodoPriority = TodoPriorityRepository{s}
	s.TodoStep = TodoStepRepository{s}
	s.TodoView = TodoViewRepository{s}
	s.User = UserRepository{s}
	s.Workbench = WorkbenchQueries{s}
	return s
}

// Ready checks only the platform database and session cache.
func (s *Store) Ready(ctx context.Context) error {
	if err := s.db.WithContext(ctx).Exec("SELECT 1").Error; err != nil {
		return err
	}
	return s.rdb.Ping(ctx).Err()
}
