package repository

import (
	"context"

	redis "github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

type Store struct {
	SandboxProfile     SandboxProfileRepository
	AppAction          AppActionRepository
	AgentModelProvider AgentModelProviderRepository
	AgentModel         AgentModelRepository
	AgentSession       AgentSessionRepository
	AgentWorkspace     AgentWorkspaceRepository
	AgentMessage       AgentMessageRepository
	AgentRun           AgentRunRepository
	AgentRunEvent      AgentRunEventRepository
	AgentTrace         AgentTraceRepository
	AgentPluginSource  AgentPluginSourceRepository
	AgentPluginInstall AgentPluginInstallRepository
	AgentMCPConnection AgentMCPConnectionRepository
	db                 *gorm.DB
	rdb                *redis.Client

	AuthSession AuthSessionRepository

	AccountCeremony AccountCeremonyRepository

	AccountPasskey AccountPasskeyRepository

	SubApp               SubAppRepository
	SubAppBuild          SubAppBuildRepository
	SystemInitialization SystemInitializationRepository
	SystemSetting        SystemSettingRepository

	User      UserRepository
	Workbench WorkbenchQueries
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
	s.SandboxProfile = SandboxProfileRepository{s}
	s.AgentWorkspace = AgentWorkspaceRepository{s}
	s.AgentMessage = AgentMessageRepository{s}
	s.AgentRun = AgentRunRepository{s}
	s.AgentRunEvent = AgentRunEventRepository{s}
	s.AgentTrace = AgentTraceRepository{s}

	s.AppAction = AppActionRepository{s}
	s.AuthSession = AuthSessionRepository{s}

	s.AccountCeremony = AccountCeremonyRepository{s}

	s.AccountPasskey = AccountPasskeyRepository{s}

	s.SubApp = SubAppRepository{s}
	s.SubAppBuild = SubAppBuildRepository{s}
	s.SystemInitialization = SystemInitializationRepository{s}
	s.SystemSetting = SystemSettingRepository{Store: s}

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
