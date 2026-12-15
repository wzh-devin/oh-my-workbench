// Original file: ../../contracts/agent-runtime/v1/runtime.proto

import type { Long } from '@grpc/proto-loader';

export interface TraceSpanEvent {
  'spanId'?: (string);
  'parentSpanId'?: (string);
  'phase'?: (string);
  'turnIndex'?: (number);
  'lane'?: (string);
  'kind'?: (string);
  'name'?: (string);
  'status'?: (string);
  'startedAtUnixMs'?: (number | string | Long);
  'endedAtUnixMs'?: (number | string | Long);
  'ttftMs'?: (number | string | Long);
  'summary'?: (string);
  'attrsJson'?: (Buffer | Uint8Array | string);
  'payloadJson'?: (Buffer | Uint8Array | string);
  'systemPromptJson'?: (Buffer | Uint8Array | string);
  'toolSchemasJson'?: (Buffer | Uint8Array | string);
}

export interface TraceSpanEvent__Output {
  'spanId': (string);
  'parentSpanId': (string);
  'phase': (string);
  'turnIndex': (number);
  'lane': (string);
  'kind': (string);
  'name': (string);
  'status': (string);
  'startedAtUnixMs': (string);
  'endedAtUnixMs': (string);
  'ttftMs': (string);
  'summary': (string);
  'attrsJson': (Buffer);
  'payloadJson': (Buffer);
  'systemPromptJson': (Buffer);
  'toolSchemasJson': (Buffer);
}
