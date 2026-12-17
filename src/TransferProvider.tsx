import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, transferApi } from './bridge';
import { type TransferSnapshot, type TransferTask, transferActive } from '../shared/contracts';
import { transferMethods, type TransferEvent } from '../shared/rpc';
import { useLanguage } from './i18n';

const empty: TransferSnapshot = { epoch: '', version: -1, tasks: [] };
const TransferContext = createContext(empty);
export function useTransfer() {
  return { snapshot: useContext(TransferContext) };
}

export function TransferProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState(empty);
  const [notice, setNotice] = useState<TransferTask>();
  const { transfers } = useLanguage();
  useEffect(() => {
    let current = empty,
      generation = 0;
    const accept = (next: TransferSnapshot) => {
      if (next.epoch === current.epoch && next.version <= current.version) return;
      const last = next.tasks.find(
        (t) =>
          !transferActive(t) &&
          !(t.direction === 'export' && t.phase === 'completed') &&
          current.tasks.some((p) => p.taskId === t.taskId && transferActive(p)),
      );
      if (last) setNotice(last);
      current = next;
      setSnapshot(next);
    };
    const sync = () => {
      const seq = ++generation;
      void transferApi
        .list()
        .then((next) => {
          if (generation === seq) accept(next);
        })
        .catch(() => {});
    };
    const off = api.subscribe((event) => {
      if (event.type === transferMethods.changed) accept((event as TransferEvent).snapshot);
      if (event.type === 'focus' || event.type === 'backend-reset') sync();
    });
    sync();
    return () => {
      generation++;
      off();
    };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <TransferContext.Provider value={snapshot}>
      {children}
      {notice && (
        <aside className="transfer-toast" role="status">
          {notice.phase === 'completed'
            ? transfers.importSuccess(notice)
            : notice.title +
              ' · ' +
              (notice.problem ? transfers.problem[notice.problem] : transfers.phase[notice.phase])}
        </aside>
      )}
    </TransferContext.Provider>
  );
}
