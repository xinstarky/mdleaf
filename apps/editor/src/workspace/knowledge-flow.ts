import { desktopWorkspaceKnowledge, inDesktop } from '../app/bridge.js';
import { createKnowledgeIndex, type WorkspaceKnowledge } from '../knowledge/knowledge.js';
import { t } from '../shared/i18n.js';
import { toast } from '../ui/toast.js';
import type { WorkspaceController } from './workspace.js';

export interface KnowledgeFlowDeps {
  getWorkspaceController(): WorkspaceController | null;
  getCurrentPath(): string | null;
  setKnowledgePanelIndex(index: WorkspaceKnowledge | null): void;
  openKnowledgeGraphDialog(index: WorkspaceKnowledge | null, currentPath: string | null): void;
}

export interface KnowledgeFlow {
  getIndex(): WorkspaceKnowledge | null;
  getRoot(): string | null;
  scheduleKnowledgeRefresh(): void;
  refreshKnowledgeIndex(): Promise<void>;
  openKnowledgeGraph(): Promise<void>;
}

export function createKnowledgeFlow(deps: KnowledgeFlowDeps): KnowledgeFlow {
  let knowledgeIndex: WorkspaceKnowledge | null = null;
  let knowledgeRoot: string | null = null;
  let knowledgeToken = 0;
  let knowledgeRefreshTimer = 0;

  function scheduleKnowledgeRefresh(): void {
    if (knowledgeRefreshTimer !== 0) clearTimeout(knowledgeRefreshTimer);
    knowledgeRefreshTimer = window.setTimeout(() => {
      knowledgeRefreshTimer = 0;
      void refreshKnowledgeIndex();
    }, 400);
  }

  async function refreshKnowledgeIndex(): Promise<void> {
    const controller = deps.getWorkspaceController();
    const root = controller?.root() ?? null;
    if (!inDesktop() || root === null) {
      knowledgeToken += 1;
      knowledgeRoot = null;
      knowledgeIndex = null;
      deps.setKnowledgePanelIndex(null);
      return;
    }
    const token = ++knowledgeToken;
    knowledgeRoot = root;
    try {
      const entries = await desktopWorkspaceKnowledge(root);
      if (
        token !== knowledgeToken ||
        knowledgeRoot !== root ||
        deps.getWorkspaceController()?.root() !== root
      ) {
        return;
      }
      knowledgeIndex = createKnowledgeIndex(entries, root);
      deps.setKnowledgePanelIndex(knowledgeIndex);
    } catch {
      if (token !== knowledgeToken || knowledgeRoot !== root) return;
      knowledgeIndex = null;
      deps.setKnowledgePanelIndex(null);
    }
  }

  async function openKnowledgeGraph(): Promise<void> {
    if (!inDesktop()) {
      toast(t('知识关系图仅在桌面端可用'), 'info', 3200);
      return;
    }
    const root = deps.getWorkspaceController()?.root() ?? null;
    if (root === null) {
      toast(t('请先打开工作区文件夹'), 'info', 3200);
      return;
    }
    if (knowledgeIndex === null || knowledgeRoot !== root) {
      await refreshKnowledgeIndex();
    }
    deps.openKnowledgeGraphDialog(knowledgeIndex, deps.getCurrentPath());
  }

  return {
    getIndex: () => knowledgeIndex,
    getRoot: () => knowledgeRoot,
    scheduleKnowledgeRefresh,
    refreshKnowledgeIndex,
    openKnowledgeGraph,
  };
}
