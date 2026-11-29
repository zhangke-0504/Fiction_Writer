import type { DocType } from '../../shared/contracts';
import type { EditReviewConflict } from '../../shared/edit-review';

export type EditReviewMessages = {
  pending: string;
  run: string;
  keepAll: string;
  undoAll: string;
  keep: string;
  undo: string;
  keepNavigation: string;
  undoNavigation: string;
  previous: string;
  next: string;
  close: string;
  saved: string;
  viewSaved: string;
  viewChanges: string;
  running: string;
  changedSinceReview: string;
  lineCounts: (added: number, removed: number) => string;
  unavailable: string;
  deleted: string;
  updating: string;
  result: (count: number, status: 'kept' | 'undone' | 'conflict' | 'failed' | 'partial') => string;
  appliedTo: (files: string) => string;
  pendingIn: (files: string) => string;
  position: (index: number, count: number) => string;
  fileCount: (count: number) => string;
  linkedCount: (count: number) => string;
  document: Record<DocType, string>;
  reason: Record<EditReviewConflict, string>;
};

export const editReviewEn: EditReviewMessages = {
  pending: 'Written · Pending review',
  run: 'Review run',
  keepAll: 'Keep all',
  undoAll: 'Undo all',
  keep: 'Keep',
  undo: 'Undo',
  keepNavigation: 'Keep the selected navigation change',
  undoNavigation: 'Undo the selected navigation change',
  previous: 'Previous AI change',
  next: 'Next AI change',
  close: 'Close change review',
  saved: 'Reviewing the saved manuscript. Your draft and live preview are preserved.',
  viewSaved: 'Review saved manuscript',
  viewChanges: 'Show AI changes',
  running: 'Writing in progress. You can review published changes as they arrive.',
  changedSinceReview: 'The pending changes changed. Your decision was not applied.',
  lineCounts: (added, removed) =>
    `${added} ${added === 1 ? 'line' : 'lines'} added, ${removed} ${removed === 1 ? 'line' : 'lines'} deleted`,
  unavailable: 'Some AI changes could not be loaded.',
  deleted: 'Previous text',
  updating: 'Locating changes in the saved manuscript…',
  result: (count, status) =>
    `${count} ${{ kept: 'kept', undone: 'undone', conflict: 'conflicted', failed: 'failed', partial: 'partially undone' }[status]}`,
  appliedTo: (files) => `Changes undone in ${files}`,
  pendingIn: (files) => `Changes remain in ${files}`,
  position: (index, count) => `${index} of ${count}`,
  fileCount: (count) => `${count} ${count === 1 ? 'file' : 'files'}`,
  linkedCount: (count) => `${count} linked changes`,
  document: {
    book: 'Novel',
    outline: 'Outline',
    subject: 'Subject',
    clue: 'Foreshadowing',
    chapter: 'Chapter',
  },
  reason: {
    missing: 'The manuscript was removed.',
    changed: 'The manuscript has a newer overlapping change.',
    ambiguous: 'The change could not be located precisely.',
    draft: 'This change overlaps an unsaved draft.',
    references: 'This undo would affect other manuscript references.',
    unavailable: 'The edit record is incomplete.',
    cancelled: 'The draft changed while undo was pending.',
    write_failed: 'The undo could not be written.',
  },
};

export const editReviewZh: EditReviewMessages = {
  pending: '已写入 · 待审',
  run: '选择审阅轮次',
  keepAll: '全部保留',
  undoAll: '全部撤回',
  keep: '保留',
  undo: '撤回',
  keepNavigation: '保留导航选中的改动',
  undoNavigation: '撤回导航选中的改动',
  previous: '上一处 AI 改动',
  next: '下一处 AI 改动',
  close: '关闭改动审阅',
  saved: '正在审阅已保存的正文。草稿和实时预览已保留。',
  viewSaved: '审阅已保存的正文',
  viewChanges: '查看 AI 改动',
  running: '写作进行中，可以审阅已发布的改动',
  changedSinceReview: '待审改动已更新，未执行本次操作。',
  lineCounts: (added, removed) => `新增 ${added} 行，删除 ${removed} 行`,
  unavailable: '部分 AI 改动无法加载。',
  deleted: '修改前的文字',
  updating: '正在定位已保存正文里的改动…',
  result: (count, status) =>
    `${count} 处${{ kept: '已保留', undone: '已撤回', conflict: '有冲突', failed: '失败', partial: '已部分撤回' }[status]}`,
  appliedTo: (files) => `${files}中的部分改动已撤回`,
  pendingIn: (files) => `${files}中还有待处理的改动`,
  position: (index, count) => `${index} / ${count}`,
  fileCount: (count) => `${count} 份文档`,
  linkedCount: (count) => `${count} 处关联改动`,
  document: { book: '作品', outline: '全书大纲', subject: '主体', clue: '伏笔', chapter: '章节' },
  reason: {
    missing: '文档已删除。',
    changed: '此处与后续修改重叠。',
    ambiguous: '无法准确定位这处改动。',
    draft: '此处与未保存的草稿重叠。',
    references: '撤回会影响其他正文引用。',
    unavailable: '改动记录不完整。',
    cancelled: '等待撤回时草稿已变化。',
    write_failed: '撤回未能写入稿件。',
  },
};
