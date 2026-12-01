// Original file: ../../contracts/agent-runtime/v1/runtime.proto


export interface CatalogModel {
  'modelId'?: (string);
  'name'?: (string);
  'configJson'?: (Buffer | Uint8Array | string);
}

export interface CatalogModel__Output {
  'modelId': (string);
  'name': (string);
  'configJson': (Buffer);
}
