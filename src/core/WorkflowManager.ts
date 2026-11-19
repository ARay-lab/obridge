import type { App } from 'obsidian';

/** Legacy integration boundary. A disabled service must never appear to succeed. */
export class WorkflowDataManager {
  private static instance = new WorkflowDataManager();
  static getInstance(): WorkflowDataManager { return this.instance; }
  async runWorkflow(_app: App, _path: string, _event: 'start' | 'end', _manual = false): Promise<never> {
    throw new Error('OBridge 当前版本未启用在线工作流。');
  }
}
