// Original file: ../../contracts/agent-runtime/v1/runtime.proto


export interface ProviderSnapshot {
  'providerId'?: (string);
  'configRevision'?: (number);
  'protocol'?: (string);
  'configJson'?: (Buffer | Uint8Array | string);
  'credentialsJson'?: (Buffer | Uint8Array | string);
}

export interface ProviderSnapshot__Output {
  'providerId': (string);
  'configRevision': (number);
  'protocol': (string);
  'configJson': (Buffer);
  'credentialsJson': (Buffer);
}
