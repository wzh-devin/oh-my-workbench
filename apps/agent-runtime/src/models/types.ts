export type ProviderSnapshot = {
  providerId: string
  configRevision: number
  protocol: string
  configJson: Buffer
  credentialsJson: Buffer
}

export type ModelSnapshot = {
  provider: ProviderSnapshot
  modelConfigId: string
  modelId: string
  configRevision: number
  configJson: Buffer
  checks: string[]
}

export type CatalogModel = {
  modelId: string
  name: string
  configJson: Buffer
}

export type TestResult = {
  adapterRevision: string
  checks: {
    name: string
    status: string
    testedAt: string
    errorCode?: string
    message?: string
  }[]
}

export class NotImplementedError extends Error {
  constructor() {
    super("模型业务尚未实现")
  }
}
