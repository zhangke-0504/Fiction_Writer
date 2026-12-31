import { isAbsolute, normalize } from 'node:path';
import { isId } from '../../shared/workspace-id.js';
import type { ChatLine, RunInfo, Session, SessionView } from '../../shared/contracts.js';
import { readBookWorkNote, type BookWorkNote } from './book-work.js';
import { readNovelTask, type NovelTaskState } from './novel-goal.js';
import { readCheckpoint, type SessionCheckpoint } from './context-budget.js';
import {
  readEditProposal,
  readEditCommit,
  type BookEdit,
  type EditProposal,
  type EditCommit,
} from './edit-proposal.js';
import {
  readReceipt,
  completedHumanization,
  recentReceiptLimit,
  type ToolReceipt,
  type HumanizationStamp,
} from './tool-receipts.js';

export const directoryKey = (path: string) => {
  const key = normalize(path);
  return process.platform === 'win32' ? key.toLowerCase() : key;
};

export type StateEntry = {
  session: Session;
  line?: ChatLine;
  run?: RunInfo;
  novelTask?: NovelTaskState | null;
  bookWorkNote?: BookWorkNote;
  compaction?: SessionCheckpoint;
  toolReceipt?: ToolReceipt;
  editProposal?: EditProposal;
  editCommit?: { proposalId: string; commit: EditCommit };
};

const roles = new Set<ChatLine['role']>(['user', 'assistant', 'status', 'tool']);
const statuses = new Set<RunInfo['status']>([
  'running',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]);

const invalidWindowsName = /[\x00-\x1f<>:"|?*]/;

// Recovery cannot use the process cwd/current drive or require an offline share to exist.
function boundDirectory(cwd: string) {
  if (process.platform !== 'win32') return isAbsolute(cwd) && !cwd.includes('\0');

  // Strip only root syntax. Normalizing first could hide an invalid component before '..'.
  const path = cwd.replaceAll('\\', '/');
  const drive = /^(?:\/\/\?\/)?[a-z]:\//i.exec(path);
  if (drive) return !invalidWindowsName.test(path.slice(drive[0].length));

  const unc = /^\/\/(?:\?\/UNC\/)?/i.exec(path);
  if (!unc) return false;
  const names = path.slice(unc[0].length);
  if (invalidWindowsName.test(names)) return false;
  const [server, share] = names.split('/', 2);
  return [server, share].every((part) => part?.trim() && part !== '.' && part !== '..');
}

// Check position-bearing data as one unit before applying any associated state.
// Legacy Run ids are not necessarily UUIDs. Optional workflow fields retain their own readers.
export function validRecord(entry: StateEntry, id: string) {
  const session = entry?.session;
  if (
    session?.id !== id ||
    typeof session.cwd !== 'string' ||
    typeof session.label !== 'string' ||
    typeof session.updated !== 'string' ||
    (session.bookId === undefined ? !boundDirectory(session.cwd) : !isId(session.bookId)) ||
    (session.missing !== undefined && typeof session.missing !== 'boolean')
  )
    return false;
  const { line, run } = entry;
  if (
    line !== undefined &&
    (!line ||
      !roles.has(line.role) ||
      typeof line.text !== 'string' ||
      (line.attachments !== undefined &&
        (!Array.isArray(line.attachments) ||
          !line.attachments.every(
            (a) =>
              a && typeof a.id === 'string' && typeof a.name === 'string' && typeof a.path === 'string',
          ))))
  )
    return false;
  return (
    run === undefined ||
    (!!run && typeof run.id === 'string' && !!run.id.trim() && statuses.has(run.status))
  );
}

/** Private execution material shares the Session lifetime, not its public projection. */
export class SessionExecutionState {
  readonly view: SessionView;
  checkpoint?: SessionCheckpoint;
  readonly receipts: ToolReceipt[] = [];
  readonly humanizations = new Map<string, HumanizationStamp>();
  novelTask?: NovelTaskState;
  bookWorkNote?: BookWorkNote;
  bookEdit?: BookEdit;

  constructor(session: Session) {
    this.view = { session, messages: [], streaming: '' };
  }

  owns(session: Session) {
    const bound = this.view.session;
    return (
      bound.id === session.id &&
      bound.bookId === session.bookId &&
      (bound.bookId !== undefined ||
        bound.cwd === session.cwd ||
        directoryKey(bound.cwd) === directoryKey(session.cwd))
    );
  }

  // A saved running snapshot omits volatile preview data. Do not replace the live Run with it.
  confirm(entry: StateEntry, live?: RunInfo) {
    const state = this.view;
    state.session = entry.session;
    if (entry.line) state.messages.push(entry.line);
    if (entry.run) state.run = live ?? entry.run;
    const checkpoint = readCheckpoint(entry.compaction, state.messages.length);
    if (checkpoint && checkpoint.through >= (this.checkpoint?.through ?? 0))
      this.checkpoint = checkpoint;
    const receipt = readReceipt(entry.toolReceipt);
    if (receipt && receipt.runId === state.run?.id) this.rememberReceipt(receipt);
    if (entry.editProposal && entry.run?.status === 'completed') {
      const proposal = readEditProposal(entry.editProposal, state.session, state.messages);
      if (proposal) this.bookEdit = { proposal, commits: [] };
    }
    if (entry.editCommit) {
      const edit = this.bookEdit;
      const commit =
        edit &&
        entry.editCommit.proposalId === edit.proposal.id &&
        readEditCommit(entry.editCommit.commit, edit.proposal.plan);
      if (commit) edit!.commits.push(commit);
    }
    const workNote = entry.session.bookId && readBookWorkNote(entry.bookWorkNote, state.messages);
    if (workNote) this.bookWorkNote = workNote;
    if (entry.novelTask === null) this.novelTask = undefined;
    else if (entry.novelTask && entry.session.bookId) {
      const task = readNovelTask(entry.novelTask, state.messages);
      if (task) this.novelTask = task;
    }
  }
  private rememberReceipt(receipt: ToolReceipt) {
    this.receipts.push(receipt);
    if (this.receipts.length > recentReceiptLimit) this.receipts.shift();
    const stamp = completedHumanization(receipt);
    if (stamp) this.humanizations.set(stamp.id, stamp);
  }
}
