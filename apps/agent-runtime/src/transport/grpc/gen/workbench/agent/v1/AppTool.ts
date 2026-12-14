// Original file: ../../contracts/agent-runtime/v1/runtime.proto


export interface AppTool {
  'name'?: (string);
  'appMode'?: (string);
  'description'?: (string);
  'parametersJson'?: (string);
  'onLoad'?: (boolean);
  'preload'?: (boolean);
  'readOnly'?: (boolean);
}

export interface AppTool__Output {
  'name': (string);
  'appMode': (string);
  'description': (string);
  'parametersJson': (string);
  'onLoad': (boolean);
  'preload': (boolean);
  'readOnly': (boolean);
}
