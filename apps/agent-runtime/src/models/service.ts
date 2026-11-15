import { NotImplementedError } from "./types.ts"
import type {
  CatalogModel,
  ModelSnapshot,
  Probe,
  ProviderSnapshot,
} from "./types.ts"

export class ModelService {
  async listModels(
    _input: ProviderSnapshot,
    signal: AbortSignal
  ): Promise<CatalogModel[]> {
    signal.throwIfAborted()
    // TODO(business): 从供应商接口或项目目录读取候选模型，不使用 pi 目录。
    throw new NotImplementedError()
  }

  async probeProvider(
    _input: ProviderSnapshot,
    signal: AbortSignal
  ): Promise<Probe> {
    signal.throwIfAborted()
    // TODO(business): 校验配置并执行有限的连接/认证检查。
    throw new NotImplementedError()
  }

  async probeModel(_input: ModelSnapshot, signal: AbortSignal): Promise<Probe> {
    signal.throwIfAborted()
    // TODO(business): 用项目协议适配器实际调用指定 modelId，将 signal 传给 fetch。
    throw new NotImplementedError()
  }
}
