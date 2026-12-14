// Original file: ../../contracts/agent-runtime/v1/runtime.proto


export interface ContextPart {
  'type'?: (string);
  'text'?: (string);
  'name'?: (string);
  'href'?: (string);
  'toolName'?: (string);
  'argsJson'?: (string);
  'output'?: (string);
  'isError'?: (boolean);
  'toolStatus'?: (string);
  'appId'?: (string);
}

export interface ContextPart__Output {
  'type': (string);
  'text': (string);
  'name': (string);
  'href': (string);
  'toolName': (string);
  'argsJson': (string);
  'output': (string);
  'isError': (boolean);
  'toolStatus': (string);
  'appId': (string);
}
