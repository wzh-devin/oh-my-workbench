// Original file: ../../contracts/agent-runtime/v1/runtime.proto


export interface SkillManifest {
  'skillId'?: (string);
  'name'?: (string);
  'description'?: (string);
  'source'?: (string);
  'version'?: (string);
  'digest'?: (string);
  'dir'?: (string);
  'instructions'?: (string);
  'files'?: (string)[];
  'readMode'?: (string);
  'referenced'?: (boolean);
}

export interface SkillManifest__Output {
  'skillId': (string);
  'name': (string);
  'description': (string);
  'source': (string);
  'version': (string);
  'digest': (string);
  'dir': (string);
  'instructions': (string);
  'files': (string)[];
  'readMode': (string);
  'referenced': (boolean);
}
