import { useState } from 'react';
import {
  Terminal,
  ChevronDown,
  ChevronUp,
  Circle,
  CheckCircle2,
  Eraser,
  RefreshCw,
} from 'lucide-react';
import { endpoints, keys, type Entry } from './api';

function Status({ entry }: { entry: Entry }) {
  return (
    <>
      <b className={entry.status >= 200 && entry.status < 300 ? 'ok' : 'bad'}>
        {entry.status || 'Offline'}
      </b>
      <span>{entry.ms} ms</span>
    </>
  );
}

type Props = { log: Entry[]; tested: Set<string>; check: () => void; clear: () => void };
export function Inspector({ log, tested, check, clear }: Props) {
  const [open, setOpen] = useState(false);
  const [coverage, setCoverage] = useState(false);
  const [picked, pick] = useState<Entry>();
  const latest = log[0];
  const selected = picked && log.includes(picked) ? picked : latest;
  return (
    <aside className={'inspector ' + (open ? 'expanded' : '')}>
      <button className="inspectorBar" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Terminal /> API inspector
        {latest && (
          <>
            <span className="route">
              {endpoints[latest.key][0]} {latest.path}
            </span>
            <Status entry={latest} />
          </>
        )}
        <span className="count">
          {tested.size}/{keys.length} endpoints
        </span>
        {open ? <ChevronDown /> : <ChevronUp />}
      </button>
      {open && (
        <>
          <div className="row tools">
            <button
              className={!coverage ? 'chosen' : ''}
              onClick={() => {
                pick(undefined);
                setCoverage(false);
              }}
            >
              Requests ({log.length})
            </button>
            <button className={coverage ? 'chosen' : ''} onClick={() => setCoverage(true)}>
              Endpoints
            </button>
            <button className="push" onClick={check}>
              <RefreshCw />
              Health
            </button>
            <button
              onClick={() => {
                pick(undefined);
                clear();
              }}
            >
              <Eraser />
              Clear
            </button>
          </div>
          {coverage ? (
            <div className="coverage">
              {keys.map((key) => (
                <div className="row" key={key}>
                  {tested.has(key) ? (
                    <CheckCircle2 aria-label="Successful" className="ok" />
                  ) : (
                    <Circle aria-label="Untested" />
                  )}
                  <code>
                    {endpoints[key][0]} {endpoints[key][1]}
                  </code>
                  <span>{endpoints[key][2]}</span>
                </div>
              ))}
            </div>
          ) : !selected ? (
            <p className="empty">No requests yet. Check health to try the API.</p>
          ) : (
            <div className="trace">
              <div>
                {log.map((entry, i) => (
                  <button
                    className={entry === selected ? 'chosen' : ''}
                    key={i}
                    onClick={() => pick(entry)}
                  >
                    <strong>{endpoints[entry.key][0]}</strong>
                    <Status entry={entry} />
                    <span title={entry.path}>{endpoints[entry.key][2]}</span>
                  </button>
                ))}
              </div>
              <div>
                <strong>Request</strong>
                <pre>
                  {endpoints[selected.key][0]} {selected.path}
                  {'\n'}
                  {selected.request}
                </pre>
              </div>
              <div>
                <strong>Response</strong>
                <pre>{selected.response}</pre>
              </div>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
