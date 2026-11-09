package service

import (
	"context"
	"fmt"
	"math"
	"strconv"
	"time"

	auth_domain "github.com/devin/oh-my-workbench/api/internal/modules/auth/domain"
	settings_domain "github.com/devin/oh-my-workbench/api/internal/modules/settings/domain"
	settings_service "github.com/devin/oh-my-workbench/api/internal/modules/settings/service"
	runtimepb "github.com/devin/oh-my-workbench/api/internal/platform/agentruntime/pb"
)

type Service struct {
	models *settings_service.ModelService
	runtime runtimepb.AgentRuntimeClient
}

func NewService(
	models *settings_service.ModelService,
	runtime runtimepb.AgentRuntimeClient,
) *Service {
	return &Service{
		models: models,
		runtime: runtime,
	}
}

func (s *Service) CreateSession(
	ctx context.Context,
	uid int64,
	selection *settings_domain.ModelSelection,
	toolNames []string,
) (string, error){
	if uid <= 0 {
		return "", auth_domain.ErrUnauthorized
	}

	ctx, cancel := context.WithTimeout(ctx, 15 * time.Second)
	defer cancel()

	config, err := s.models.GetRuntimeModel(ctx, uid, selection)
	if err != nil {
		return "", err
	}

	contextWindow, err := tokenLimit(config.Model.ContextWindow)
	if err != nil {
		return "", err
	}

	maxTokens, err := tokenLimit(config.Model.MaxTokens)
	if err != nil {
		return "", err
	}

	response, err := s.runtime.CreateSession(
		ctx,
		&runtimepb.CreateSessionRequest{
			UserId: strconv.FormatInt(uid, 10),
			ToolNames: toolNames,
			Config: &runtimepb.RuntimeModelConfig{
				ProviderId:   config.ProviderID,
				ProviderType: config.ProviderType,
				Protocol:     config.Protocol,
				BaseUrl:      config.BaseURL,
				ApiKey:       config.ApiKey,
				Model: &runtimepb.ModelConfig{
					Id:            config.Model.ID,
					Name:          config.Model.Name,
					ContextWindow: contextWindow,
					MaxTokens:     maxTokens,
					Reasoning:     config.Model.Reasoning,
					Input:         config.Model.Input,
				},
			},
		},
	)
	if err != nil {
		return "", fmt.Errorf("创建会话失败：%w", err)
	}

	if response.GetSessionId() == "" {
		return "", fmt.Errorf("Runtime 未返回会话ID")
	}

	return response.GetSessionId(), nil
}

func (s *Service) SendMessage(
	ctx context.Context,
	uid int64,
	sessionID string,
	text string,
) (string, error) {
	if uid <= 0 {
		return "", auth_domain.ErrUnauthorized
	}

	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()

	response, err := s.runtime.SendMessage(
		ctx,
		&runtimepb.SendMessageRequest{
			UserId:    strconv.FormatInt(uid, 10),
			SessionId: sessionID,
			Text:      text,
		},
	)
	if err != nil {
		return "", fmt.Errorf("发送 Agent 消息失败: %w", err)
	}

	return response.GetText(), nil
}

func tokenLimit(value *int) (*uint32, error) {
	if value == nil {
		return nil, nil
	}
	if *value <= 0 || uint64(*value) > math.MaxUint32 {
		return nil, fmt.Errorf(
			"%w: 模型 Token 上限超出协议范围",
			settings_domain.ErrModelInvalid,
		)
	}

	result := uint32(*value)
	return &result, nil
}
