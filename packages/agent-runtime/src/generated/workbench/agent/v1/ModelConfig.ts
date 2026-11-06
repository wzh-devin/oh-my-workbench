// Original file: ../../proto/agent_runtime.proto


export interface ModelConfig {
  'id'?: (string);
  'name'?: (string);
  'contextWindow'?: (number);
  'maxTokens'?: (number);
  'reasoning'?: (boolean);
  'input'?: (string)[];
  '_contextWindow'?: "contextWindow";
  '_maxTokens'?: "maxTokens";
  '_reasoning'?: "reasoning";
}

export interface ModelConfig__Output {
  'id'?: (string);
  'name'?: (string);
  'contextWindow'?: (number);
  'maxTokens'?: (number);
  'reasoning'?: (boolean);
  'input': (string)[];
}
