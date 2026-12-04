// Original file: ../../contracts/agent-runtime/v1/runtime.proto


export interface RunToolStart {
  'toolCallId'?: (string);
  'toolName'?: (string);
  'argsJson'?: (string);
  'preparing'?: (boolean);
}

export interface RunToolStart__Output {
  'toolCallId': (string);
  'toolName': (string);
  'argsJson': (string);
  'preparing': (boolean);
}
