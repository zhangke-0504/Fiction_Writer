import type { TransferPhase, TransferProblem, TransferTask } from '../../shared/contracts';

export const transfersZh = {
  import: '导入',
  formats: '支持导入格式：TXT',
  export: '导出',
  cancel: '取消任务',
  active: '后台文件任务',
  closeTitle: '仍有文件任务正在进行',
  closeBody: '退出将取消尚未完成的文件任务。',
  back: '返回 Writer',
  quit: '取消任务并退出',
  phase: {
    queued: '排队中',
    preparing: '准备中',
    processing: '处理中',
    checking: '校验中',
    publishing: '正在完成',
    completed: '已完成',
    cancelled: '已取消',
    failed: '失败',
  } satisfies Record<TransferPhase, string>,
  problem: {
    invalid: '请选择有效的 TXT 文件',
    encoding: '无法识别文本编码，请将文件另存为 UTF-8 后重试',
    empty: '没有可导入的正文',
    changed: '来源发生变化，请重试',
    target: '目标文件已变化或不可替换，请重新选择',
    io: '无法读写文件，请检查磁盘空间和文件权限',
    interrupted: '任务已中断，请核对文件后重试',
    busy: '该作品或路径已有文件任务',
  } satisfies Record<TransferProblem, string>,
  importSuccess: (task: TransferTask) =>
    '《' +
    task.title +
    '》导入成功，' +
    (task.automatic ? '已自动分段，' : '') +
    '共 ' +
    task.total +
    ' 章',
};
export const transfersEn: typeof transfersZh = {
  import: 'Import',
  formats: 'Supported import format: TXT',
  export: 'Export',
  cancel: 'Cancel transfer',
  active: 'Background file transfers',
  closeTitle: 'File transfers in progress',
  closeBody: 'Quitting will cancel unfinished file transfers.',
  back: 'Return to Writer',
  quit: 'Cancel transfers and quit',
  phase: {
    queued: 'Queued',
    preparing: 'Preparing',
    processing: 'Processing',
    checking: 'Checking',
    publishing: 'Finishing',
    completed: 'Completed',
    cancelled: 'Cancelled',
    failed: 'Failed',
  },
  problem: {
    invalid: 'Choose a valid TXT file.',
    encoding: 'Unknown text encoding. Save as UTF-8 and try again.',
    empty: 'No text to import.',
    changed: 'The source changed. Try again.',
    target: 'The destination changed or cannot be replaced. Choose again.',
    io: 'Cannot read or write the file. Check disk space and permissions.',
    interrupted: 'Transfer interrupted. Check the file before retrying.',
    busy: 'A transfer is already using this book or path.',
  },
  importSuccess: (task) =>
    'Imported “' +
    task.title +
    '”: ' +
    task.total +
    ' chapters' +
    (task.automatic ? ' (automatically divided)' : ''),
};
