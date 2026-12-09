// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { Long } from '@grpc/proto-loader';

export interface RunUsage {
  'inputTokens'?: (number | string | Long);
  'outputTokens'?: (number | string | Long);
  'cacheReadTokens'?: (number | string | Long);
  'cacheWriteTokens'?: (number | string | Long);
  'contextWindow'?: (number | string | Long);
}

export interface RunUsage__Output {
  'inputTokens': (string);
  'outputTokens': (string);
  'cacheReadTokens': (string);
  'cacheWriteTokens': (string);
  'contextWindow': (string);
}
