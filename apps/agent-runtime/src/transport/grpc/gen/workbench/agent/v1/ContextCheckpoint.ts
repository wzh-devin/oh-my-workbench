// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { Long } from '@grpc/proto-loader';

export interface ContextCheckpoint {
  'summarySeq'?: (number | string | Long);
  'summary'?: (string);
  'maskSeq'?: (number | string | Long);
}

export interface ContextCheckpoint__Output {
  'summarySeq': (string);
  'summary': (string);
  'maskSeq': (string);
}
